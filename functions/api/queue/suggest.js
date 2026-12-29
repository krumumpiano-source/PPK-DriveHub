import { dbAll, todayThai, success, error } from '../../_helpers.js';

export async function onRequest(context) {
  try {
    const { request, env } = context;
    const url = new URL(request.url);
    const method = request.method;
    const user = env.user;
    if (!user) return error('Unauthorized', 401);

    if (method === 'GET') {
      // All authenticated users can check availability (needed for requester dashboard)

      const date = url.searchParams.get('date');
      const returnDate = url.searchParams.get('return_date') || date;
      const timeStart = url.searchParams.get('time_start') || '00:00';
      const timeEnd   = url.searchParams.get('time_end')   || '23:59';

      if (!date) return error('กรุณาระบุวันที่');
      if (returnDate < date) return error('วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น');

      const today = todayThai();
      const includesToday = (date <= today && returnDate >= today);

      // ── ขั้นตอนที่ 1: รวบรวม car_id / driver_id ที่ "ไม่ว่าง" ──────────────
      //
      // Source A: คิวในช่วงวันที่ ที่ยังไม่ cancelled/completed
      //   → ใช้ time-overlap เสมอ, และรวม status = 'ongoing' เฉพาะเมื่อช่วงวันที่ที่เช็กครอบคลุม "วันนี้"
      //
      // Source B: usage_records — รถที่สแกน QR ออกแล้วยังไม่มี return (เช็กเฉพาะเมื่อช่วงวันที่ครอบคลุม "วันนี้")
      //
      // Source C: repair_log — รถที่กำลังซ่อมอยู่จริง (status = 'repairing')
      //   → ถ้ามี date_completed เช็กช่วงวันที่ทับซ้อน, ถ้ายังไม่มี date_completed นับเฉพาะเมื่อครอบคลุม "วันนี้"

      const queryStart = `${date} ${timeStart}`;
      const queryEnd   = `${returnDate} ${timeEnd}`;

      // ── ขั้นตอนที่ 1 & 2: รวบรวมข้อมูลแบบ Parallel ด้วย Promise.all ──────────────
      const [
        busyCarsFromQueue,
        busyDriversFromQueue,
        carsPhysicallyOut,
        carsUnderRepair,
        allCars,
        leaveDriverIds,
        allDrivers
      ] = await Promise.all([
        // Source A1: รถที่ติดคิว (ครอบคลุมทั้งทริปวันเดียว และทริปค้างคืนหลายวัน)
        dbAll(env.DB, `
          SELECT DISTINCT car_id FROM queue
          WHERE car_id IS NOT NULL
            AND status NOT IN ('cancelled', 'completed')
            AND (
              (? = 1 AND status = 'ongoing')
              OR (
                (date || ' ' || COALESCE(NULLIF(time_start, ''), '00:00')) < ?
                AND (COALESCE(NULLIF(return_date, ''), date) || ' ' || COALESCE(NULLIF(time_end, ''), '23:59')) > ?
              )
            )
        `, [includesToday ? 1 : 0, queryEnd, queryStart]),

        // Source A2: คนขับที่ติดคิว (ครอบคลุมทั้งทริปวันเดียว และทริปค้างคืนหลายวัน)
        dbAll(env.DB, `
          SELECT DISTINCT driver_id FROM queue
          WHERE driver_id IS NOT NULL
            AND status NOT IN ('cancelled', 'completed')
            AND (
              (? = 1 AND status = 'ongoing')
              OR (
                (date || ' ' || COALESCE(NULLIF(time_start, ''), '00:00')) < ?
                AND (COALESCE(NULLIF(return_date, ''), date) || ' ' || COALESCE(NULLIF(time_end, ''), '23:59')) > ?
              )
            )
        `, [includesToday ? 1 : 0, queryEnd, queryStart]),

        // Source B: รถที่ออกไปแล้ว (departure scan) และยังไม่มี return scan — เฉพาะกรณีที่ช่วงวันที่ครอบคลุม "วันนี้"
        includesToday
          ? dbAll(env.DB, `
              WITH latest_per_car AS (
                SELECT car_id, MAX(datetime) AS max_dt
                FROM usage_records
                WHERE data_quality NOT IN ('gap_record', 'auto_departure')
                GROUP BY car_id
              )
              SELECT lpc.car_id
              FROM latest_per_car lpc
              JOIN usage_records ur ON ur.car_id = lpc.car_id AND ur.datetime = lpc.max_dt
              WHERE ur.record_type = 'departure'
            `, [])
          : Promise.resolve([]),

        // Source C: รถที่กำลังซ่อมอยู่จริง (repairing)
        dbAll(env.DB, `
          SELECT DISTINCT car_id FROM repair_log
          WHERE car_id IS NOT NULL
            AND status = 'repairing'
            AND date_reported <= ?
            AND (
              (date_completed IS NOT NULL AND date_completed >= ?)
              OR (date_completed IS NULL AND ? = 1)
            )
        `, [returnDate, date, includesToday ? 1 : 0]),

        // รถทุกคันที่ active (เรียงรถหลัก primary ขึ้นก่อน เพื่อให้ best_car เลือกรถหลักก่อน)
        dbAll(env.DB, `
          SELECT id, license_plate, brand, model, vehicle_type, vehicle_category, current_mileage
          FROM cars
          WHERE (status IS NULL OR status NOT IN ('under_repair', 'maintenance', 'retired', 'inactive'))
          ORDER BY
            CASE WHEN vehicle_category = 'primary' OR vehicle_category IS NULL OR vehicle_category = '' THEN 0 ELSE 1 END ASC,
            current_mileage ASC
        `, []),

        // คนขับที่ลาพัก (ล็อกคิวทั้งรายการที่อนุมัติแล้วและรอพิจารณา เพื่อไม่ให้จัดคิวชนวันลา)
        dbAll(env.DB, `
          SELECT DISTINCT driver_id FROM leaves
          WHERE status IN ('approved', 'pending') AND start_date <= ? AND end_date >= ?
        `, [returnDate, date]),

        // คนขับทุกคนที่ active (เรียงคนขับหลัก primary ขึ้นก่อน เพื่อให้ best_driver เลือกคนขับหลักก่อน)
        dbAll(env.DB, `
          SELECT id, name, phone, assignment_type, fatigue_flag, discipline_score, license_expiry
          FROM drivers
          WHERE (status IS NULL OR status = 'active')
          ORDER BY
            CASE WHEN assignment_type = 'primary' OR assignment_type IS NULL OR assignment_type = '' THEN 0 ELSE 1 END ASC,
            fatigue_flag ASC,
            discipline_score DESC
        `, [])
      ]);

      // รวม set ที่ "ไม่ว่าง"
      const busyCarIds    = new Set([
        ...busyCarsFromQueue.map(r => r.car_id).filter(Boolean),
        ...carsPhysicallyOut.map(r => r.car_id).filter(Boolean),
        ...carsUnderRepair.map(r => r.car_id).filter(Boolean)
      ]);
      const busyDriverIds = new Set(
        busyDriversFromQueue.map(r => r.driver_id).filter(Boolean)
      );

      const cars = allCars.filter(c => !busyCarIds.has(c.id));
      const onLeaveSet = new Set(leaveDriverIds.map(r => r.driver_id).filter(Boolean));

      const drivers = allDrivers.filter(d => {
        if (busyDriverIds.has(d.id)) return false;
        if (onLeaveSet.has(d.id)) return false;
        if (d.license_expiry && d.license_expiry < date) return false;
        return true;
      });

      const primaryCars = cars.filter(c => !c.vehicle_category || c.vehicle_category === 'primary');
      const primaryDrivers = drivers.filter(d => !d.assignment_type || d.assignment_type === 'primary');

      const bestCar    = (primaryCars[0]    || cars[0])    || null;
      const bestDriver = (primaryDrivers[0] || drivers[0]) || null;

      return success({
        best_car:               bestCar,
        best_driver:            bestDriver,
        available_cars:         cars,
        available_drivers:      drivers,
        available_cars_count:   cars.length,
        available_drivers_count: drivers.length,
        total_cars_count:       allCars.length,
        total_drivers_count:    allDrivers.length
      });
    }

    return error('Method not allowed', 405);
  } catch (err) {
    return error(err.message, 500);
  }
}
