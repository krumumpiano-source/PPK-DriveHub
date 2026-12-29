// Vehicle dispatch queue management
import {
  dbAll, dbFirst, dbRun, generateUUID, now, success, error,
  parseBody, requirePermission, extractParam, writeAuditLog,
  sendTelegramMessage, createNotification, notifyAllAdmins,
  formatQueueLineMessage, sendAdminManualQueueEmail, uploadToR2
} from '../../_helpers.js';

const _queueColsEnsured = new WeakSet();
async function ensureQueueLifecycleColumns(db) {
  if (!db || _queueColsEnsured.has(db)) return;
  const cols = [
    'ALTER TABLE queue ADD COLUMN driver_confirmed_at TEXT',
    'ALTER TABLE queue ADD COLUMN driver_confirmed_by TEXT',
    'ALTER TABLE queue ADD COLUMN arrival_at TEXT',
    'ALTER TABLE queue ADD COLUMN arrival_photo TEXT',
    'ALTER TABLE queue ADD COLUMN arrival_lat REAL',
    'ALTER TABLE queue ADD COLUMN arrival_lng REAL',
    'ALTER TABLE queue ADD COLUMN arrival_note TEXT'
  ];
  for (const sql of cols) {
    try { await dbRun(db, sql, []); } catch (_) {}
  }
  _queueColsEnsured.add(db);
}

