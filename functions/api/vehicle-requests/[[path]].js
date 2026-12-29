// Vehicle Request System — ขอใช้รถออนไลน์
import {
  dbAll, dbFirst, dbRun, generateUUID, now, todayThai, success, error,
  parseBody, requirePermission, writeAuditLog,
  createNotification, uploadToR2, sendEmailViaGAS,
  sendRequestCreatedEmail, sendRequestCancelledEmail, sendRequestApprovedEmail
} from '../../_helpers.js';

const THAI_MONTHS_FULL = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
const THAI_DAYS_FULL = ['วันอาทิตย์', 'วันจันทร์', 'วันอังคาร', 'วันพุธ', 'วันพฤหัสบดี', 'วันศุกร์', 'วันเสาร์'];

function formatThaiDateFull(dateStr, includeDay = false) {
  if (!dateStr) return '-';
  try {
    const s = String(dateStr).substring(0, 10);
    const d = new Date(s + 'T00:00:00');
    if (isNaN(d.getTime())) return String(dateStr);
    const base = `${d.getDate()} ${THAI_MONTHS_FULL[d.getMonth()]} ${d.getFullYear() + 543}`;
    return includeDay ? `${THAI_DAYS_FULL[d.getDay()]}ที่ ${base}` : base;
  } catch { return String(dateStr); }
}

