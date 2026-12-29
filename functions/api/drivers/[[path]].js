// Driver management + fatigue + leaves
import {
  dbAll, dbFirst, dbRun, generateUUID, now, todayThai, success, error,
  parseBody, requirePermission, checkPermission, extractParam, writeAuditLog,
  maskNationalId, writePdpaLog
} from '../../_helpers.js';

export async function onRequest(context) {
  try {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const user = env.user;
  if (!user) return error('Unauthorized', 401);

  // --- GET /api/drivers ---
  if (path === '/api/drivers' && method === 'GET') {
    const hasDriverView = checkPermission(user, 'drivers', 'view');
    const hasQueueCreate = checkPermission(user, 'queue', 'create');
    if (!hasDriverView && !hasQueueCreate) {
      return error('ไม่มีสิทธิ์', 403);
    }
    // Auto-restore drivers whose 'on_leave' period has already ended
    const todayStr = todayThai();
    await dbRun(env.DB,
      `UPDATE drivers SET status = 'active', updated_at = ?
       WHERE status = 'on_leave'
         AND NOT EXISTS (
           SELECT 1 FROM leaves l
           WHERE l.driver_id = drivers.id AND l.status = 'approved'
             AND l.start_date <= ? AND l.end_date >= ?
         )`,
      [now(), todayStr, todayStr]
    );
    const status = url.searchParams.get('status');
    const search = url.searchParams.get('search');
    const where = [];
    const params = [];
    if (status) { where.push('d.status = ?'); params.push(status); }
    if (search) { where.push("(d.name LIKE ? OR d.license_number LIKE ? OR d.phone LIKE ?)"); params.push(`%${search}%`, `%${search}%`, `%${search}%`); }
    const rows = await dbAll(env.DB,
      `SELECT d.*, uc.display_name AS created_by_name, uu.display_name AS updated_by_name,
       (SELECT COUNT(*) FROM queue q WHERE q.driver_id = d.id AND q.status NOT IN ('cancelled', 'rejected') AND q.date = date('now', '+7 hours')) AS today_queues,
       (SELECT COUNT(*) FROM queue q WHERE q.driver_id = d.id AND q.status NOT IN ('cancelled', 'rejected') AND q.date >= date('now', '+7 hours', '-7 days')) AS week_queues
       FROM drivers d
       LEFT JOIN users uc ON d.created_by = uc.id
       LEFT JOIN users uu ON d.updated_by = uu.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY d.created_at DESC`,
      params
    );
    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    const sanitized = rows.map(r => {
      if (isAdmin) return r;
      if (!hasDriverView) {
        // Minimal non-PII projection for queue dispatchers without drivers:view permission
        return {
          id: r.id,
          name: r.name,
          title: r.title,
          first_name: r.first_name,
          last_name: r.last_name,
          phone: r.phone,
          status: r.status,
          assignment_type: r.assignment_type,
          fatigue_flag: r.fatigue_flag,
          discipline_score: r.discipline_score,
          license_expiry: r.license_expiry,
          today_queues: r.today_queues,
          week_queues: r.week_queues
        };
      }
      return { ...r, id_card_number: maskNationalId(r.id_card_number) };
    });
    return success({ drivers: sanitized });
  }

  // --- GET /api/drivers/:id ---
  if (path.match(/^\/api\/drivers\/[^/]+$/) && method === 'GET') {
    try { requirePermission(user, 'drivers', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = extractParam(path, '/api/drivers/');
    const row = await dbFirst(env.DB,
      `SELECT d.*, uc.display_name AS created_by_name, uu.display_name AS updated_by_name,
       (SELECT COUNT(*) FROM queue q WHERE q.driver_id = d.id AND q.status NOT IN ('cancelled', 'rejected') AND q.date = date('now', '+7 hours')) AS today_queues,
       (SELECT COUNT(*) FROM queue q WHERE q.driver_id = d.id AND q.status NOT IN ('cancelled', 'rejected') AND q.date >= date('now', '+7 hours', '-7 days')) AS week_queues
       FROM drivers d
       LEFT JOIN users uc ON d.created_by = uc.id
       LEFT JOIN users uu ON d.updated_by = uu.id
       WHERE d.id = ?`, [id]);
    if (!row) return error('ไม่พบข้อมูลพนักงานขับรถ', 404);
    await writePdpaLog(env.DB, user.id, id, 'view_driver_profile', 'driver_pii', 'fleet_management');
    const isAdmin = user.role === 'admin' || user.role === 'super_admin';
    if (!isAdmin && row.id_card_number) {
      row.id_card_number = maskNationalId(row.id_card_number);
    }
    return success(row);
  }

  // --- POST /api/drivers ---
  if (path === '/api/drivers' && method === 'POST') {
    try { requirePermission(user, 'drivers', 'create'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const body = await parseBody(request);
    // Compose name from title + first_name + last_name if not provided directly
    const driverName = body.name || [(body.title || ''), (body.first_name || ''), (body.last_name || '')].filter(Boolean).join(' ').trim();
    if (!driverName) return error('กรุณาระบุชื่อพนักงานขับรถ');
    const id = generateUUID();
    const ts = now();
    await dbRun(env.DB,
      `INSERT INTO drivers (id, name, title, first_name, last_name, license_number, license_expiry, phone, status,
        profile_image, id_card_image, fatigue_flag, discipline_score, notes,
        line_id, position, start_date, id_card_number, date_of_birth, address,
        emergency_contact, emergency_phone, assignment_type,
        created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, driverName, body.title || '', body.first_name || '', body.last_name || '',
       body.license_number || '', body.license_expiry || null,
       body.phone || '', body.status || 'active',
       body.profile_image || null, body.id_card_image || null,
       body.fatigue_flag || 0, body.discipline_score ?? 100,
       body.notes || '',
       body.line_id || '', body.position || '', body.start_date || null,
       body.id_card_number || '', body.date_of_birth || null, body.address || '',
       body.emergency_contact || '', body.emergency_phone || '',
       body.assignment_type || 'primary',
       user.id, ts, ts]
    );
    return success({ id, message: 'เพิ่มพนักงานขับรถเรียบร้อย' }, 201);
  }

  // --- PUT /api/drivers/:id ---
  if (path.match(/^\/api\/drivers\/[^/]+$/) && method === 'PUT') {
    try { requirePermission(user, 'drivers', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = extractParam(path, '/api/drivers/');
    const body = await parseBody(request);
    const sets = [];
    const params = [];
    // Compose name from title + first_name + last_name if parts provided
    if ((body.first_name || body.last_name) && !body.name) {
      body.name = [(body.title || ''), (body.first_name || ''), (body.last_name || '')].filter(Boolean).join(' ').trim();
    }
    const fields = ['name', 'title', 'first_name', 'last_name',
      'license_number', 'license_expiry', 'phone', 'status',
      'profile_image', 'id_card_image', 'fatigue_flag', 'discipline_score', 'notes',
      'line_id', 'position', 'start_date', 'id_card_number', 'date_of_birth',
      'address', 'emergency_contact', 'emergency_phone', 'assignment_type',
      'deactivated_reason', 'deactivated_at'];
    for (const f of fields) {
      if (body[f] !== undefined) { sets.push(`${f} = ?`); params.push(body[f]); }
    }
    if (!sets.length) return error('ไม่มีข้อมูลที่จะอัปเดต');
    sets.push('updated_by = ?'); params.push(user.id);
    sets.push('updated_at = ?'); params.push(now());
    params.push(id);
    await dbRun(env.DB, `UPDATE drivers SET ${sets.join(', ')} WHERE id = ?`, params);
    return success({ message: 'อัปเดตข้อมูลพนักงานขับรถเรียบร้อย' });
  }

  // --- DELETE /api/drivers/:id ---
  if (path.match(/^\/api\/drivers\/[^/]+$/) && method === 'DELETE') {
    try { requirePermission(user, 'drivers', 'delete'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = extractParam(path, '/api/drivers/');
    await dbRun(env.DB, "UPDATE drivers SET status = 'inactive', deactivated_at = ?, updated_by = ?, updated_at = ? WHERE id = ?", [now(), user.id, now(), id]);
    return success({ message: 'ลบพนักงานขับรถเรียบร้อย' });
  }

  // --- Fatigue Reporting ---
  if (path === '/api/drivers/fatigue/report' && method === 'POST') {
    const body = await parseBody(request);
    let driverId = body?.driver_id;
    if (user.role === 'driver') {
      driverId = user.driver_id || driverId;
    }
    if (!driverId) return error('กรุณาระบุ driver_id');
    if (user.role === 'driver' && user.driver_id && driverId !== user.driver_id) {
      return error('คุณสามารถรายงานความเหนื่อยล้าเฉพาะของตนเองเท่านั้น', 403);
    }
    const id = generateUUID();
    const ts = now();
    await dbRun(env.DB,
      `INSERT INTO self_reported_fatigue (id, driver_id, reason, reported_at)
       VALUES (?, ?, ?, ?)`,
      [id, driverId, body.reason || '', ts]
    );
    // Flag driver
    await dbRun(env.DB, 'UPDATE drivers SET fatigue_flag = 1, updated_at = ? WHERE id = ?', [ts, driverId]);
    return success({ id, message: 'บันทึกรายงานความเหนื่อยล้าเรียบร้อย' }, 201);
  }

  if (path === '/api/drivers/fatigue/list' && method === 'GET') {
    try { requirePermission(user, 'drivers', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const driverId = url.searchParams.get('driver_id');
    const where = [];
    const params = [];
    if (driverId) { where.push('f.driver_id = ?'); params.push(driverId); }
    const rows = await dbAll(env.DB,
      `SELECT f.*, d.name AS driver_name FROM self_reported_fatigue f
       LEFT JOIN drivers d ON f.driver_id = d.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY f.reported_at DESC LIMIT 100`,
      params
    );
    return success(rows);
  }

  if (path.match(/\/api\/drivers\/fatigue\/[^/]+\/acknowledge/) && method === 'PUT') {
    try { requirePermission(user, 'drivers', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = path.split('/')[4];
    const body = await parseBody(request);
    const fatRow = await dbFirst(env.DB, 'SELECT driver_id FROM self_reported_fatigue WHERE id = ?', [id]);
    await dbRun(env.DB,
      `UPDATE self_reported_fatigue SET acknowledged = 1, acknowledged_by = ?,
       admin_notes = ?, acknowledged_at = ? WHERE id = ?`,
      [user.id, body?.admin_notes || '', now(), id]
    );
    if (fatRow?.driver_id) {
      const remaining = await dbFirst(env.DB,
        'SELECT id FROM self_reported_fatigue WHERE driver_id = ? AND acknowledged = 0',
        [fatRow.driver_id]
      );
      if (!remaining) {
        await dbRun(env.DB, 'UPDATE drivers SET fatigue_flag = 0, updated_at = ? WHERE id = ?', [now(), fatRow.driver_id]);
      }
    }
    return success({ message: 'รับทราบรายงานความเหนื่อยล้าเรียบร้อย' });
  }

  // --- Leaves CRUD ---
  // GET /api/drivers/:id/leaves (driver can view own leaves; admin/manager can view all)
  if (path.match(/^\/api\/drivers\/[^/]+\/leaves$/) && method === 'GET') {
    const driverId = path.split('/')[3];
    const isSelfDriver = user.role === 'driver' && user.driver_id === driverId;
    if (!isSelfDriver) {
      try { requirePermission(user, 'drivers', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    }
    const rows = await dbAll(env.DB,
      `SELECT l.*, d.name AS driver_name FROM leaves l
       LEFT JOIN drivers d ON l.driver_id = d.id
       WHERE l.driver_id = ? ORDER BY l.start_date DESC`, [driverId]);
    return success(rows);
  }

  // POST /api/drivers/:id/leaves (driver can submit own leave request)
  if (path.match(/^\/api\/drivers\/[^/]+\/leaves$/) && method === 'POST') {
    const driverId = path.split('/')[3];
    const isSelfDriver = user.role === 'driver' && user.driver_id === driverId;
    if (!isSelfDriver) {
      try { requirePermission(user, 'drivers', 'create'); } catch { return error('ไม่มีสิทธิ์', 403); }
    }
    const body = await parseBody(request);
    if (!body?.start_date || !body?.end_date) return error('กรุณาระบุวันที่เริ่มและสิ้นสุด');
    if (body.end_date < body.start_date) return error('วันที่สิ้นสุดต้องไม่ก่อนวันที่เริ่มต้น', 400);
    const id = generateUUID();
    await dbRun(env.DB,
      `INSERT INTO leaves (id, driver_id, leave_type, start_date, end_date, reason, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)`,
      [id, driverId, body.leave_type || 'personal', body.start_date, body.end_date,
       body.reason || '', now()]
    );
    await writeAuditLog(env.DB, user.id, user.display_name || user.username, 'create_leave', 'drivers', id, { driver_id: driverId });
    try {
      const drv = await dbFirst(env.DB, 'SELECT name FROM drivers WHERE id = ?', [driverId]);
      const lType = body.leave_type === 'sick' ? 'ลาป่วย' : (body.leave_type === 'vacation' ? 'ลาพักผ่อน' : 'ลากิจ');
      const managers = await dbAll(env.DB,
        `SELECT id FROM users WHERE active = 1 AND (role IN ('admin','super_admin','manager') OR permissions LIKE '%"queue"%')`
      );
      for (const m of managers) {
        await dbRun(env.DB,
          `INSERT INTO notifications (id, user_id, type, title, message, read, created_at) VALUES (?, ?, 'leave', ?, ?, 0, ?)`,
          [generateUUID(), m.id, '🏖️ พนักงานขับรถแจ้งลางาน',
           `${drv?.name || user.display_name || 'พนักงานขับรถ'} ขอ${lType} วันที่ ${body.start_date} ถึง ${body.end_date}${body.reason ? ' (' + body.reason + ')' : ''}`,
           now()]
        );
      }
    } catch (_) {}
    return success({ id, message: 'ส่งคำขอลางานเรียบร้อย รอหัวหน้างานพิจารณา' }, 201);
  }

  // PUT /api/drivers/leaves/:id (approve/reject/cancel)
  if (path.match(/^\/api\/drivers\/leaves\/[^/]+$/) && method === 'PUT') {
    try { requirePermission(user, 'drivers', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = path.split('/').pop();
    const body = await parseBody(request);
    const sets = [];
    const params = [];
    if (body.status) { sets.push('status = ?'); params.push(body.status); }
    if (body.status === 'approved') { sets.push('approved_by = ?', 'approved_at = ?'); params.push(user.id, now()); }
    if (!sets.length) return error('ไม่มีข้อมูลที่จะอัปเดต');
    params.push(id);
    await dbRun(env.DB, `UPDATE leaves SET ${sets.join(', ')} WHERE id = ?`, params);

    // Update driver status if leave is approved
    if (body.status === 'approved') {
      const leave = await dbFirst(env.DB, 'SELECT driver_id, start_date, end_date FROM leaves WHERE id = ?', [id]);
      if (leave) {
        const today = now().substr(0,10);
        if (today >= leave.start_date && today <= leave.end_date) {
          await dbRun(env.DB, "UPDATE drivers SET status = 'on_leave', updated_at = ? WHERE id = ?", [now(), leave.driver_id]);
        }
      }
    }

    return success({ message: 'อัปเดตการลาเรียบร้อย' });
  }

  // DELETE /api/drivers/leaves/:id (driver can cancel own pending leave; admin can delete any)
  if (path.match(/^\/api\/drivers\/leaves\/[^/]+$/) && method === 'DELETE') {
    const id = path.split('/').pop();
    const isDriverAdmin = user.role === 'admin' || user.role === 'super_admin' || user.role === 'vehicle' || user.role === 'manager' || checkPermission(user, 'drivers', 'edit') || checkPermission(user, 'drivers', 'delete');
    if (!isDriverAdmin) {
      const lv = await dbFirst(env.DB, 'SELECT driver_id, status FROM leaves WHERE id = ?', [id]);
      if (!lv || user.role !== 'driver' || lv.driver_id !== user.driver_id || lv.status !== 'pending') {
        return error('ไม่มีสิทธิ์ลบหรือยกเลิกการลานี้', 403);
      }
    }
    await dbRun(env.DB, 'DELETE FROM leaves WHERE id = ?', [id]);
    return success({ message: 'ลบข้อมูลการลาเรียบร้อย' });
  }

  return error('Not Found', 404);
  } catch (e) {
    console.error('API Error:', e);
    return error(e.message || 'Internal Server Error', 500);
  }
}