export async function onRequest(context) {
  try {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const user = env.user;
  if (!user) return error('Unauthorized', 401);
  await ensureQueueLifecycleColumns(env.DB);

  // --- GET /api/queue ---
  if (path === '/api/queue' && method === 'GET') {
    if (user.role !== 'driver') {
      try { requirePermission(user, 'queue', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    }
    const status = url.searchParams.get('status');
    const date = url.searchParams.get('date');
    const carId = url.searchParams.get('car_id');
    const dateFrom = url.searchParams.get('date_from') || url.searchParams.get('start_date');
    const dateTo = url.searchParams.get('date_to') || url.searchParams.get('end_date');
    const driverIdParam = url.searchParams.get('driver_id');
    const where = [];
    const params = [];
    if (status) { where.push('q.status = ?'); params.push(status); }
    if (date) { where.push('q.date = ?'); params.push(date); }
    if (carId) { where.push('q.car_id = ?'); params.push(carId); }
    if (dateFrom && dateTo) {
      where.push('COALESCE(q.return_date, q.date) >= ? AND q.date <= ?');
      params.push(dateFrom, dateTo);
    } else {
      if (dateFrom) { where.push('COALESCE(q.return_date, q.date) >= ?'); params.push(dateFrom); }
      if (dateTo) { where.push('q.date <= ?'); params.push(dateTo); }
    }
    if (driverIdParam) { where.push('q.driver_id = ?'); params.push(driverIdParam); }
    const rows = await dbAll(env.DB,
      `SELECT q.*, c.license_plate, c.brand, c.model,
       d.name AS driver_name, d.line_id AS driver_line_id, d.phone AS driver_phone,
       bd.name AS backup_driver_name,
       u.display_name AS requester_display_name,
       COALESCE(u.phone, uc.phone) AS requester_phone,
       COALESCE(vr.requester_department, u.department) AS requester_department,
       vr.route AS request_route,
       vr.passenger_names AS request_passenger_names,
       vr.dest_lat AS request_dest_lat,
       vr.dest_lng AS request_dest_lng,
       vr.notes AS request_notes,
       uc.display_name AS created_by_name,
       uu.display_name AS updated_by_name
       FROM queue q
       LEFT JOIN cars c ON q.car_id = c.id
       LEFT JOIN drivers d ON q.driver_id = d.id
       LEFT JOIN drivers bd ON q.backup_driver_id = bd.id
       LEFT JOIN users u ON q.requester_id = u.id
       LEFT JOIN users uc ON q.created_by = uc.id
       LEFT JOIN users uu ON q.updated_by = uu.id
       LEFT JOIN vehicle_requests vr ON vr.assigned_queue_id = q.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY q.date DESC, q.time_start ASC`,
      params
    );
    return success(rows);
  }

  // --- GET /api/queue/rules ---
  if (path === '/api/queue/rules' && method === 'GET') {
    try { requirePermission(user, 'queue', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const rules = await dbAll(env.DB, 'SELECT * FROM queue_rules ORDER BY key', []);
    return success({ rules });
  }

  // --- GET /api/queue/suggest (check availability of cars & drivers) ---
  if (path === '/api/queue/suggest' && method === 'GET') {
    const qDate = url.searchParams.get('date') || now().substring(0, 10);
    const qReturnDate = url.searchParams.get('return_date') || qDate;
    const qTimeStart = url.searchParams.get('time_start') || '00:00';
    const qTimeEnd = url.searchParams.get('time_end') || '23:59';

    // 1. Get all active cars
    const allCars = await dbAll(env.DB,
      `SELECT id, license_plate, brand, model, color, seat_count, fuel_type, status, current_mileage
       FROM cars WHERE status = 'active' ORDER BY license_plate ASC`, []
    );

    // 2. Get all active drivers
    const allDrivers = await dbAll(env.DB,
      `SELECT id, name, title, first_name, last_name, phone, line_id, status, assignment_type
       FROM drivers WHERE status = 'active' ORDER BY name ASC`, []
    );

    // 3. Find busy cars and drivers from overlapping queues
    const busyQueues = await dbAll(env.DB,
      `SELECT car_id, driver_id, backup_driver_id
       FROM queue
       WHERE status NOT IN ('cancelled', 'completed')
         AND COALESCE(return_date, date) >= ?
         AND date <= ?
         AND (time_start <= ? AND time_end >= ?)`,
      [qDate, qReturnDate, qTimeEnd, qTimeStart]
    );

    const busyCarIds = new Set();
    const busyDriverIds = new Set();
    for (const bq of busyQueues) {
      if (bq.car_id) busyCarIds.add(bq.car_id);
      if (bq.driver_id) busyDriverIds.add(bq.driver_id);
      if (bq.backup_driver_id) busyDriverIds.add(bq.backup_driver_id);
    }

    // 4. If checking for today, also check cars currently checked out via usage_records
    const today = now().substring(0, 10);
    if (qDate <= today && qReturnDate >= today) {
      try {
        const activeCheckouts = await dbAll(env.DB,
          `SELECT DISTINCT car_id, driver_id FROM usage_records
           WHERE datetime >= datetime('now', '-2 days')
             AND record_type = 'departure'
             AND car_id NOT IN (
               SELECT DISTINCT car_id FROM usage_records
               WHERE datetime >= datetime('now', '-2 days') AND record_type = 'return'
             )`, []
        );
        for (const co of activeCheckouts) {
          if (co.car_id) busyCarIds.add(co.car_id);
          if (co.driver_id) busyDriverIds.add(co.driver_id);
        }
      } catch (_e) {}
    }

    const availableCars = allCars.filter(c => !busyCarIds.has(c.id));
    const availableDrivers = allDrivers.filter(d => !busyDriverIds.has(d.id));

    return success({
      available_cars: availableCars,
      available_drivers: availableDrivers,
      available_cars_count: availableCars.length,
      available_drivers_count: availableDrivers.length,
      busy_cars_count: busyCarIds.size,
      busy_drivers_count: busyDriverIds.size
    });
  }

  // --- GET /api/queue/arrivals --- รายการเช็กอินถึงปลายทางพร้อมรูปภาพ (สำหรับทีมบริหารยานพาหนะ & รอง ผอ.)
  if (path === '/api/queue/arrivals' && method === 'GET') {
    const isPrivileged = ['admin', 'super_admin', 'manager'].includes(user.role)
      || (typeof user.permissions === 'string' && user.permissions.includes('"queue"'));
    if (!isPrivileged && user.role !== 'driver') {
      return error('ไม่มีสิทธิ์เข้าถึงข้อมูลเช็กอินปลายทาง', 403);
    }
    const limit = Math.min(200, Math.max(1, parseInt(url.searchParams.get('limit') || '50', 10) || 50));
    const where = ['q.arrival_at IS NOT NULL'];
    const params = [];
    if (user.role === 'driver' && !isPrivileged && user.driver_id) {
      where.push('(q.driver_id = ? OR q.backup_driver_id = ?)');
      params.push(user.driver_id, user.driver_id);
    }
    const rows = await dbAll(env.DB,
      `SELECT q.id, q.date, q.return_date, q.time_start, q.time_end, q.destination, q.mission,
              q.requested_by, q.status, q.driver_confirmed_at,
              q.arrival_at, q.arrival_photo, q.arrival_lat, q.arrival_lng, q.arrival_note,
              c.license_plate, c.brand, c.model,
              d.name AS driver_name, d.phone AS driver_phone,
              u.display_name AS requester_display_name
       FROM queue q
       LEFT JOIN cars c ON q.car_id = c.id
       LEFT JOIN drivers d ON q.driver_id = d.id
       LEFT JOIN users u ON q.requester_id = u.id
       WHERE ${where.join(' AND ')}
       ORDER BY q.arrival_at DESC
       LIMIT ?`,
      [...params, limit]
    );
    return success(rows);
  }

  // --- GET /api/queue/:id ---
  if (path.match(/^\/api\/queue\/[^/]+$/) && !path.includes('/freeze') && !path.includes('/cancel') && !path.includes('/complete') && !path.includes('/rules') && !path.includes('/suggest') && !path.includes('/arrivals') && !path.includes('/confirm') && !path.includes('/arrival') && method === 'GET') {
    try { requirePermission(user, 'queue', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = extractParam(path, '/api/queue/');
    const row = await dbFirst(env.DB,
      `SELECT q.*, c.license_plate, c.brand, c.model,
       d.name AS driver_name, d.line_id AS driver_line_id, d.phone AS driver_phone,
       bd.name AS backup_driver_name,
       u.display_name AS requester_display_name,
       COALESCE(u.phone, uc.phone) AS requester_phone,
       uc.display_name AS created_by_name,
       uu.display_name AS updated_by_name
       FROM queue q
       LEFT JOIN cars c ON q.car_id = c.id
       LEFT JOIN drivers d ON q.driver_id = d.id
       LEFT JOIN drivers bd ON q.backup_driver_id = bd.id
       LEFT JOIN users u ON q.requester_id = u.id
       LEFT JOIN users uc ON q.created_by = uc.id
       LEFT JOIN users uu ON q.updated_by = uu.id
       WHERE q.id = ?`, [id]);
    if (!row) return error('ไม่พบคิว', 404);
    return success(row);
  }

  // --- POST /api/queue ---
  if (path === '/api/queue' && method === 'POST') {
    try { requirePermission(user, 'queue', 'create'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const body = await parseBody(request);
    if (!body?.car_id || !body?.date || !body?.driver_id) return error('กรุณาระบุยานพาหนะ วันที่ และพนักงานขับรถ', 400);

    const returnDate = body.return_date || body.date;
    if (returnDate < body.date) {
      return error('วันที่สิ้นสุดการเดินทางต้องไม่ก่อนวันที่เริ่มต้นเดินทาง', 400);
    }
    const timeStart = body.time_start || body.departure_time || '00:00';
    const timeEnd = body.time_end || body.return_time || '23:59';
    const estKm = parseFloat(body.estimated_km) || 0;

    const blockers = [];
    const isOverride = !!(body.override || body.emergency_override);
    const overrideReason = (body.override_reason || '').trim();

    // 1. Validation: ตรวจสอบสถานะรถ
    const carCheck = await dbFirst(env.DB, 'SELECT id, status, license_plate, brand, model FROM cars WHERE id = ?', [body.car_id]);
    if (!carCheck) return error('ไม่พบข้อมูลยานพาหนะ');
    if (carCheck.status === 'under_repair' || carCheck.status === 'maintenance') {
      blockers.push(`🚗 รถทะเบียน ${carCheck.license_plate} อยู่ระหว่างซ่อมหรือเช็คระยะ`);
    } else if (carCheck.status === 'inactive') {
      blockers.push(`🚗 รถทะเบียน ${carCheck.license_plate} ถูกระงับการใช้งาน`);
    }

    // ตรวจสอบรายการแจ้งซ่อมค้าง
    const activeRepair = await dbFirst(env.DB, `
      SELECT id, issue_description, service_type FROM repair_log 
      WHERE car_id = ? 
      AND status IN ('repairing')
      AND date_reported <= ? AND (date_completed IS NULL OR date_completed >= ?)
    `, [body.car_id, returnDate, body.date]);
    if (activeRepair) {
      blockers.push(`🚗 รถทะเบียน ${carCheck.license_plate} อยู่ระหว่างการซ่อม/เช็คระยะ (${activeRepair.issue_description || activeRepair.service_type || 'กำลังซ่อม'})`);
    }

    // 2. Validation: ตรวจสอบพนักงานขับรถ
    let driverCheck = null;
    if (body.driver_id) {
      driverCheck = await dbFirst(env.DB, 'SELECT id, name, status, license_expiry, phone, line_id FROM drivers WHERE id = ?', [body.driver_id]);
      if (!driverCheck) return error('ไม่พบข้อมูลพนักงานขับรถ');
      if (driverCheck.status === 'inactive') {
        blockers.push(`👤 พนักงานขับรถ '${driverCheck.name}' ปิดใช้งาน (ถูกระงับการปฏิบัติงาน)`);
      } else if (driverCheck.status === 'on_leave') {
        blockers.push(`👤 พนักงานขับรถ '${driverCheck.name}' อยู่ระหว่างการลา`);
      }
      if (driverCheck.license_expiry && driverCheck.license_expiry < new Date().toISOString().substr(0, 10)) {
        blockers.push(`👤 ใบขับขี่พนักงานขับรถ '${driverCheck.name}' หมดอายุแล้ว (${driverCheck.license_expiry})`);
      }

      // ตรวจสอบตารางการลา (leaves)
      const activeLeave = await dbFirst(env.DB, `
        SELECT leave_type, start_date, end_date FROM leaves
        WHERE driver_id = ? AND status IN ('approved', 'pending')
        AND start_date <= ? AND end_date >= ?
      `, [body.driver_id, returnDate, body.date]);
      if (activeLeave) {
        const ltype = activeLeave.leave_type === 'sick' ? 'ลาป่วย' : (activeLeave.leave_type === 'personal' ? 'ลากิจ' : (activeLeave.leave_type === 'vacation' ? 'ลาพักผ่อน' : 'ลา'));
        blockers.push(`👤 พนักงานขับรถ '${driverCheck.name}' ลางาน (${ltype} วันที่ ${activeLeave.start_date} ถึง ${activeLeave.end_date})`);
      }

      // 3. กฎความล้า (Fatigue Rule): ขับสะสม >= 400 กม. ในวันก่อนหน้า
      try {
        const targetD = new Date(body.date + 'T00:00:00');
        if (!isNaN(targetD.getTime())) {
          const prevD = new Date(targetD);
          prevD.setDate(prevD.getDate() - 1);
          const prevDateStr = prevD.toISOString().substr(0, 10);

          const prevQueues = await dbAll(env.DB, `
            SELECT q.estimated_km, dep.mileage AS dep_km, ret.mileage AS ret_km
            FROM queue q
            LEFT JOIN usage_records dep ON dep.queue_id = q.id AND dep.record_type = 'departure'
            LEFT JOIN usage_records ret ON ret.queue_id = q.id AND ret.record_type = 'return'
            WHERE q.driver_id = ? AND q.date <= ? AND COALESCE(q.return_date, q.date) >= ? AND q.status NOT IN ('cancelled')
          `, [body.driver_id, prevDateStr, prevDateStr]);

          let totalPrevKm = 0;
          for (const pq of prevQueues) {
            const actualKm = (pq.ret_km && pq.dep_km && pq.ret_km > pq.dep_km) ? (pq.ret_km - pq.dep_km) : 0;
            totalPrevKm += Math.max(actualKm, pq.estimated_km || 0);
          }

          if (totalPrevKm >= 400 && estKm > 100) {
            blockers.push(`😴 [กฎความล้า] พนักงานขับรถ '${driverCheck.name}' ขับรถสะสมมากกว่า 400 กม. (${totalPrevKm} กม.) ในวันก่อนหน้า (${prevDateStr}) ไม่อนุญาตให้จัดคิวขับรถทางไกลในวันนี้ (ควรได้พัก หรือวิ่งงานระยะสั้นในพื้นที่เท่านั้น)`);
          }
        }
      } catch (fatigueErr) {
        console.error('Fatigue check error:', fatigueErr);
      }
    }

    // 4. ตรวจสอบคิวซ้อนทับ (Conflict detection)
    if (!body.allow_flexible && !isOverride && !body.force_queue) {
      const queryStart = `${body.date} ${timeStart}`;
      const queryEnd = `${returnDate} ${timeEnd}`;
      const conflicts = await dbAll(env.DB,
        `SELECT q.id, q.time_start, q.time_end, q.date, q.return_date, c.license_plate, d.name AS driver_name
         FROM queue q
         LEFT JOIN cars c ON q.car_id = c.id
         LEFT JOIN drivers d ON q.driver_id = d.id
         WHERE q.status NOT IN ('cancelled','completed')
         AND q.date <= ? AND COALESCE(q.return_date, q.date) >= ?
         AND ((q.car_id = ?) OR (q.driver_id = ? AND ? IS NOT NULL))`,
        [returnDate, body.date, body.car_id, body.driver_id || null, body.driver_id || null]
      );

      for (const conf of conflicts) {
        const confStart = `${conf.date} ${conf.time_start || '00:00'}`;
        const confEnd = `${conf.return_date || conf.date} ${conf.time_end || '23:59'}`;
        if (confStart < queryEnd && confEnd > queryStart) {
          blockers.push(`คิวซ้อนทับ: ${conf.license_plate || ''} ${conf.driver_name || ''} (${conf.date} เวลา ${conf.time_start}-${conf.time_end})`);
        }
      }
    }

    // ตรวจสอบเงื่อนไขข้อห้าม และการ Override
    if (blockers.length > 0) {
      if (!isOverride || !overrideReason) {
        return error(`ไม่สามารถจัดคิวได้เนื่องจากติดเงื่อนไข:\n- ${blockers.join('\n- ')}\n(หากจำเป็นต้องจัดคิวเป็นกรณีพิเศษ กรุณากรอกเหตุผลและความจำเป็นในการ Override)`, 409, { blockers, can_override: true });
      }
    }

    const id = generateUUID();
    const ts = now();
    const notesStr = overrideReason
      ? `[Override เหตุผล: ${overrideReason}] ${body.notes || ''}`.trim()
      : (body.notes || '');

    await dbRun(env.DB,
      `INSERT INTO queue (id, date, return_date, time_start, time_end, car_id, driver_id,
        requester_id, requested_by, mission, destination, passengers,
        status, notes, backup_driver_id, estimated_km, waypoints, estimated_fuel_cost,
        travel_order_number, purpose_category, distance_justification,
        signed_vehicle_chief, signed_deputy_director, signed_director,
        created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, body.date, returnDate, timeStart, timeEnd,
       body.car_id, body.driver_id || null,
       body.requester_id || user.id, body.requested_by || body.requester_name || user.displayName || user.username || '',
       body.mission || body.purpose || '', body.destination || '',
       body.passengers || body.passenger_count || 1,
       notesStr, body.backup_driver_id || null, body.estimated_km || null, body.waypoints || null, body.estimated_fuel_cost || null,
       body.travel_order_number || null, body.purpose_category || null, overrideReason || null,
       body.signed_vehicle_chief || null, body.signed_deputy_director || null, body.signed_director || null,
       user.id, ts, ts]
    );

    const carLabel = `${carCheck.license_plate} ${carCheck.brand || ''}`.trim();
    const driverLabel = driverCheck ? driverCheck.name : '-';
    const mission = body.mission || body.purpose || '-';

    // บันทึก Audit Log (กรณี Override บันทึกรายละเอียดอย่างชัดเจน)
    if (isOverride && overrideReason) {
      await writeAuditLog(env.DB, user.id, user.displayName || user.username, 'queue_override', 'queue', id, {
        override_reason: overrideReason,
        violations: blockers,
        car: carLabel,
        driver: driverLabel
      });
    } else {
      await writeAuditLog(env.DB, user.id, user.displayName || user.username, 'create_queue', 'queue', id, { date: body.date, car: carLabel });
    }

    await notifyAllAdmins(env.DB, 'queue', 'สร้างคิวใหม่',
      `${user.displayName || user.username} สร้างคิววันที่ ${body.date} | ${carLabel} | ${driverLabel} | ${mission}`);

    // ส่งอีเมลยืนยันไปยังแอดมินผู้จัดคิว (Manual / Walk-in Queue Confirmation)
    if (user && user.email) {
      try {
        await sendAdminManualQueueEmail(env, {
          date: body.date,
          return_date: returnDate,
          time_start: timeStart,
          time_end: timeEnd,
          car_id: carLabel,
          requested_by: body.requested_by || body.requester_name || user.displayName || user.username,
          destination: body.destination,
          mission: mission,
          passengers: body.passengers || 1
        }, user, carCheck, driverCheck);
      } catch (emailErr) {
        console.error('Error sending admin manual queue email:', emailErr);
      }
    }

    // สร้างรูปแบบข้อความสำหรับคัดลอกส่ง LINE
    const lineMessage = formatQueueLineMessage({
      driverName: driverCheck?.name,
      driverPhone: driverCheck?.phone,
      carLabel: carLabel,
      requesterName: body.requested_by || body.requester_name || user.displayName || user.username,
      requesterPhone: body.requester_phone || user.phone || '',
      dates: body.date !== returnDate ? `${body.date} ถึง ${returnDate}` : body.date,
      times: `${timeStart} - ${timeEnd} น.`,
      destination: body.destination || '-',
      purpose: mission,
      passengers: body.passengers || 1
    });

    return success({ id, message: 'สร้างคิวเรียบร้อย', lineMessage }, 201);
  }

  // --- PUT /api/queue/:id ---
  if (path.match(/^\/api\/queue\/[^/]+$/) && method === 'PUT') {
    try { requirePermission(user, 'queue', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = extractParam(path, '/api/queue/');
    const existing = await dbFirst(env.DB, 'SELECT * FROM queue WHERE id = ?', [id]);
    if (!existing) return error('ไม่พบคิว', 404);

    const body = await parseBody(request);
    const sets = [];
    const params = [];
    // Validation: ถ้าเปลี่ยนรถ → เช็คสถานะรถใหม่
    if (body.car_id) {
      const carCheck = await dbFirst(env.DB, 'SELECT status FROM cars WHERE id = ?', [body.car_id]);
      if (carCheck && carCheck.status === 'under_repair') return error('รถคันนี้อยู่ระหว่างซ่อม ไม่สามารถจองได้');
    }
    // Validation: ถ้าเปลี่ยนพนักงาน → เช็คใบขับขี่
    if (body.driver_id) {
      const driverCheck = await dbFirst(env.DB, 'SELECT license_expiry, status FROM drivers WHERE id = ?', [body.driver_id]);
      if (driverCheck?.license_expiry && driverCheck.license_expiry < new Date().toISOString().substr(0,10)) return error('ใบขับขี่พนักงานขับรถหมดอายุ');
      if (driverCheck?.status === 'inactive') return error('พนักงานขับรถถูกปิดใช้งาน');
    }
    if (body.backup_driver_id) {
      const backupCheck = await dbFirst(env.DB, 'SELECT license_expiry, status FROM drivers WHERE id = ?', [body.backup_driver_id]);
      if (backupCheck?.license_expiry && backupCheck.license_expiry < new Date().toISOString().substr(0,10)) return error('ใบขับขี่พนักงานสำรองหมดอายุ');
    }

    // Check conflicts when schedule/car/driver changes (unless override or cancelled/completed)
    const isOverride = !!(body.override || body.emergency_override || body.allow_flexible || body.force_queue);
    const targetStatus = body.status || existing.status;
    if (!isOverride && !['cancelled', 'completed'].includes(targetStatus) &&
        (body.date !== undefined || body.return_date !== undefined || body.time_start !== undefined || body.time_end !== undefined || body.car_id !== undefined || body.driver_id !== undefined)) {
      const effDate = body.date || existing.date;
      const effReturnDate = body.return_date || existing.return_date || effDate;
      const effTimeStart = body.time_start || existing.time_start || '00:00';
      const effTimeEnd = body.time_end || existing.time_end || '23:59';
      const effCarId = body.car_id || existing.car_id;
      const effDriverId = body.driver_id !== undefined ? body.driver_id : existing.driver_id;

      const queryStart = `${effDate} ${effTimeStart}`;
      const queryEnd = `${effReturnDate} ${effTimeEnd}`;
      const conflicts = await dbAll(env.DB,
        `SELECT q.id, q.time_start, q.time_end, q.date, q.return_date, c.license_plate, d.name AS driver_name
         FROM queue q
         LEFT JOIN cars c ON q.car_id = c.id
         LEFT JOIN drivers d ON q.driver_id = d.id
         WHERE q.id != ? AND q.status NOT IN ('cancelled','completed')
         AND q.date <= ? AND COALESCE(q.return_date, q.date) >= ?
         AND ((q.car_id = ?) OR (q.driver_id = ? AND ? IS NOT NULL))`,
        [id, effReturnDate, effDate, effCarId, effDriverId || null, effDriverId || null]
      );
      for (const conf of conflicts) {
        const confStart = `${conf.date} ${conf.time_start || '00:00'}`;
        const confEnd = `${conf.return_date || conf.date} ${conf.time_end || '23:59'}`;
        if (confStart < queryEnd && confEnd > queryStart) {
          return error(`ไม่สามารถแก้ไขคิวได้ เนื่องจากคิวซ้อนทับกับ: ${conf.license_plate || ''} ${conf.driver_name || ''} (${conf.date} เวลา ${conf.time_start}-${conf.time_end})`, 409);
        }
      }
    }

    const fields = ['date','return_date','time_start','time_end','car_id','driver_id',
      'requester_id','requested_by','mission','destination','passengers',
      'status','cancel_reason','notes','backup_driver_id','estimated_km','waypoints','estimated_fuel_cost','distance_justification',
      'travel_order_number','purpose_category',
      'signed_vehicle_chief','signed_deputy_director','signed_director'];
    for (const f of fields) {
      if (body[f] !== undefined) { sets.push(`${f} = ?`); params.push(body[f]); }
    }
    if (!sets.length) return error('ไม่มีข้อมูลที่จะอัปเดต');
    sets.push('updated_by = ?'); params.push(user.id);
    sets.push('updated_at = ?'); params.push(now());
    params.push(id);
    await dbRun(env.DB, `UPDATE queue SET ${sets.join(', ')} WHERE id = ?`, params);
    return success({ message: 'อัปเดตคิวเรียบร้อย' });
  }

  // --- DELETE /api/queue/:id ---
  if (path.match(/^\/api\/queue\/[^/]+$/) && method === 'DELETE') {
    try { requirePermission(user, 'queue', 'delete'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = extractParam(path, '/api/queue/');
    await dbRun(env.DB, 'DELETE FROM queue WHERE id = ?', [id]);
    return success({ message: 'ลบคิวเรียบร้อย' });
  }

  // --- PUT /api/queue/:id/justification ---
  if (path.match(/\/api\/queue\/[^/]+\/justification/) && method === 'PUT') {
    try { requirePermission(user, 'queue', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = path.split('/')[3];
    const body = await parseBody(request);
    await dbRun(env.DB,
      `UPDATE queue SET distance_justification = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      [body.justification || '', user.id, now(), id]
    );
    return success({ message: 'บันทึกคำชี้แจงเรียบร้อย' });
  }

  // --- PUT /api/queue/:id/freeze ---
  if (path.match(/\/api\/queue\/[^/]+\/freeze/) && method === 'PUT') {
    try { requirePermission(user, 'queue', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = path.split('/')[3];
    const body = await parseBody(request);
    await dbRun(env.DB,
      `UPDATE queue SET status = 'frozen', frozen_by = ?, frozen_at = ?,
       frozen_reason = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      [user.id, now(), body.frozen_reason || body.reason || '', user.id, now(), id]
    );
    return success({ message: 'อายัดคิวเรียบร้อย' });
  }

  // --- PUT /api/queue/:id/unfreeze ---
  if (path.match(/\/api\/queue\/[^/]+\/unfreeze/) && method === 'PUT') {
    try { requirePermission(user, 'queue', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = path.split('/')[3];
    await dbRun(env.DB,
      `UPDATE queue SET status = 'scheduled', frozen_by = NULL, frozen_at = NULL,
       frozen_reason = NULL, updated_by = ?, updated_at = ? WHERE id = ?`,
      [user.id, now(), id]
    );
    return success({ message: 'ปลดอายัดคิวเรียบร้อย' });
  }

  // --- PUT /api/queue/:id/cancel ---
  if (path.match(/\/api\/queue\/[^/]+\/cancel/) && method === 'PUT') {
    try { requirePermission(user, 'queue', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = path.split('/')[3];
    const body = await parseBody(request);
    const q = await dbFirst(env.DB,
      `SELECT q.date, q.time_start, c.license_plate, d.name AS driver_name
       FROM queue q LEFT JOIN cars c ON q.car_id = c.id LEFT JOIN drivers d ON q.driver_id = d.id WHERE q.id = ?`, [id]);
    await dbRun(env.DB,
      `UPDATE queue SET status = 'cancelled', cancel_reason = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      [body.cancel_reason || body.reason || '', user.id, now(), id]
    );
    await writeAuditLog(env.DB, user.id, user.displayName, 'cancel_queue', 'queue', id, null);
    if (q) {
      await notifyAllAdmins(env.DB, 'queue', 'ยกเลิกคิว',
        `${user.displayName} ยกเลิกคิววันที่ ${q.date} | ${q.license_plate || ''} | ${q.driver_name || ''}`);
      // await sendTelegramMessage(env,
      //   `❌ <b>ยกเลิกคิว</b>\n📅 ${q.date} (${q.time_start})\n🚗 ${q.license_plate || ''}\n👤 ${q.driver_name || ''}\n💬 ${body.cancel_reason || body.reason || '-'}\n👨‍💼 โดย: ${user.displayName}`);
    }
    return success({ message: 'ยกเลิกคิวเรียบร้อย' });
  }

  // --- PUT /api/queue/:id/complete ---
  if (path.match(/\/api\/queue\/[^/]+\/complete/) && method === 'PUT') {
    try { requirePermission(user, 'queue', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = path.split('/')[3];
    await dbRun(env.DB,
      `UPDATE queue SET status = 'completed', updated_by = ?, updated_at = ? WHERE id = ?`,
      [user.id, now(), id]
    );
    return success({ message: 'ดำเนินการคิวเสร็จสิ้น' });
  }

  // --- PUT /api/queue/:id/ongoing ---
  if (path.match(/\/api\/queue\/[^/]+\/ongoing/) && method === 'PUT') {
    try { requirePermission(user, 'queue', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = path.split('/')[3];
    await dbRun(env.DB,
      `UPDATE queue SET status = 'ongoing', updated_by = ?, updated_at = ? WHERE id = ?`,
      [user.id, now(), id]
    );
    return success({ message: 'เริ่มดำเนินการคิว' });
  }

  // --- PUT /api/queue/:id/confirm --- พนักงานขับรถกดยืนยันรับคิว
  if (path.match(/^\/api\/queue\/[^/]+\/confirm$/) && method === 'PUT') {
    const id = path.split('/')[3];
    const q = await dbFirst(env.DB,
      `SELECT q.*, c.license_plate, d.name AS driver_name
       FROM queue q
       LEFT JOIN cars c ON q.car_id = c.id
       LEFT JOIN drivers d ON q.driver_id = d.id
       WHERE q.id = ?`, [id]);
    if (!q) return error('ไม่พบคิว', 404);
    if (q.status === 'cancelled' || q.status === 'completed') {
      return error('ไม่สามารถยืนยันคิวที่ยกเลิกหรือเสร็จสิ้นแล้ว', 400);
    }
    const isPrivileged = ['admin', 'super_admin', 'manager'].includes(user.role)
      || (typeof user.permissions === 'string' && user.permissions.includes('"queue"'));
    const isAssignedDriver = user.driver_id && (user.driver_id === q.driver_id || user.driver_id === q.backup_driver_id);
    if (!isPrivileged && !isAssignedDriver) {
      return error('ไม่มีสิทธิ์ยืนยันรับคิวนี้ (เฉพาะพนักงานขับรถที่ได้รับมอบหมายหรือผู้ดูแลระบบ)', 403);
    }
    const ts = now();
    await dbRun(env.DB,
      `UPDATE queue SET driver_confirmed_at = ?, driver_confirmed_by = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      [ts, user.id, user.id, ts, id]
    );
    await writeAuditLog(env.DB, user.id, user.display_name || user.username, 'confirm_queue', 'queue', id,
      { destination: q.destination, date: q.date, driver: q.driver_name });
    if (q.requester_id) {
      await createNotification(env.DB, q.requester_id, 'queue', 'พนักงานขับรถยืนยันรับคิวแล้ว',
        `${q.driver_name || user.display_name || 'พนักงานขับรถ'} ยืนยันรับคิววันที่ ${q.date} ไป${q.destination || ''} (รถ ${q.license_plate || '-'})`);
    }
    await notifyAllAdmins(env.DB, 'queue', 'พนักงานขับรถยืนยันรับคิวแล้ว',
      `${q.driver_name || user.display_name || 'พนักงานขับรถ'} ยืนยันรับคิววันที่ ${q.date} ไป${q.destination || ''}`);
    return success({ id, driver_confirmed_at: ts, message: 'ยืนยันรับคิวเรียบร้อยแล้ว' });
  }

  // --- POST /api/queue/:id/arrival --- พนักงานขับรถเช็กอินถึงปลายทางพร้อมถ่ายรูป
  if (path.match(/^\/api\/queue\/[^/]+\/arrival$/) && method === 'POST') {
    const id = path.split('/')[3];
    const q = await dbFirst(env.DB,
      `SELECT q.*, c.license_plate, d.name AS driver_name
       FROM queue q
       LEFT JOIN cars c ON q.car_id = c.id
       LEFT JOIN drivers d ON q.driver_id = d.id
       WHERE q.id = ?`, [id]);
    if (!q) return error('ไม่พบคิว', 404);
    if (q.status === 'cancelled') return error('ไม่สามารถบันทึกถึงปลายทางสำหรับคิวที่ยกเลิกแล้ว', 400);

    const isPrivileged = ['admin', 'super_admin', 'manager'].includes(user.role)
      || (typeof user.permissions === 'string' && user.permissions.includes('"queue"'));
    const isAssignedDriver = user.driver_id && (user.driver_id === q.driver_id || user.driver_id === q.backup_driver_id);
    if (!isPrivileged && !isAssignedDriver && user.role !== 'driver') {
      return error('ไม่มีสิทธิ์บันทึกการถึงปลายทางสำหรับคิวนี้', 403);
    }

    const body = await parseBody(request);
    if (!body?.photo_base64) {
      return error('กรุณาถ่ายรูปหรือแนบรูปภาพเมื่อถึงปลายทาง', 400);
    }
    const ts = now();
    let photoUrl = '';
    if (env.STORAGE) {
      const mimeMatch = String(body.photo_base64).match(/^data:(image\/[a-zA-Z0-9+.-]+);base64,/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const ext = mime.includes('png') ? 'png' : (mime.includes('webp') ? 'webp' : 'jpg');
      photoUrl = await uploadToR2(env, body.photo_base64, `arrival_${id}.${ext}`, 'ARRIVALS', mime);
    }
    if (!photoUrl) {
      // Fallback for local dev without R2 binding (only accept reasonably sized data URLs)
      const rawStr = String(body.photo_base64);
      photoUrl = rawStr.length <= 600000 ? rawStr : '';
    }
    const lat = (body.lat !== undefined && body.lat !== null && body.lat !== '') ? parseFloat(body.lat) : null;
    const lng = (body.lng !== undefined && body.lng !== null && body.lng !== '') ? parseFloat(body.lng) : null;
    const note = String(body.note || '').trim();
    const nextStatus = q.status === 'scheduled' ? 'ongoing' : q.status;

    await dbRun(env.DB,
      `UPDATE queue
       SET arrival_at = ?, arrival_photo = ?, arrival_lat = ?, arrival_lng = ?, arrival_note = ?,
           status = ?, updated_by = ?, updated_at = ?
       WHERE id = ?`,
      [ts, photoUrl, isNaN(lat) ? null : lat, isNaN(lng) ? null : lng, note, nextStatus, user.id, ts, id]
    );
    await writeAuditLog(env.DB, user.id, user.display_name || user.username, 'queue_arrival_checkin', 'queue', id,
      { destination: q.destination, arrival_at: ts, lat, lng, note });

    const timeHHMM = ts.length >= 16 ? ts.substring(11, 16) : '';
    const msg = `รถ ${q.license_plate || '-'} (${q.driver_name || user.display_name || '-'}) ถึงปลายทาง "${q.destination || '-'}" แล้ว เวลา ${timeHHMM} น.${note ? ' — ' + note : ''}`;

    // Notify vehicle management team + Deputy Directors (managers) + admins
    const viewers = await dbAll(env.DB,
      `SELECT id FROM users WHERE active = 1 AND (role IN ('admin','super_admin','manager') OR permissions LIKE '%"queue"%')`
    );
    const notified = new Set();
    for (const v of viewers) {
      if (v.id === user.id || notified.has(v.id)) continue;
      notified.add(v.id);
      await createNotification(env.DB, v.id, 'arrival', '📸 ถึงปลายทางแล้ว', msg);
    }
    if (q.requester_id && !notified.has(q.requester_id) && q.requester_id !== user.id) {
      await createNotification(env.DB, q.requester_id, 'arrival', '📸 รถถึงปลายทางแล้ว', msg);
    }

    return success({
      id,
      arrival_at: ts,
      arrival_photo: photoUrl,
      arrival_lat: isNaN(lat) ? null : lat,
      arrival_lng: isNaN(lng) ? null : lng,
      arrival_note: note,
      message: 'บันทึกภาพถึงปลายทางเรียบร้อยแล้ว'
    }, 201);
  }

  // --- POST /api/queue/:id/evaluate --- ผู้ขอใช้รถกรอกประเมินหลังเดินทาง
  if (path.match(/\/api\/queue\/[^/]+\/evaluate/) && method === 'POST') {
    const id = path.split('/')[3];
    const q = await dbFirst(env.DB, 'SELECT * FROM queue WHERE id = ?', [id]);
    if (!q) return error('ไม่พบคิว', 404);
    if (q.status !== 'completed') return error('ประเมินได้เฉพาะคิวที่เสร็จสิ้นแล้ว');
    // ตรวจสอบว่ายังไม่เคยประเมิน
    const existing = await dbFirst(env.DB, 'SELECT id FROM trip_evaluations WHERE queue_id = ? AND evaluator_id = ?', [id, user.id]);
    if (existing) return error('คุณได้ประเมินคิวนี้ไปแล้ว');
    const body = await parseBody(request);
    const evalId = generateUUID();
    await dbRun(env.DB,
      `INSERT INTO trip_evaluations (id, queue_id, evaluator_id,
        driver_behavior_score, vehicle_condition_score, punctuality_score,
        overall_score, problems, suggestions, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [evalId, id, user.id,
       body?.driver_behavior_score || null, body?.vehicle_condition_score || null,
       body?.punctuality_score || null, body?.overall_score || null,
       body?.problems || '', body?.suggestions || '', now()]
    );
    return success({ id: evalId, message: 'ประเมินการเดินทางเรียบร้อย' }, 201);
  }

  // --- GET /api/queue/:id/evaluation --- ดูผลประเมิน
  if (path.match(/\/api\/queue\/[^/]+\/evaluation/) && method === 'GET') {
    const id = path.split('/')[3];
    const rows = await dbAll(env.DB,
      `SELECT te.*, u.display_name AS evaluator_name
       FROM trip_evaluations te
       LEFT JOIN users u ON te.evaluator_id = u.id
       WHERE te.queue_id = ?`, [id]);
    return success(rows);
  }

  return error('Not Found', 404);
  } catch (e) {
    console.error('API Error:', e);
    return error(e.message || 'Internal Server Error', 500);
  }
}