function isIsoDate(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

const _vrCostColsEnsured = new WeakSet();
async function ensureVrCostColumns(db) {
  if (!db || _vrCostColsEnsured.has(db)) return;
  const cols = [
    'ALTER TABLE vehicle_requests ADD COLUMN has_fuel_cost INTEGER DEFAULT 0',
    'ALTER TABLE vehicle_requests ADD COLUMN fuel_cost_amount REAL DEFAULT 0',
    'ALTER TABLE vehicle_requests ADD COLUMN has_driver_allowance INTEGER DEFAULT 0',
    'ALTER TABLE vehicle_requests ADD COLUMN driver_allowance_amount REAL DEFAULT 0'
  ];
  for (const sql of cols) {
    try { await dbRun(db, sql, []); } catch (_) {}
  }
  _vrCostColsEnsured.add(db);
}

export async function onRequest(context) {
  try {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const user = env.user;
  if (!user) return error('Unauthorized', 401);
  await ensureVrCostColumns(env.DB);

  // --- GET /api/vehicle-requests/rates --- ดึงเรทค่าน้ำมันและเบี้ยเลี้ยงราชการจาก system_settings
  if (path === '/api/vehicle-requests/rates' && method === 'GET') {
    const keys = [
      'gov_fuel_rate_per_km',
      'gov_allowance_full_day',
      'gov_allowance_half_day',
      'gov_allowance_min_hours_half',
      'gov_allowance_min_hours_full'
    ];
    const rows = await dbAll(env.DB,
      `SELECT key, value FROM system_settings WHERE key IN (${keys.map(() => '?').join(',')})`,
      keys
    );
    const map = {};
    for (const r of rows) map[r.key] = r.value;
    return success({
      fuel_rate_per_km: parseFloat(map.gov_fuel_rate_per_km) || 4,
      allowance_full_day: parseFloat(map.gov_allowance_full_day) || 240,
      allowance_half_day: parseFloat(map.gov_allowance_half_day) || 120,
      allowance_min_hours_half: parseFloat(map.gov_allowance_min_hours_half) || 6,
      allowance_min_hours_full: parseFloat(map.gov_allowance_min_hours_full) || 12
    });
  }

  // --- GET /api/vehicle-requests ---
  if (path === '/api/vehicle-requests' && method === 'GET') {
    const status = url.searchParams.get('status');
    const requesterId = url.searchParams.get('requester_id');
    const date = url.searchParams.get('date');
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const needsSignature = url.searchParams.get('needs_signature');
    const where = [];
    const params = [];
    if (status) {
      if (status === 'pending') {
        where.push("vr.status IN ('pending', 'pending_supervisor', 'pending_executive')");
      } else {
        where.push('vr.status = ?');
        params.push(status);
      }
    }
    const isPrivileged = ['admin', 'super_admin', 'manager'].includes(user.role) || (typeof user.permissions === 'string' && user.permissions.includes('"queue"'));
    if (!isPrivileged) {
      // Normal staff / drivers / viewers can ONLY view their own requests
      where.push('vr.requester_id = ?');
      params.push(user.id);
    } else if (requesterId) {
      where.push('vr.requester_id = ?');
      params.push(requesterId);
    }
    if (date) { where.push('vr.date = ?'); params.push(date); }
    if (dateFrom) { where.push('vr.date >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('vr.date <= ?'); params.push(dateTo); }
    if (needsSignature === 'true') { where.push('vr.signature_image IS NULL'); }
    const rows = await dbAll(env.DB,
      `SELECT vr.*, c.license_plate, c.brand AS car_brand,
       d.name AS driver_name, d.line_id AS driver_line_id, d.phone AS driver_phone,
       u.display_name AS approved_by_name,
       uc.display_name AS requester_display_name,
       uc.phone AS requester_phone,
       uc.display_name AS created_by_name,
       q.status AS queue_status,
       q.driver_confirmed_at,
       q.arrival_at,
       q.arrival_photo,
       (SELECT sr.id FROM survey_responses sr WHERE sr.queue_id = vr.assigned_queue_id LIMIT 1) AS survey_id
       FROM vehicle_requests vr
       LEFT JOIN cars c ON vr.assigned_car_id = c.id
       LEFT JOIN drivers d ON vr.assigned_driver_id = d.id
       LEFT JOIN users u ON vr.approved_by = u.id
       LEFT JOIN users uc ON vr.requester_id = uc.id
       LEFT JOIN queue q ON vr.assigned_queue_id = q.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY vr.created_at DESC LIMIT 500`,
      params
    );
    return success(rows);
  }

  // --- GET /api/vehicle-requests/:id ---
  if (path.match(/^\/api\/vehicle-requests\/[^/]+$/) && !path.endsWith('/rates') && method === 'GET') {
    const id = path.split('/').pop();
    const row = await dbFirst(env.DB,
      `SELECT vr.*, c.license_plate, c.brand AS car_brand,
       d.name AS driver_name, d.line_id AS driver_line_id, d.phone AS driver_phone,
       u.display_name AS approved_by_name,
       uc.display_name AS requester_display_name,
       uc.phone AS requester_phone,
       uc.display_name AS created_by_name
       FROM vehicle_requests vr
       LEFT JOIN cars c ON vr.assigned_car_id = c.id
       LEFT JOIN drivers d ON vr.assigned_driver_id = d.id
       LEFT JOIN users u ON vr.approved_by = u.id
       LEFT JOIN users uc ON vr.requester_id = uc.id
       WHERE vr.id = ?`, [id]);
    if (!row) return error('ไม่พบคำขอใช้รถ', 404);
    const isPrivileged = ['admin', 'super_admin', 'manager'].includes(user.role) || (typeof user.permissions === 'string' && user.permissions.includes('"queue"'));
    if (!isPrivileged && row.requester_id !== user.id) {
      return error('ไม่มีสิทธิ์เข้าถึงคำขอนี้', 403);
    }
    return success(row);
  }

  // --- POST /api/vehicle-requests --- สร้างคำขอใช้รถ
  if (path === '/api/vehicle-requests' && method === 'POST') {
    const body = await parseBody(request);
    if (!body?.date || !body?.destination) return error('กรุณาระบุวันที่และสถานที่ปลายทาง');

    const reqDate = String(body.date).trim();
    const reqReturnDate = String(body.return_date || reqDate).trim();
    const timeStart = body.time_start || '00:00';
    const timeEnd = body.time_end || '23:59';

    if (!isIsoDate(reqDate) || !isIsoDate(reqReturnDate)) {
      return error('รูปแบบวันที่ไม่ถูกต้อง (ต้องเป็น YYYY-MM-DD)', 400);
    }
    if (reqReturnDate < reqDate) {
      return error('วันที่สิ้นสุดการเดินทางต้องไม่ก่อนวันที่เริ่มต้นเดินทาง', 400);
    }
    if (reqDate === reqReturnDate && body.time_start && body.time_end && timeEnd <= timeStart) {
      return error('เวลาสิ้นสุดต้องมากกว่าเวลาเริ่มต้นเดินทาง', 400);
    }

    const queryStart = `${reqDate} ${timeStart}`;
    const queryEnd = `${reqReturnDate} ${timeEnd}`;
    const today = todayThai();
    const includesToday = (reqDate <= today && reqReturnDate >= today) ? 1 : 0;

    // 1. Check available cars during the period (intersect against active cars only — never double-count)
    const activeCars = await dbAll(env.DB,
      "SELECT id FROM cars WHERE (status IS NULL OR status NOT IN ('under_repair', 'maintenance', 'retired', 'inactive'))", []
    );

    const repairingCars = await dbAll(env.DB, `
      SELECT DISTINCT car_id FROM repair_log
      WHERE car_id IS NOT NULL
        AND status = 'repairing'
        AND date_reported <= ?
        AND (
          (date_completed IS NOT NULL AND date_completed >= ?)
          OR (date_completed IS NULL AND ? = 1)
        )
    `, [reqReturnDate, reqDate, includesToday]);
    const busyCarIds = new Set(repairingCars.map(r => r.car_id));

    const usedCars = await dbAll(env.DB, `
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
    `, [includesToday, queryEnd, queryStart]);
    for (const c of usedCars) busyCarIds.add(c.car_id);

    const totalCarsAvailable = activeCars.filter(c => !busyCarIds.has(c.id)).length;

    // 2. Check available drivers during the period (intersect against active drivers only)
    const activeDrivers = await dbAll(env.DB, `
      SELECT id FROM drivers
      WHERE (status IS NULL OR status = 'active')
        AND (license_expiry IS NULL OR license_expiry = '' OR license_expiry >= ?)
    `, [reqDate]);

    const busyDriverIds = new Set();
    const usedDrivers = await dbAll(env.DB, `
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
    `, [includesToday, queryEnd, queryStart]);
    for (const d of usedDrivers) busyDriverIds.add(d.driver_id);

    const leaveDrivers = await dbAll(env.DB, `
      SELECT DISTINCT driver_id FROM leaves
      WHERE status IN ('approved', 'pending') AND start_date <= ? AND end_date >= ?
    `, [reqReturnDate, reqDate]);
    for (const l of leaveDrivers) busyDriverIds.add(l.driver_id);

    const totalDriversAvailable = activeDrivers.filter(d => !busyDriverIds.has(d.id)).length;

    if (!body.is_backdate && (totalCarsAvailable <= 0 || totalDriversAvailable <= 0)) {
      let reason = [];
      if (totalCarsAvailable <= 0) reason.push('ไม่มีรถว่าง');
      if (totalDriversAvailable <= 0) reason.push('ไม่มีพนักงานขับรถว่าง');
      return error(`ไม่สามารถขอใช้รถได้ เนื่องจาก${reason.join(' และ ')}ในช่วงเวลานี้`, 400);
    }

    const id = generateUUID();
    const ts = now();
    const yearCE = parseInt(reqDate.substring(0, 4), 10) || new Date().getFullYear();
    const yearBE = yearCE + 543;
    const passengerCount = Math.max(1, Math.min(200, parseInt(body.passengers, 10) || 1));
    const prefixLike = `พค.(ยพ.) %/${yearBE}`;
    
    const maxRow = await dbFirst(env.DB, `SELECT MAX(request_no) as max_no FROM vehicle_requests WHERE request_no LIKE ?`, [prefixLike]);
    let nextNum = 1;
    if (maxRow && maxRow.max_no) {
      const match = maxRow.max_no.match(/พค\.\(ยพ\.\)\s+(\d+)\/\d{4}/);
      if (match && match[1]) {
        nextNum = parseInt(match[1], 10) + 1;
      }
    }
    const requestNo = `พค.(ยพ.) ${nextNum.toString().padStart(4, '0')}/${yearBE}`;
    const reqDept = body.requester_department || body.department || '';

    let routeText = body.route || '';
    if (!routeText && (body.tambon || body.amphoe || body.province)) {
      const parts = [];
      if (body.tambon) parts.push(`ต.${body.tambon}`);
      if (body.amphoe) parts.push(`อ.${body.amphoe}`);
      if (body.province) parts.push(`จ.${body.province}`);
      routeText = parts.join(' ');
    }

    let finalNotes = body.notes || '';
    if (body.is_backdate && !finalNotes.includes('[บันทึกย้อนหลัง]')) {
      finalNotes = (finalNotes ? `[บันทึกย้อนหลัง] ${finalNotes}` : '[บันทึกย้อนหลัง]');
    }

    await dbRun(env.DB,
      `INSERT INTO vehicle_requests (id, request_no, requester_id, requester_name, requester_department,
        date, return_date, time_start, time_end, destination, route, purpose,
        passengers, passenger_names, priority, is_urgent,
        status, notes, waypoints, dest_lat, dest_lng, estimated_km, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_supervisor', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, requestNo, user.id, body.requester_name || user.display_name || '',
       reqDept,
       body.date, body.return_date || body.date, body.time_start || null, body.time_end || null,
       body.destination, routeText,
       body.purpose || '', passengerCount,
       JSON.stringify(body.passenger_names || []),
       body.priority || (body.is_backdate ? 'urgent' : 'general'), (body.is_urgent || body.is_backdate) ? 1 : 0,
       finalNotes, body.waypoints || null, body.dest_lat || null, body.dest_lng || null, body.estimated_km || null, user.id, ts, ts]
    );

    // Sync user's display_name, phone, and department to profile
    if (body.requester_name && body.requester_name !== user.display_name) {
      await dbRun(env.DB, 'UPDATE users SET display_name = ? WHERE id = ?', [body.requester_name, user.id]);
    }
    if (body.requester_phone || body.phone) {
      await dbRun(env.DB, 'UPDATE users SET phone = ? WHERE id = ?', [body.requester_phone || body.phone, user.id]);
    }
    if (reqDept) {
      await dbRun(env.DB, 'UPDATE users SET department = ? WHERE id = ?', [reqDept, user.id]);
    }

    await writeAuditLog(env.DB, user.id, user.display_name || user.username, 'create_vehicle_request', 'vehicle_request', id, { date: body.date, destination: body.destination, is_backdate: !!body.is_backdate });
    
    // แจ้งคนจัดคิว + admin
    const queueManagers = await dbAll(env.DB,
      `SELECT id FROM users WHERE active = 1 AND (role IN ('admin','super_admin') OR permissions LIKE '%"queue"%')`
    );
    for (const mgr of queueManagers) {
      await createNotification(env.DB, mgr.id, 'vehicle_request', 'คำขอใช้รถใหม่',
        `${body.requester_name || user.display_name || ''} ขอใช้รถวันที่ ${body.date}${body.return_date && body.return_date !== body.date ? ' ถึง ' + body.return_date : ''} ไป${body.destination}`);
    }

    // Send confirmation email to requester
    try {
      const createdRow = await dbFirst(env.DB, 'SELECT * FROM vehicle_requests WHERE id = ?', [id]);
      if (createdRow) {
        await sendRequestCreatedEmail(env, createdRow, user);
      }
    } catch (emailErr) {
      console.error('Error sending request created email:', emailErr);
    }

    return success({ id, message: 'สร้างคำขอใช้รถเรียบร้อย' }, 201);
  }

  // --- PUT /api/vehicle-requests/:id --- แก้ไขคำขอ (เฉพาะ pending)
  if (path.match(/^\/api\/vehicle-requests\/[^/]+$/) && method === 'PUT'
      && !path.includes('/approve') && !path.includes('/reject')) {
    const id = path.split('/').pop();
    const row = await dbFirst(env.DB, 'SELECT * FROM vehicle_requests WHERE id = ?', [id]);
    if (!row) return error('ไม่พบคำขอใช้รถ', 404);
    if (row.status !== 'pending_supervisor') return error('แก้ไขได้เฉพาะคำขอที่ยังรอหัวหน้างานอนุมัติ');
    if (row.requester_id !== user.id && user.role !== 'admin' && user.role !== 'super_admin')
      return error('ไม่มีสิทธิ์แก้ไขคำขอนี้', 403);
    const body = await parseBody(request);
    const nextDate = body.date !== undefined ? String(body.date).trim() : row.date;
    const nextReturnDate = body.return_date !== undefined ? String(body.return_date || nextDate).trim() : (row.return_date || nextDate);
    const nextTimeStart = body.time_start !== undefined ? body.time_start : row.time_start;
    const nextTimeEnd = body.time_end !== undefined ? body.time_end : row.time_end;
    if (!isIsoDate(nextDate) || !isIsoDate(nextReturnDate)) {
      return error('รูปแบบวันที่ไม่ถูกต้อง (ต้องเป็น YYYY-MM-DD)', 400);
    }
    if (nextReturnDate < nextDate) {
      return error('วันที่สิ้นสุดการเดินทางต้องไม่ก่อนวันที่เริ่มต้นเดินทาง', 400);
    }
    if (nextDate === nextReturnDate && nextTimeStart && nextTimeEnd && nextTimeEnd <= nextTimeStart) {
      return error('เวลาสิ้นสุดต้องมากกว่าเวลาเริ่มต้นเดินทาง', 400);
    }
    if (body.passengers !== undefined) {
      body.passengers = Math.max(1, Math.min(200, parseInt(body.passengers, 10) || 1));
    }
    const sets = [];
    const params = [];
    const fields = ['date','return_date','time_start','time_end','destination','route','purpose',
      'passengers','requester_department','priority','is_urgent','notes','requester_name',
      'dest_lat','dest_lng','estimated_km'];
    for (const f of fields) {
      if (body[f] !== undefined) { sets.push(`${f} = ?`); params.push(body[f]); }
    }
    if (body.passenger_names !== undefined) { sets.push('passenger_names = ?'); params.push(JSON.stringify(body.passenger_names)); }
    if (!sets.length) return error('ไม่มีข้อมูลที่จะอัปเดต');
    sets.push('updated_by = ?'); params.push(user.id);
    sets.push('updated_at = ?'); params.push(now());
    params.push(id);
    await dbRun(env.DB, `UPDATE vehicle_requests SET ${sets.join(', ')} WHERE id = ?`, params);
    return success({ message: 'แก้ไขคำขอเรียบร้อย' });
  }

  // --- DELETE or PUT/POST /cancel /api/vehicle-requests/:id --- ยกเลิกคำขอ (ต้องล่วงหน้าอย่างน้อย 3 วัน)
  const isCancelSubpath = path.match(/^\/api\/vehicle-requests\/([^/]+)\/cancel$/);
  const isDirectCancelDelete = path.match(/^\/api\/vehicle-requests\/([^/]+)$/) && method === 'DELETE';
  if (isDirectCancelDelete || (isCancelSubpath && (method === 'PUT' || method === 'POST' || method === 'DELETE'))) {
    const id = isCancelSubpath ? isCancelSubpath[1] : path.split('/').pop();
    const row = await dbFirst(env.DB, 'SELECT * FROM vehicle_requests WHERE id = ?', [id]);
    if (!row) return error('ไม่พบคำขอใช้รถ', 404);
    if (row.requester_id !== user.id && user.role !== 'admin' && user.role !== 'super_admin' && user.role !== 'manager')
      return error('ไม่มีสิทธิ์ยกเลิกคำขอนี้', 403);

    if (row.status === 'cancelled' || row.status === 'rejected') {
      return error('คำขอนี้ถูกยกเลิกหรือไม่อนุมัติไปแล้ว', 400);
    }

    // Rule 5: Cancellation must be at least 3 days in advance for normal requesters
    const isSpecialUser = (user.role === 'admin' || user.role === 'super_admin' || user.role === 'manager');
    if (!isSpecialUser && row.requester_id === user.id) {
      const todayStr = todayThai();
      const tripDate = new Date(row.date + 'T00:00:00');
      const todayDate = new Date(todayStr + 'T00:00:00');
      const diffTime = tripDate.getTime() - todayDate.getTime();
      const diffDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24));
      
      if (diffDays < 3) {
        return error('สามารถยกเลิกคำขอใช้รถล่วงหน้าอย่างน้อย 3 วันทำการก่อนวันเดินทางเท่านั้น หากจำเป็นเร่งด่วนกรุณาติดต่อผู้จัดคิวโดยตรง', 400);
      }
    }

    const ts = now();
    await dbRun(env.DB,
      `UPDATE vehicle_requests SET status = 'cancelled', updated_by = ?, updated_at = ? WHERE id = ?`, [user.id, ts, id]);
    
    // Also cancel assigned queue if already queued
    if (row.assigned_queue_id) {
      await dbRun(env.DB, `UPDATE queue SET status = 'cancelled', updated_at = ? WHERE id = ?`, [ts, row.assigned_queue_id]);
    }

    await writeAuditLog(env.DB, user.id, user.display_name || user.username, 'cancel_vehicle_request', 'vehicle_request', id, null);
    
    // Get requester email
    const requester = await dbFirst(env.DB, 'SELECT email, display_name, first_name FROM users WHERE id = ?', [row.requester_id]);
    if (requester && requester.email) {
      try {
        await sendRequestCancelledEmail(env, row, requester, user.display_name || user.username);
      } catch (emailErr) {
        console.error('Error sending request cancelled email:', emailErr);
        await sendEmailViaGAS(env, requester.email, 'ยกเลิกการขอใช้รถ', `คำขอใช้รถเลขที่ ${row.request_no} วันที่ ${row.date} ไปยัง ${row.destination} ได้ถูกยกเลิกแล้ว`);
      }
    }

    // Return line message template for frontend
    const lineMessage = `🚫 [แจ้งยกเลิกการใช้รถราชการ]\n📌 เลขที่คำขอ: ${row.request_no}\n📅 วันที่เดินทาง: ${formatThaiDateFull(row.date)}\n📍 ปลายทาง: ${row.destination}\n👤 ผู้ขอใช้: ${row.requester_name}\n❌ ยกเลิกโดย: ${user.display_name || user.username}`;
    return success({ message: 'ยกเลิกคำขอเรียบร้อย', lineMessage });
  }

  // --- POST /api/vehicle-requests/bulk-approve ---
  if (path === '/api/vehicle-requests/bulk-approve' && method === 'POST') {
    try { requirePermission(user, 'queue', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const body = await parseBody(request);
    if (!body || !body.ids || !Array.isArray(body.ids) || body.ids.length === 0) {
      return error('ไม่มีรายการที่เลือก');
    }
    const ts = now();
    let signatureImagePath = null;
    if (body.signature_base64) {
      const b64Data = body.signature_base64.split(',')[1] || body.signature_base64;
      signatureImagePath = `signature_bulk_${ts.replace(/[: -]/g, '')}.png`;
      await uploadToR2(env, b64Data, signatureImagePath, 'SIGNATURES', 'image/png');
    }
    
    for (const id of body.ids) {
      await dbRun(env.DB,
        `UPDATE vehicle_requests SET signature_image = ?, updated_by = ?, updated_at = ? WHERE id = ? AND status = 'approved' AND signature_image IS NULL`,
        [signatureImagePath, user.id, ts, id]
      );
      // We don't update queue status here, just add signature.
      await writeAuditLog(env.DB, user.id, user.display_name || user.username, 'bulk_approve_vehicle_request', 'vehicle_request', id, { signature_image: signatureImagePath });
    }
    return success({ message: 'อนุมัติเรียบร้อย' });
  }

  // --- PUT /api/vehicle-requests/:id/approve-supervisor ---
  if (path.match(/^\/api\/vehicle-requests\/[^/]+\/approve-supervisor$/) && method === 'PUT') {
    const id = path.split('/').slice(-2, -1)[0];
    const row = await dbFirst(env.DB, 'SELECT * FROM vehicle_requests WHERE id = ?', [id]);
    if (!row) return error('ไม่พบคำขอใช้รถ', 404);
    if (row.status !== 'pending_supervisor') return error('สถานะไม่ใช่รอหัวหน้างานอนุมัติ');
    
    // Authorization: Must have manager, admin, or super_admin role
    if (user.role !== 'manager' && user.role !== 'admin' && user.role !== 'super_admin') {
      return error('ไม่มีสิทธิ์หัวหน้างาน', 403);
    }
    if (row.requester_id === user.id && user.role !== 'super_admin') {
      return error('ไม่สามารถอนุมัติคำขอของตนเองได้ ต้องให้หัวหน้างานท่านอื่นหรือผู้บริหารเป็นผู้อนุมัติ', 403);
    }
    
    const ts = now();
    await dbRun(env.DB,
      `UPDATE vehicle_requests SET status = 'pending_executive', supervisor_id = ?, supervisor_approved_at = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      [user.id, ts, user.id, ts, id]
    );
    await writeAuditLog(env.DB, user.id, user.display_name || user.username, 'supervisor_approve_vehicle_request', 'vehicle_request', id, null);
    return success({ message: 'หัวหน้างานอนุมัติเรียบร้อย ส่งต่อให้ผู้บริหาร/งานยานพาหนะ' });
  }

  // --- PUT /api/vehicle-requests/:id/approve --- คนจัดคิวกดอนุมัติ (หลัง ผอ.เซ็นกระดาษ หรืออนุมัติขั้นสุดท้าย)
  if (path.match(/^\/api\/vehicle-requests\/[^/]+\/approve$/) && method === 'PUT') {
    try { requirePermission(user, 'queue', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    try {
    const id = path.split('/').slice(-2, -1)[0];
    const row = await dbFirst(env.DB, 'SELECT * FROM vehicle_requests WHERE id = ?', [id]);
    if (!row) return error('ไม่พบคำขอใช้รถ', 404);
    if (row.status !== 'pending_executive' && row.status !== 'pending_supervisor') return error(`ไม่สามารถอนุมัติได้ สถานะปัจจุบัน: ${row.status}`);

    const body = await parseBody(request);
    if (!body?.assigned_car_id || !body?.assigned_driver_id) return error('กรุณาระบุรถและพนักงานขับรถ');

    const returnDate = row.return_date || row.date;
    const timeStart = row.time_start || '08:00';
    const timeEnd = row.time_end || '17:00';
    const estKm = parseFloat(row.estimated_km) || 0;

    const blockers = [];
    const isOverride = !!(body.override || body.force_queue);
    const overrideReason = (body.override_reason || '').trim();

    // 1. Validation: ตรวจสอบสถานะรถ
    const carCheck = await dbFirst(env.DB, 'SELECT id, status, license_plate, brand, model FROM cars WHERE id = ?', [body.assigned_car_id]);
    if (!carCheck) return error('ไม่พบข้อมูลรถ');
    if (carCheck.status === 'under_repair' || carCheck.status === 'maintenance') {
      blockers.push(`🚗 รถทะเบียน ${carCheck.license_plate} อยู่ระหว่างซ่อมหรือเช็คระยะ`);
    } else if (carCheck.status === 'inactive') {
      blockers.push(`🚗 รถทะเบียน ${carCheck.license_plate} ถูกระงับการใช้งาน`);
    }

    // ตรวจสอบรายการแจ้งซ่อมค้าง
    const activeRepair = await dbFirst(env.DB, `
      SELECT id, issue_description, service_type FROM repair_log 
      WHERE car_id = ? 
      AND status IN ('requested', 'approved', 'inspected', 'documented', 'repairing')
      AND date_reported <= ? AND (date_completed IS NULL OR date_completed >= ?)
    `, [body.assigned_car_id, returnDate, row.date]);
    if (activeRepair) {
      blockers.push(`🚗 รถทะเบียน ${carCheck.license_plate} มีรายการแจ้งซ่อม/เช็คระยะค้างอยู่ (${activeRepair.issue_description || activeRepair.service_type || 'กำลังซ่อม'})`);
    }

    // 2. Validation: ตรวจสอบพนักงานขับรถ
    const driverCheck = await dbFirst(env.DB, 'SELECT id, name, license_expiry, status, line_id, phone FROM drivers WHERE id = ?', [body.assigned_driver_id]);
    if (!driverCheck) return error('ไม่พบข้อมูลพนักงานขับรถ');
    if (driverCheck.status === 'inactive') {
      blockers.push(`👤 พนักงานขับรถ '${driverCheck.name}' ถูกระงับการปฏิบัติงาน`);
    } else if (driverCheck.status === 'on_leave') {
      blockers.push(`👤 พนักงานขับรถ '${driverCheck.name}' อยู่ระหว่างการลา`);
    }
    if (driverCheck.license_expiry && driverCheck.license_expiry < new Date().toISOString().substr(0,10)) {
      blockers.push(`👤 ใบขับขี่พนักงานขับรถ '${driverCheck.name}' หมดอายุแล้ว (${driverCheck.license_expiry})`);
    }

    // ตรวจสอบตารางการลา (leaves)
    const activeLeave = await dbFirst(env.DB, `
      SELECT leave_type, start_date, end_date FROM leaves
      WHERE driver_id = ? AND status IN ('approved', 'pending')
      AND start_date <= ? AND end_date >= ?
    `, [body.assigned_driver_id, returnDate, row.date]);
    if (activeLeave) {
      const ltype = activeLeave.leave_type === 'sick' ? 'ลาป่วย' : (activeLeave.leave_type === 'personal' ? 'ลากิจ' : (activeLeave.leave_type === 'vacation' ? 'ลาพักผ่อน' : 'ลา'));
      blockers.push(`👤 พนักงานขับรถ '${driverCheck.name}' ลางาน (${ltype} วันที่ ${activeLeave.start_date} ถึง ${activeLeave.end_date})`);
    }

    // 3. กฎความล้า (Fatigue Rule): ขับสะสม >= 400 กม. ในวันก่อนหน้า
    try {
      const targetD = new Date(row.date + 'T00:00:00');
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
        `, [body.assigned_driver_id, prevDateStr, prevDateStr]);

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
      console.error('Fatigue check error in approve:', fatigueErr);
    }

    // 4. ตรวจสอบคิวซ้อน (Conflict detection)
    if (!isOverride) {
      const queryStart = `${row.date} ${timeStart}`;
      const queryEnd = `${returnDate} ${timeEnd}`;
      const conflicts = await dbAll(env.DB,
        `SELECT q.id, q.time_start, q.time_end, q.date, q.return_date, c.license_plate, d.name AS driver_name
         FROM queue q
         LEFT JOIN cars c ON q.car_id = c.id
         LEFT JOIN drivers d ON q.driver_id = d.id
         WHERE q.status NOT IN ('cancelled','completed')
         AND q.date <= ? AND COALESCE(NULLIF(q.return_date, ''), q.date) >= ?
         AND (q.car_id = ? OR q.driver_id = ?)`,
        [returnDate, row.date, body.assigned_car_id, body.assigned_driver_id]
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
        return error(`ไม่สามารถอนุมัติได้เนื่องจากติดเงื่อนไข:\n- ${blockers.join('\n- ')}\n(หากจำเป็นต้องอนุมัติเป็นกรณีพิเศษ กรุณากรอกเหตุผลและความจำเป็นในการ Override)`, 409, { blockers, can_override: true });
      }
    }

    const ts = now();
    const carLabel = `${carCheck.license_plate} ${carCheck.brand || ''}`.trim();
    const notesStr = overrideReason
      ? `[Override เหตุผล: ${overrideReason}] ${body.notes || row.notes || ''}`.trim()
      : (body.notes || row.notes || '');

    const finalEstimatedKm = (body.estimated_km !== undefined && body.estimated_km !== null && !isNaN(parseFloat(body.estimated_km)))
      ? parseFloat(body.estimated_km)
      : (row.estimated_km || null);
    const hasFuelCost = body.has_fuel_cost ? 1 : 0;
    const fuelCostAmt = hasFuelCost ? Math.max(0, parseFloat(body.fuel_cost_amount ?? body.estimated_fuel_cost) || 0) : 0;
    const hasDriverAllowance = body.has_driver_allowance ? 1 : 0;
    const driverAllowanceAmt = hasDriverAllowance ? Math.max(0, parseFloat(body.driver_allowance_amount) || 0) : 0;

    // สร้างคิวอัตโนมัติ
    const queueId = generateUUID();
    await dbRun(env.DB,
      `INSERT INTO queue (id, date, return_date, time_start, time_end, car_id, driver_id,
        requester_id, requested_by, mission, destination, passengers,
        status, notes, waypoints, estimated_km, estimated_fuel_cost, distance_justification, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [queueId, row.date, returnDate, timeStart, timeEnd,
       body.assigned_car_id, body.assigned_driver_id,
       row.requester_id, row.requester_name,
       row.purpose || '', row.destination, row.passengers || 1,
       notesStr, row.waypoints || null, finalEstimatedKm, fuelCostAmt || body.estimated_fuel_cost || null, overrideReason || null, user.id, ts, ts]
    );

    let signatureImagePath = null;
    if (body.signature_base64) {
      const rawSig = String(body.signature_base64);
      const uploadedUrl = await uploadToR2(env, rawSig, `signature_${id}.png`, 'SIGNATURES', 'image/png');
      signatureImagePath = uploadedUrl || (rawSig.length <= 350000 ? rawSig : null);
    }

    // อัปเดตคำขอ
    await dbRun(env.DB,
      `UPDATE vehicle_requests SET status = 'approved', approved_by = ?, executive_id = ?, approved_at = ?,
       assigned_car_id = ?, assigned_driver_id = ?, assigned_queue_id = ?, signature_image = ?,
       estimated_km = ?, has_fuel_cost = ?, fuel_cost_amount = ?, has_driver_allowance = ?, driver_allowance_amount = ?,
       updated_by = ?, updated_at = ? WHERE id = ?`,
      [user.id, user.id, ts, body.assigned_car_id, body.assigned_driver_id, queueId, signatureImagePath,
       finalEstimatedKm, hasFuelCost, fuelCostAmt, hasDriverAllowance, driverAllowanceAmt, user.id, ts, id]
    );

    if (isOverride && overrideReason) {
      await writeAuditLog(env.DB, user.id, user.display_name || user.username, 'approve_vehicle_request_override', 'vehicle_request', id,
        { car: carLabel, driver: driverCheck.name, queue_id: queueId, override_reason: overrideReason, violations: blockers });
    } else {
      await writeAuditLog(env.DB, user.id, user.display_name || user.username, 'approve_vehicle_request', 'vehicle_request', id,
        { car: carLabel, driver: driverCheck.name, queue_id: queueId });
    }

    const isPooled = body.force_queue ? ' [มีการจัดคิวร่วม/แชร์รถ]' : '';
    const notifyNotes = body.notes ? `\nหมายเหตุ: ${body.notes}` : '';

    // Get requester email & phone and send confirmation
    const requester = await dbFirst(env.DB, 'SELECT email, phone, display_name, first_name FROM users WHERE id = ?', [row.requester_id]);
    const confirmationUrl = `${url.origin}/vehicle-request.html?id=${id}`;

    // Requester phone (from request or users table)
    const rawReqPhone = row.requester_phone || (requester && requester.phone) || '';
    const cleanReqPhone = String(rawReqPhone).replace(/\D/g, '');
    const formattedReqPhone = cleanReqPhone.length === 10 ? cleanReqPhone.replace(/(\d{3})(\d{3})(\d{4})/, '$1-$2-$3') : (cleanReqPhone.length === 9 ? cleanReqPhone.replace(/(\d{2})(\d{3})(\d{4})/, '$1-$2-$3') : rawReqPhone);
    const reqPhoneStr = formattedReqPhone ? ` (โทร ${formattedReqPhone})` : '';

    let paxNamesList = '';
    try {
      const pnArr = JSON.parse(row.passenger_names || '[]');
      if (Array.isArray(pnArr) && pnArr.length) paxNamesList = pnArr.join(', ');
    } catch {}

    // แจ้งผู้ขอ
    await createNotification(env.DB, row.requester_id, 'vehicle_request', `จัดรถและเสนออนุมัติเรียบร้อย${isPooled}`,
      `คำขอวันที่ ${formatThaiDateFull(row.date)} ไป${row.destination} จัดคิวแล้ว (รอ ผอ.เซ็น) — รถ: ${carLabel} พนักงาน: ${driverCheck.name}${isPooled}${notifyNotes}`);
    // แจ้งพนักงานขับรถ (ส่งรายละเอียดครบทุกช่องรวมเบอร์โทรผู้ขอ)
    const driverUser = await dbFirst(env.DB, 'SELECT id FROM users WHERE driver_id = ?', [body.assigned_driver_id]);
    if (driverUser) {
      const drvMsgParts = [
        `คิววันที่ ${formatThaiDateFull(row.date)}${row.return_date && row.return_date !== row.date ? ' ถึง ' + formatThaiDateFull(row.return_date) : ''} เวลา ${timeStart}-${timeEnd} น.`,
        `รถ: ${carLabel}`,
        `ปลายทาง: ${row.destination || '-'}${row.route ? ' (' + row.route + ')' : ''}`,
        `ภารกิจ: ${row.purpose || '-'}`,
        `ผู้ขอ: ${row.requester_name || '-'}${row.requester_department ? ' (' + row.requester_department + ')' : ''}${reqPhoneStr}`,
        `ผู้โดยสาร: ${row.passengers || 1} คน${paxNamesList ? ' (' + paxNamesList + ')' : ''}`
      ];
      if (row.estimated_km) drvMsgParts.push(`ระยะทางประเมิน: ${row.estimated_km} กม.`);
      if (notesStr) drvMsgParts.push(`หมายเหตุ: ${notesStr}`);
      await createNotification(env.DB, driverUser.id, 'queue', `มีคิวใหม่${isPooled}`, drvMsgParts.join(' | '));
    }
    const _closeQueueUrl = `${url.origin}/qr-usage-record.html?type=return&car_id=${body.assigned_car_id}&queue_id=${queueId}`;

    const _driverTag = (driverCheck.line_id && driverCheck.line_id.startsWith('@')) ? driverCheck.line_id : (driverCheck.line_id ? `@${driverCheck.line_id}` : driverCheck.name);

    // Multi-day vs single day date formatting
    let dateLine = '';
    if (row.return_date && row.return_date !== row.date) {
      dateLine = `📅 วันเดินทาง: ${formatThaiDateFull(row.date, true)} เวลา ${timeStart} น. ถึง ${formatThaiDateFull(row.return_date, true)} เวลา ${timeEnd} น.`;
    } else {
      dateLine = `📅 วันเดินทาง: ${formatThaiDateFull(row.date, true)}  เวลา : ${timeStart} - ${timeEnd} น.`;
    }

    const _carPlateOnly = (carCheck?.license_plate || carLabel).split(' ')[0];

    const lineParts = [
      `🔔 [แจ้งงานขับรถราชการ - PPK DriveHub]`,
      `👤 พนักงานขับรถ: ${driverCheck.name}${driverCheck.phone ? ' (โทร. ' + driverCheck.phone + ')' : ''}`,
      `🚗 ยานพาหนะ: ${carCheck.license_plate} (${carCheck.brand || ''} ${carCheck.model || ''})`,
      `📋 ผู้ขอใช้รถ: ${row.requester_name || '-'}${row.requester_department ? ' (' + row.requester_department + ')' : ''}${reqPhoneStr}`,
      dateLine,
      `📍 จุดหมายปลายทาง: ${row.destination || '-'}${row.route ? ' (' + row.route + ')' : ''}`,
      `🎯 ภารกิจ: ${row.purpose || '-'}`,
      `👥 จำนวนผู้โดยสาร: ${row.passengers || 1} คน${paxNamesList ? ' — ' + paxNamesList : ''}`
    ];
    if (row.estimated_km) lineParts.push(`🛣️ ระยะทางประเมิน: ${row.estimated_km} กม.`);
    if (notesStr) lineParts.push(`📝 หมายเหตุ: ${notesStr}`);
    if (row.dest_lat && row.dest_lng) lineParts.push(`🗺️ นำทาง: https://www.google.com/maps/dir/?api=1&destination=${row.dest_lat},${row.dest_lng}`);
    const lineMessage = lineParts.join('\n');
    
    if (requester && requester.email) {
      try {
        await sendRequestApprovedEmail(env, row, requester, carCheck, driverCheck);
      } catch (emailErr) {
        console.error('Error sending request approved email:', emailErr);
        await sendEmailViaGAS(env, requester.email, 'อนุมัติการขอใช้รถ', lineMessage);
      }
    }

    return success({ id, queue_id: queueId, message: 'อนุมัติคำขอและสร้างคิวเรียบร้อย', lineMessage, confirmation_url: confirmationUrl });
    } catch (e) {
      return error('Server Error: ' + e.message, 500);
    }
  }

  // --- PUT /api/vehicle-requests/:id/reject --- ปฏิเสธ
  if (path.match(/^\/api\/vehicle-requests\/[^/]+\/reject$/) && method === 'PUT') {
    try { requirePermission(user, 'queue', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = path.split('/').slice(-2, -1)[0];
    const row = await dbFirst(env.DB, 'SELECT * FROM vehicle_requests WHERE id = ?', [id]);
    if (!row) return error('ไม่พบคำขอใช้รถ', 404);
    if (!row.status || !row.status.startsWith('pending')) return error(`ไม่สามารถปฏิเสธได้ สถานะปัจจุบัน: ${row.status}`);

    const body = await parseBody(request);
    const ts = now();
    await dbRun(env.DB,
      `UPDATE vehicle_requests SET status = 'rejected', rejection_reason = ?, approved_by = ?, approved_at = ?, updated_by = ?, updated_at = ? WHERE id = ?`,
      [body?.reason || '', user.id, ts, user.id, ts, id]
    );
    await writeAuditLog(env.DB, user.id, user.display_name || user.username, 'reject_vehicle_request', 'vehicle_request', id, { reason: body?.reason });
    await createNotification(env.DB, row.requester_id, 'vehicle_request', 'คำขอใช้รถไม่ได้รับอนุมัติ',
      `คำขอวันที่ ${row.date} ไป${row.destination} ไม่อนุมัติ: ${body?.reason || '-'}`);
    // await sendTelegramMessage(env,
    //   `❌ <b>ไม่อนุมัติคำขอใช้รถ</b>\n📅 ${row.date}\n📍 ${row.destination}\n📝 เหตุผล: ${body?.reason || '-'}\n👨‍💼 โดย: ${user.displayName}`);
    return success({ message: 'ปฏิเสธคำขอเรียบร้อย' });
  }

  return error('Not Found', 404);
  } catch (e) {
    console.error('API Error:', e);
    return error(e.message || 'Internal Server Error', 500);
  }
}
