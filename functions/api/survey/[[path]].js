// QR Survey — แบบประเมินผู้โดยสาร (PUBLIC submit, AUTH view)
import {
  dbAll, dbFirst, dbRun, generateUUID, now, success, error,
  parseBody, requirePermission
} from '../../_helpers.js';

export async function onRequest(context) {
  try {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;

  // --- GET /api/survey/drivers --- PUBLIC (สำหรับดึงรายชื่อคนขับให้ผู้โดยสารเลือกเอง)
  if (path === '/api/survey/drivers' && method === 'GET') {
      const drivers = await dbAll(env.DB, `
        SELECT d.id, d.name, d.status,
          COALESCE(c.license_plate, '') as license_plate,
          COALESCE(c.brand, '') as brand,
          COALESCE(c.model, '') as model
        FROM drivers d
        LEFT JOIN (
          SELECT q.driver_id, q.car_id, c2.license_plate, c2.brand, c2.model
          FROM queue q
          JOIN cars c2 ON q.car_id = c2.id
          WHERE q.status IN ('completed', 'ongoing', 'scheduled')
          GROUP BY q.driver_id
        ) c ON d.id = c.driver_id
        WHERE d.status = 'active'
          AND (d.assignment_type = 'primary' OR d.assignment_type IS NULL OR d.assignment_type = '')
        ORDER BY 
          CASE 
            WHEN d.name LIKE '%ชารี%' THEN 1
            WHEN d.name LIKE '%ณัฐวุฒิ%' THEN 2
            WHEN d.name LIKE '%สมชาย%' THEN 3
            WHEN d.name LIKE '%สุรเชษฐ์%' THEN 4
            ELSE 5
          END,
          d.name ASC
      `);
      return success(drivers);
  }

  // --- GET /api/survey/info or /api/survey/car-info --- PUBLIC (รองรับ queue_id, car_id, driver_id และผูกข้อมูลอัตโนมัติ)
  if ((path === '/api/survey/info' || path === '/api/survey/car-info') && method === 'GET') {
    const queueIdParam = url.searchParams.get('queue_id');
    const carId = url.searchParams.get('car_id');
    const driverId = url.searchParams.get('driver_id');

    if (queueIdParam) {
      const q = await dbFirst(env.DB,
        `SELECT q.id AS queue_id, q.car_id, q.driver_id, q.requested_by, q.requester_id,
                q.destination, q.date, q.time_start, q.time_end, q.status,
                c.license_plate, c.brand, c.model,
                d.name AS driver_name,
                u.display_name AS requester_display_name
         FROM queue q
         LEFT JOIN cars c ON q.car_id = c.id
         LEFT JOIN drivers d ON q.driver_id = d.id
         LEFT JOIN users u ON q.requester_id = u.id
         WHERE q.id = ?`, [queueIdParam]);
      if (!q) return error('ไม่พบข้อมูลคิวการเดินทาง', 404);
      const existing = await dbFirst(env.DB, `SELECT id FROM survey_responses WHERE queue_id = ? LIMIT 1`, [q.queue_id]);
      return success({
        queue_id: q.queue_id,
        car_id: q.car_id,
        id: q.car_id,
        license_plate: q.license_plate || '',
        brand: q.brand || '',
        model: q.model || '',
        driver_id: q.driver_id || null,
        driver_name: q.driver_name || null,
        requester_name: q.requested_by || q.requester_display_name || '',
        destination: q.destination || '',
        date: q.date || '',
        already_evaluated: !!existing
      });
    }

    if (driverId) {
        const driver = await dbFirst(env.DB, `SELECT id, name FROM drivers WHERE id = ?`, [driverId]);
        if (!driver) return error('ไม่พบพนักงานขับรถ', 404);

        const recentQueue = await dbFirst(env.DB,
          `SELECT q.id AS queue_id, q.car_id, q.requested_by, q.destination, q.date,
                  u.display_name AS requester_display_name
           FROM queue q
           LEFT JOIN users u ON q.requester_id = u.id
           WHERE q.driver_id = ? AND q.status IN ('ongoing','completed','scheduled')
           ORDER BY CASE WHEN q.status = 'ongoing' THEN 0 WHEN q.status = 'completed' THEN 1 ELSE 2 END,
                    q.date DESC, q.time_start DESC LIMIT 1`, [driverId]);
        let car = null;
        if (recentQueue?.car_id) {
            car = await dbFirst(env.DB, `SELECT id, license_plate, brand, model FROM cars WHERE id = ?`, [recentQueue.car_id]);
        }
        if (!car) {
            car = await dbFirst(env.DB, `SELECT id, license_plate, brand, model FROM cars WHERE status = 'active' LIMIT 1`);
        }
        const existing = recentQueue?.queue_id
          ? await dbFirst(env.DB, `SELECT id FROM survey_responses WHERE queue_id = ? LIMIT 1`, [recentQueue.queue_id])
          : null;
        return success({
          driver_id: driver.id,
          driver_name: driver.name,
          car_id: car?.id || null,
          ...car,
          queue_id: recentQueue?.queue_id || null,
          requester_name: recentQueue?.requested_by || recentQueue?.requester_display_name || '',
          destination: recentQueue?.destination || '',
          date: recentQueue?.date || '',
          already_evaluated: !!existing
        });
    }

    if (!carId) return error('กรุณาระบุ car_id, driver_id หรือ queue_id');
    const car = await dbFirst(env.DB,
      `SELECT id, license_plate, brand, model FROM cars WHERE id = ? OR license_plate = ?`, [carId, carId]);
    if (!car) return error('ไม่พบรถ', 404);
    const latestQueue = await dbFirst(env.DB,
      `SELECT q.id AS queue_id, q.driver_id, q.requested_by, q.destination, q.date,
              d.name AS driver_name, u.display_name AS requester_display_name
       FROM queue q
       LEFT JOIN drivers d ON q.driver_id = d.id
       LEFT JOIN users u ON q.requester_id = u.id
       WHERE q.car_id = ? AND q.status IN ('ongoing','completed','scheduled')
       ORDER BY CASE WHEN q.status = 'ongoing' THEN 0 WHEN q.status = 'completed' THEN 1 ELSE 2 END,
                q.date DESC, q.time_start DESC LIMIT 1`, [car.id]);

    const existing = latestQueue?.queue_id
      ? await dbFirst(env.DB, `SELECT id FROM survey_responses WHERE queue_id = ? LIMIT 1`, [latestQueue.queue_id])
      : null;

    return success({
      ...car,
      car_id: car.id,
      queue_id: latestQueue?.queue_id || null,
      driver_id: latestQueue?.driver_id || null,
      driver_name: latestQueue?.driver_name || null,
      requester_name: latestQueue?.requested_by || latestQueue?.requester_display_name || '',
      destination: latestQueue?.destination || '',
      date: latestQueue?.date || '',
      already_evaluated: !!existing
    });
  }

  // --- POST /api/survey/submit --- PUBLIC (ไม่ต้อง login, ผูก queue_id + driver_id + car_id + requester อัตโนมัติ)
  if (path === '/api/survey/submit' && method === 'POST') {
    const body = await parseBody(request);
    if (!body?.car_id && !body?.driver_id && !body?.queue_id) {
      return error('กรุณาระบุรถ พนักงานขับรถ หรือคิวการเดินทางที่ต้องการประเมิน');
    }

    let carId = body.car_id || null;
    let driverId = body.driver_id || null;
    let queueId = body.queue_id || null;
    let autoRequesterName = '';

    // 1. If queue_id is provided, resolve car_id, driver_id, requester_name directly from queue
    if (queueId) {
      const qRow = await dbFirst(env.DB,
        `SELECT q.id, q.car_id, q.driver_id, q.requested_by, u.display_name AS requester_display_name
         FROM queue q LEFT JOIN users u ON q.requester_id = u.id WHERE q.id = ?`, [queueId]);
      if (qRow) {
        carId = carId || qRow.car_id;
        driverId = driverId || qRow.driver_id;
        autoRequesterName = qRow.requested_by || qRow.requester_display_name || '';
      }
    }

    // 2. If queue_id is still missing, resolve from car_id or driver_id latest trip
    if (!queueId && (carId || driverId)) {
      const latestQueue = carId
        ? await dbFirst(env.DB,
            `SELECT q.id, q.car_id, q.driver_id, q.requested_by, u.display_name AS requester_display_name
             FROM queue q LEFT JOIN users u ON q.requester_id = u.id
             WHERE q.car_id = ? AND q.status IN ('ongoing','completed','scheduled')
             ORDER BY CASE WHEN q.status = 'ongoing' THEN 0 WHEN q.status = 'completed' THEN 1 ELSE 2 END,
                      q.date DESC, q.time_start DESC LIMIT 1`, [carId])
        : await dbFirst(env.DB,
            `SELECT q.id, q.car_id, q.driver_id, q.requested_by, u.display_name AS requester_display_name
             FROM queue q LEFT JOIN users u ON q.requester_id = u.id
             WHERE q.driver_id = ? AND q.status IN ('ongoing','completed','scheduled')
             ORDER BY CASE WHEN q.status = 'ongoing' THEN 0 WHEN q.status = 'completed' THEN 1 ELSE 2 END,
                      q.date DESC, q.time_start DESC LIMIT 1`, [driverId]);
      if (latestQueue) {
        queueId = latestQueue.id;
        carId = carId || latestQueue.car_id;
        driverId = driverId || latestQueue.driver_id;
        autoRequesterName = latestQueue.requested_by || latestQueue.requester_display_name || '';
      }
    }

    if (queueId) {
      const dup = await dbFirst(env.DB, `SELECT id FROM survey_responses WHERE queue_id = ? LIMIT 1`, [queueId]);
      if (dup) {
        return error('คิวการเดินทางนี้ได้รับการประเมินเรียบร้อยแล้ว', 400);
      }
    }

    if (!carId) {
      const fbCar = await dbFirst(env.DB, `SELECT id FROM cars WHERE status = 'active' LIMIT 1`);
      carId = fbCar?.id || 'NO_CAR_ID';
    }

    const respondentName = (body.respondent_name && String(body.respondent_name).trim()) || autoRequesterName || '';
    const id = generateUUID();
    const createdAt = now();
    await dbRun(env.DB,
      `INSERT INTO survey_responses (id, car_id, queue_id, driver_id,
        politeness_score, safety_score, punctuality_score,
        cleanliness_score, appearance_score, overall_score,
        comment, respondent_name, ip_address, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, carId, queueId, driverId,
       body.politeness_score || null, body.safety_score || null,
       body.punctuality_score || null, body.cleanliness_score || null,
       body.appearance_score || null, body.overall_score || null,
       body.comment || '', respondentName,
       request.headers.get('CF-Connecting-IP') || request.headers.get('x-real-ip') || '',
       request.headers.get('User-Agent') || '',
       createdAt]
    );
    return success({ id, queue_id: queueId, car_id: carId, driver_id: driverId, respondent_name: respondentName, message: 'ขอบคุณสำหรับการประเมิน' }, 201);
  }

  // ต่อจากนี้ต้อง login
  const user = env.user;
  if (!user) return error('Unauthorized', 401);

  // --- GET /api/survey/results ---
  if (path === '/api/survey/results' && method === 'GET') {
    const carId = url.searchParams.get('car_id');
    const driverId = url.searchParams.get('driver_id');
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const where = [];
    const params = [];
    if (carId) { where.push('sr.car_id = ?'); params.push(carId); }
    if (driverId) { where.push('sr.driver_id = ?'); params.push(driverId); }
    if (dateFrom) { where.push('sr.created_at >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('sr.created_at <= ?'); params.push(dateTo.includes('T') ? dateTo : dateTo + 'T23:59:59'); }
    const rows = await dbAll(env.DB,
      `SELECT sr.*, c.license_plate, c.brand, c.model, 
              d.name AS driver_name, d.first_name, d.last_name, d.title
       FROM survey_responses sr
       LEFT JOIN cars c ON sr.car_id = c.id
       LEFT JOIN drivers d ON sr.driver_id = d.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY sr.created_at DESC LIMIT 500`,
      params
    );
    return success(rows);
  }

  // --- GET /api/survey/summary --- สรุปคะแนนเฉลี่ยรายพนักงาน
  if (path === '/api/survey/summary' && method === 'GET') {
    const rows = await dbAll(env.DB,
      `SELECT sr.driver_id, d.name AS driver_name, d.first_name, d.last_name,
       COUNT(*) AS total_responses,
       ROUND(AVG(sr.politeness_score), 2) AS avg_politeness,
       ROUND(AVG(sr.safety_score), 2) AS avg_safety,
       ROUND(AVG(sr.punctuality_score), 2) AS avg_punctuality,
       ROUND(AVG(sr.cleanliness_score), 2) AS avg_cleanliness,
       ROUND(AVG(sr.appearance_score), 2) AS avg_appearance,
       ROUND(AVG(sr.overall_score), 2) AS avg_overall
       FROM survey_responses sr
       LEFT JOIN drivers d ON sr.driver_id = d.id
       WHERE sr.driver_id IS NOT NULL
       GROUP BY sr.driver_id
       ORDER BY avg_overall DESC`
    );
    return success(rows);
  }

  // --- DELETE /api/survey/:id --- ลบผลการประเมิน (Admin only)
  const deleteMatch = path.match(/^\/api\/survey\/([a-zA-Z0-9_-]+)$/);
  if (deleteMatch && method === 'DELETE') {
    if (user.role !== 'admin' && user.role !== 'super_admin') {
      return error('Forbidden', 403);
    }
    const responseId = deleteMatch[1];
    await dbRun(env.DB, `DELETE FROM survey_responses WHERE id = ?`, [responseId]);
    return success({ message: 'ลบข้อมูลแบบประเมินเรียบร้อยแล้ว' });
  }

  return error('Not Found', 404);
  } catch (e) {
    console.error('API Error:', e);
    return error(e.message || 'Internal Server Error', 500);
  }
}
