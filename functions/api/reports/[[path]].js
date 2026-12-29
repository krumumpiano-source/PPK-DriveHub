// Reports & dashboard analytics
import {
  dbAll, dbFirst, now, success, error,
  requirePermission
} from '../../_helpers.js';

export async function onRequest(context) {
  try {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const user = env.user;
  if (!user) return error('Unauthorized', 401);

  // ========== Dashboard Summary ==========
  if (path === '/api/reports/dashboard' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }

    const today = now().substr(0, 10);
    const monthStart = today.substr(0, 7);

    const [vehicles, drivers, queueToday, fuelMonth, repairsActive, alerts] = await Promise.all([
      dbFirst(env.DB,
        `SELECT COUNT(*) AS total,
         SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
         SUM(CASE WHEN status IN ('maintenance', 'under_repair') THEN 1 ELSE 0 END) AS in_maintenance,
         SUM(CASE WHEN status = 'inactive' THEN 1 ELSE 0 END) AS inactive
         FROM cars`, []),
      dbFirst(env.DB,
        `SELECT COUNT(*) AS total,
         SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active,
         SUM(CASE WHEN fatigue_flag = 1 THEN 1 ELSE 0 END) AS fatigued
         FROM drivers`, []),
      dbFirst(env.DB,
        `SELECT COUNT(*) AS total,
         SUM(CASE WHEN status = 'scheduled' THEN 1 ELSE 0 END) AS scheduled,
         SUM(CASE WHEN status = 'ongoing' THEN 1 ELSE 0 END) AS ongoing,
         SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed
         FROM queue WHERE date = ?`, [today]),
      dbFirst(env.DB,
        `SELECT COUNT(*) AS count,
         COALESCE(SUM(liters), 0) AS total_liters,
         COALESCE(SUM(amount), 0) AS total_amount
         FROM fuel_log WHERE date LIKE ? AND deleted_at IS NULL`, [monthStart + '%']),
      dbFirst(env.DB,
        `SELECT COUNT(*) AS total,
         SUM(CASE WHEN status IN ('requested', 'approved', 'inspected', 'documented') THEN 1 ELSE 0 END) AS reported,
         SUM(CASE WHEN status = 'repairing' THEN 1 ELSE 0 END) AS in_progress
         FROM repair_log WHERE status NOT IN ('completed','cancelled','rejected')`, []),
      dbFirst(env.DB,
        `SELECT COUNT(*) AS unresolved FROM inspection_alerts WHERE resolved = 0`, [])
    ]);

    return success({
      vehicles, drivers, queue_today: queueToday,
      fuel_month: fuelMonth, repairs_active: repairsActive,
      alerts_unresolved: alerts?.unresolved || 0,
      generated_at: now()
    });
  }

  // ========== Vehicle Report ==========
  if (path === '/api/reports/vehicles' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const vDateFrom = url.searchParams.get('date_from') || '1970-01-01';
    const vDateTo = url.searchParams.get('date_to') || new Date().toISOString().substr(0, 10);
    const vCarId = url.searchParams.get('car_id') || null;
    const vCarWhere = vCarId ? 'AND c.id = ?' : '';
    const vCarParams = vCarId ? [vCarId] : [];
    const rows = await dbAll(env.DB,
      `SELECT c.id, c.license_plate, c.brand, c.model, c.year, c.status,
       c.current_mileage, c.fuel_type,
       (SELECT COUNT(*) FROM queue q WHERE q.car_id = c.id AND q.status = 'completed' AND q.date >= ? AND q.date <= ?) AS trip_count,
       (SELECT COALESCE(SUM(fl.liters),0) FROM fuel_log fl WHERE fl.car_id = c.id AND fl.deleted_at IS NULL AND fl.date >= ? AND fl.date <= ?) AS total_fuel_liters,
       (SELECT COALESCE(SUM(fl.amount),0) FROM fuel_log fl WHERE fl.car_id = c.id AND fl.deleted_at IS NULL AND fl.date >= ? AND fl.date <= ?) AS total_fuel_cost,
       (SELECT COALESCE(AVG(fl.fuel_consumption_rate),NULL) FROM fuel_log fl WHERE fl.car_id = c.id AND fl.deleted_at IS NULL AND fl.date >= ? AND fl.date <= ? AND fl.fuel_consumption_rate > 0) AS avg_consumption,
       (SELECT COUNT(*) FROM repair_log rl WHERE rl.car_id = c.id AND rl.date_reported >= ? AND rl.date_reported <= ?) AS repair_count,
       (SELECT COALESCE(SUM(COALESCE(NULLIF(rl.grand_total,0), rl.cost, 0)),0) FROM repair_log rl WHERE rl.car_id = c.id AND rl.date_reported >= ? AND rl.date_reported <= ?) AS total_repair_cost
       FROM cars c WHERE 1=1 ${vCarWhere} ORDER BY c.license_plate`,
      [vDateFrom, vDateTo, vDateFrom, vDateTo, vDateFrom, vDateTo, vDateFrom, vDateTo, vDateFrom, vDateTo, vDateFrom, vDateTo, ...vCarParams]
    );
    return success(rows);
  }

  // ========== Fuel Report (Enhanced) ==========
  if (path === '/api/reports/fuel' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const carId = url.searchParams.get('car_id');
    const driverId = url.searchParams.get('driver_id');
    const expenseType = url.searchParams.get('expense_type');
    const where = ['fl.deleted_at IS NULL'];
    const params = [];
    if (dateFrom) { where.push('fl.date >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('fl.date <= ?'); params.push(dateTo); }
    if (carId) { where.push('fl.car_id = ?'); params.push(carId); }
    if (driverId) { where.push('fl.driver_id = ?'); params.push(driverId); }
    if (expenseType) { where.push('fl.expense_type = ?'); params.push(expenseType); }
    const whereClause = 'WHERE ' + where.join(' AND ');

    const rows = await dbAll(env.DB,
      `SELECT fl.id, fl.date, fl.time, fl.car_id, c.license_plate, c.brand, c.model, c.vehicle_type, c.color,
       COALESCE(d.first_name||' '||d.last_name, fl.driver_name_manual) AS driver_name, fl.driver_id,
       fl.liters, fl.price_per_liter, fl.amount,
       fl.fuel_type, fl.gas_station_name, fl.gas_station_tax_id,
       fl.mileage_before, fl.mileage_after,
       fl.fuel_consumption_rate, fl.expense_type, fl.document_number,
       fl.purpose, fl.purpose_detail, fl.driver_name_manual, fl.anomaly_flag,
       fl.receipt_number, fl.pump_meter_number, fl.receipt_image,
       fl.signed_supply_chief
       FROM fuel_log fl
       LEFT JOIN cars c ON fl.car_id = c.id
       LEFT JOIN drivers d ON fl.driver_id = d.id
       ${whereClause}
       ORDER BY fl.date ASC, fl.time ASC LIMIT 2000`,
      params
    );

    // Summary (reuse same where params but without fl. prefix for subquery)
    const summaryWhere = where.map(w => w.replace(/fl\./g, ''));
    const summary = await dbFirst(env.DB,
      `SELECT COUNT(*) AS count, COALESCE(SUM(liters),0) AS total_liters,
       COALESCE(SUM(amount),0) AS total_amount,
       COALESCE(AVG(fuel_consumption_rate),0) AS avg_consumption,
       COALESCE(SUM(anomaly_flag),0) AS anomaly_count
       FROM fuel_log
       WHERE ${summaryWhere.join(' AND ')}`,
      params
    );

    // Breakdown by expense_type (by_source)
    const bySource = await dbAll(env.DB,
      `SELECT expense_type, COUNT(*) AS count,
       COALESCE(SUM(liters),0) AS total_liters,
       COALESCE(SUM(amount),0) AS total_amount
       FROM fuel_log fl ${whereClause}
       GROUP BY expense_type`,
      params
    );

    // Stats by vehicle (by_vehicle)
    const byVehicle = await dbAll(env.DB,
      `SELECT fl.car_id, c.license_plate, c.brand, COUNT(*) AS count,
       COALESCE(SUM(fl.liters),0) AS total_liters,
       COALESCE(SUM(fl.amount),0) AS total_amount,
       COALESCE(AVG(fl.fuel_consumption_rate),0) AS avg_consumption,
       COALESCE(SUM(fl.anomaly_flag),0) AS anomaly_count
       FROM fuel_log fl
       LEFT JOIN cars c ON fl.car_id = c.id
       ${whereClause}
       GROUP BY fl.car_id
       ORDER BY total_amount DESC`,
      params
    );

    // Stats by driver (by_driver)
    const byDriver = await dbAll(env.DB,
      `SELECT COALESCE(d.name, fl.driver_name_manual, 'ไม่ระบุ') AS driver_name,
       fl.driver_id, COUNT(*) AS count,
       COALESCE(SUM(fl.liters),0) AS total_liters,
       COALESCE(SUM(fl.amount),0) AS total_amount,
       COALESCE(AVG(fl.fuel_consumption_rate),0) AS avg_consumption,
       COALESCE(SUM(fl.anomaly_flag),0) AS anomaly_count
       FROM fuel_log fl
       LEFT JOIN drivers d ON fl.driver_id = d.id
       ${whereClause}
       GROUP BY COALESCE(fl.driver_id, fl.driver_name_manual)
       ORDER BY total_amount DESC`,
      params
    );

    return success({ records: rows, summary, by_source: bySource, by_vehicle: byVehicle, by_driver: byDriver });
  }

  // ========== Usage Report ==========
  if (path === '/api/reports/usage' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    try { await dbFirst(env.DB, 'SELECT is_unauthorized, unauthorized_reason FROM usage_records LIMIT 1', []); } catch {
      try { await dbRun(env.DB, 'ALTER TABLE usage_records ADD COLUMN is_unauthorized INTEGER DEFAULT 0'); } catch {}
      try { await dbRun(env.DB, 'ALTER TABLE usage_records ADD COLUMN unauthorized_reason TEXT'); } catch {}
    }
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const carId = url.searchParams.get('car_id');
    const onlyUnauth = url.searchParams.get('only_unauthorized') === '1';
    const where = [];
    const params = [];
    if (dateFrom) { where.push('ur.datetime >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('ur.datetime <= ?'); params.push(dateTo + ' 23:59:59'); }
    if (carId) { where.push('ur.car_id = ?'); params.push(carId); }
    if (onlyUnauth) {
      where.push(`(COALESCE(ur.is_unauthorized, 0) = 1 OR (ur.record_type IN ('departure','return') AND (vr.id IS NULL OR vr.status != 'approved')))`);
    }
    const rows = await dbAll(env.DB,
      `SELECT ur.*, c.license_plate, c.brand, COALESCE(d.name, ur.driver_name_manual) AS driver_name,
       vr.request_no AS vr_doc_number, vr.status AS vr_status,
       CASE WHEN ur.record_type IN ('departure','return')
             AND (COALESCE(ur.is_unauthorized, 0) = 1 OR vr.id IS NULL OR vr.status != 'approved')
            THEN 1 ELSE 0 END AS is_unauthorized_computed
       FROM usage_records ur
       LEFT JOIN cars c ON ur.car_id = c.id
       LEFT JOIN drivers d ON ur.driver_id = d.id
       LEFT JOIN queue q ON ur.queue_id = q.id
       LEFT JOIN vehicle_requests vr ON vr.assigned_queue_id = q.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY ur.datetime DESC LIMIT 1000`,
      params
    );

    const summary = await dbFirst(env.DB,
      `SELECT COUNT(*) AS total_records,
       SUM(CASE WHEN ur.record_type = 'departure' THEN 1 ELSE 0 END) AS departures,
       SUM(CASE WHEN ur.record_type = 'return' THEN 1 ELSE 0 END) AS returns,
       SUM(CASE WHEN ur.record_type IN ('departure','return')
                 AND (COALESCE(ur.is_unauthorized, 0) = 1 OR vr.id IS NULL OR vr.status != 'approved')
                THEN 1 ELSE 0 END) AS unauthorized_count
       FROM usage_records ur
       LEFT JOIN queue q ON ur.queue_id = q.id
       LEFT JOIN vehicle_requests vr ON vr.assigned_queue_id = q.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
      params
    );

    return success({ records: rows, summary });
  }

  // ========== Driver Report ==========
  if (path === '/api/reports/drivers' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const rows = await dbAll(env.DB,
      `SELECT d.id, d.name, d.license_number, d.license_expiry, d.phone,
       d.status, d.fatigue_flag, d.discipline_score,
       (SELECT COUNT(*) FROM queue q WHERE q.driver_id = d.id AND q.status = 'completed') AS trip_count,
       (SELECT COUNT(*) FROM self_reported_fatigue f WHERE f.driver_id = d.id) AS fatigue_reports
       FROM drivers d ORDER BY d.name`, []
    );
    return success(rows);
  }

  // ========== Repair Report ==========
  if (path === '/api/reports/repairs' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const repCarId = url.searchParams.get('car_id');
    const where = [];
    const params = [];
    if (dateFrom) { where.push('rl.date_reported >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('rl.date_reported <= ?'); params.push(dateTo); }
    if (repCarId) { where.push('rl.car_id = ?'); params.push(repCarId); }
    const rows = await dbAll(env.DB,
      `SELECT rl.*, c.license_plate, c.brand
       FROM repair_log rl
       LEFT JOIN cars c ON rl.car_id = c.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY rl.date_reported DESC LIMIT 500`,
      params
    );

    const summary = await dbFirst(env.DB,
      `SELECT COUNT(*) AS total, COALESCE(SUM(COALESCE(NULLIF(grand_total,0), cost, 0)),0) AS total_cost,
       SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
       SUM(CASE WHEN status NOT IN ('completed','cancelled') THEN 1 ELSE 0 END) AS active
       FROM repair_log rl
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
      params
    );

    // Per-vehicle summary
    const byVehicle = await dbAll(env.DB,
      `SELECT rl.car_id, c.license_plate, c.brand, c.model,
       COUNT(*) AS repair_count,
       COALESCE(SUM(COALESCE(NULLIF(rl.grand_total,0), rl.cost, 0)),0) AS total_cost,
       SUM(CASE WHEN rl.status='completed' THEN 1 ELSE 0 END) AS completed,
       SUM(CASE WHEN rl.status NOT IN ('completed','cancelled') THEN 1 ELSE 0 END) AS active
       FROM repair_log rl
       LEFT JOIN cars c ON rl.car_id = c.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       GROUP BY rl.car_id
       ORDER BY total_cost DESC`,
      params
    );

    return success({ records: rows, summary, by_vehicle: byVehicle });
  }

  // ========== Maintenance Report ==========
  if (path === '/api/reports/maintenance' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const rows = await dbAll(env.DB,
      `SELECT c.id AS car_id, c.license_plate, c.brand, c.current_mileage,
       vm.item_key, ms.item_name, vm.last_km, vm.last_date, vm.next_km, vm.next_date,
       COALESCE(mvp.interval_km, mpe.interval_km, mpw.interval_km, ms.interval_km) AS interval_km,
       COALESCE(mvp.interval_months, mpe.interval_months, mpw.interval_months, ms.interval_months) AS interval_months,
       CASE
         WHEN mvp.car_id IS NOT NULL THEN 'vehicle'
         WHEN mpe.id IS NOT NULL THEN c.brand || ' ' || c.model
         WHEN mpw.id IS NOT NULL THEN c.brand
         ELSE 'default'
       END AS profile_source,
       CASE
         WHEN vm.next_km IS NOT NULL AND c.current_mileage >= vm.next_km THEN 'overdue'
         WHEN vm.next_date IS NOT NULL AND vm.next_date <= date('now') THEN 'overdue'
         WHEN vm.next_km IS NOT NULL AND COALESCE(mvp.interval_km, mpe.interval_km, mpw.interval_km, ms.interval_km) IS NOT NULL
              AND c.current_mileage >= (vm.next_km - COALESCE(mvp.interval_km, mpe.interval_km, mpw.interval_km, ms.interval_km) * 0.1) THEN 'upcoming'
         WHEN vm.next_date IS NOT NULL AND vm.next_date <= date('now', '+30 days') THEN 'upcoming'
         ELSE 'ok'
       END AS maintenance_status
       FROM vehicle_maintenance vm
       LEFT JOIN cars c ON vm.car_id = c.id
       LEFT JOIN maintenance_settings ms ON vm.item_key = ms.item_key
       LEFT JOIN maintenance_vehicle_profiles mvp ON mvp.car_id = vm.car_id AND mvp.item_key = vm.item_key
       LEFT JOIN maintenance_profiles mpe ON mpe.brand = c.brand AND mpe.model = c.model AND mpe.item_key = vm.item_key
       LEFT JOIN maintenance_profiles mpw ON mpw.brand = c.brand AND mpw.model = '*' AND mpw.item_key = vm.item_key
       WHERE c.status != 'inactive'
       ORDER BY c.license_plate, vm.item_key`, []
    );
    return success(rows);
  }

  // ========== Tax & Insurance Expiry Report ==========
  if (path === '/api/reports/expiry' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const days = parseInt(url.searchParams.get('days') || '90');
    const futureDate = new Date(Date.now() + days * 86400000).toISOString().substr(0, 10);

    const [tax, insurance] = await Promise.all([
      dbAll(env.DB,
        `SELECT tr.*, c.license_plate, c.brand FROM tax_records tr
         LEFT JOIN cars c ON tr.car_id = c.id
         WHERE tr.expiry_date <= ? AND tr.expiry_date >= date('now')
         ORDER BY tr.expiry_date ASC`, [futureDate]),
      dbAll(env.DB,
        `SELECT ir.*, c.license_plate, c.brand FROM insurance_records ir
         LEFT JOIN cars c ON ir.car_id = c.id
         WHERE ir.expiry_date <= ? AND ir.expiry_date >= date('now')
         ORDER BY ir.expiry_date ASC`, [futureDate])
    ]);

    return success({ tax_expiring: tax, insurance_expiring: insurance });
  }

  // ========== Driver Achievement Scores ==========
  // Formula: score = Σ(completed) / Σ(expected) × 100 — per month, weighted by workload
  if (path === '/api/reports/driver-scores' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }

    const month = url.searchParams.get('month') || new Date().toISOString().substr(0, 7);
    const monthStart = month + '-01';
    const monthEnd = month + '-31 23:59:59';

    const drivers = await dbAll(env.DB,
      "SELECT id, name, status FROM drivers ORDER BY name", []);

    const scores = [];
    for (const driver of drivers) {
      // Dimension 1: Usage records (departure + return)
      const usageTotal = await dbFirst(env.DB,
        `SELECT COUNT(*) AS cnt FROM usage_records
         WHERE driver_id = ? AND record_type IN ('departure','return')
         AND datetime >= ? AND datetime <= ?`,
        [driver.id, monthStart, monthEnd]);
      const usageGood = await dbFirst(env.DB,
        `SELECT COUNT(*) AS cnt FROM usage_records
         WHERE driver_id = ? AND record_type IN ('departure','return')
         AND datetime >= ? AND datetime <= ?
         AND data_quality = 'normal'`,
        [driver.id, monthStart, monthEnd]);

      // Dimension 2: Daily checks (expected = distinct driving days)
      const drivingDays = await dbFirst(env.DB,
        `SELECT COUNT(DISTINCT DATE(datetime)) AS cnt FROM usage_records
         WHERE driver_id = ? AND record_type = 'departure'
         AND datetime >= ? AND datetime <= ? AND data_quality = 'normal'`,
        [driver.id, monthStart, monthEnd]);
      const checksCompleted = await dbFirst(env.DB,
        `SELECT COUNT(*) AS cnt FROM check_log
         WHERE inspector LIKE ? AND created_at >= ? AND created_at <= ?`,
        ['%' + driver.name.split(' ')[0] + '%', monthStart, monthEnd]);

      // Dimension 3: Fuel records completeness
      const fuelTotal = await dbFirst(env.DB,
        `SELECT COUNT(*) AS cnt FROM fuel_log
         WHERE driver_id = ? AND date >= ? AND date <= ?`,
        [driver.id, monthStart, month + '-31']);
      const fuelGood = await dbFirst(env.DB,
        `SELECT COUNT(*) AS cnt FROM fuel_log
         WHERE driver_id = ? AND date >= ? AND date <= ?
         AND mileage_before IS NOT NULL`,
        [driver.id, monthStart, month + '-31']);

      // Dimension 4: Repair reports (expected = checks with issues)
      const issueChecks = await dbFirst(env.DB,
        `SELECT COUNT(*) AS cnt FROM check_log
         WHERE inspector LIKE ? AND created_at >= ? AND created_at <= ?
         AND overall_status IN ('warning','critical')`,
        ['%' + driver.name.split(' ')[0] + '%', monthStart, monthEnd]);
      const repairsFiled = await dbFirst(env.DB,
        `SELECT COUNT(*) AS cnt FROM repair_log
         WHERE reporter_name LIKE ? AND date_reported >= ? AND date_reported <= ?`,
        ['%' + driver.name.split(' ')[0] + '%', monthStart, month + '-31']);

      // Calculate score
      let totalExpected = 0;
      let totalCompleted = 0;
      const dimensions = [];

      if ((usageTotal?.cnt || 0) > 0) {
        totalExpected += usageTotal.cnt;
        totalCompleted += usageGood?.cnt || 0;
        dimensions.push({ name: 'usage', expected: usageTotal.cnt, completed: usageGood?.cnt || 0 });
      }
      if ((drivingDays?.cnt || 0) > 0) {
        totalExpected += drivingDays.cnt;
        totalCompleted += Math.min(checksCompleted?.cnt || 0, drivingDays.cnt);
        dimensions.push({ name: 'daily_check', expected: drivingDays.cnt, completed: Math.min(checksCompleted?.cnt || 0, drivingDays.cnt) });
      }
      if ((fuelTotal?.cnt || 0) > 0) {
        totalExpected += fuelTotal.cnt;
        totalCompleted += fuelGood?.cnt || 0;
        dimensions.push({ name: 'fuel', expected: fuelTotal.cnt, completed: fuelGood?.cnt || 0 });
      }
      if ((issueChecks?.cnt || 0) > 0) {
        totalExpected += issueChecks.cnt;
        totalCompleted += Math.min(repairsFiled?.cnt || 0, issueChecks.cnt);
        dimensions.push({ name: 'repair', expected: issueChecks.cnt, completed: Math.min(repairsFiled?.cnt || 0, issueChecks.cnt) });
      }

      const score = totalExpected > 0 ? Math.round((totalCompleted / totalExpected) * 100) : 100;

      scores.push({
        driver_id: driver.id,
        driver_name: driver.name,
        driver_status: driver.status,
        score,
        total_expected: totalExpected,
        total_completed: totalCompleted,
        dimensions,
        month
      });
    }

    return success(scores);
  }

  // ========== Driver Performance — 9-Dimension Score ==========
  if (path === '/api/reports/driver-performance' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const dpDateFrom = url.searchParams.get('date_from') || new Date(Date.now() - 90 * 86400000).toISOString().substr(0, 10);
    const dpDateTo = url.searchParams.get('date_to') || now().substr(0, 10);
    const dpDateToFull = dpDateTo + ' 23:59:59';
    const dpDrivers = await dbAll(env.DB, "SELECT id, name, status FROM drivers ORDER BY name", []);
    if (!dpDrivers.length) return success([]);

    // Bulk queries (all drivers at once) run in parallel — replaces N×13 sequential queries
    const [svRows, uAllRows, uGoodRows, ddRows, cdRows, qsRows, rcRows, tkRows, faRows, fgRows, feRows, alRows, rfRows, rtRows] = await Promise.all([
      dbAll(env.DB, `SELECT driver_id, AVG((politeness_score+safety_score+punctuality_score+cleanliness_score+appearance_score+overall_score)/6.0) AS avg_score, COUNT(*) AS cnt FROM survey_responses WHERE created_at>=? AND created_at<=? GROUP BY driver_id`, [dpDateFrom, dpDateToFull]),
      dbAll(env.DB, `SELECT driver_id, COUNT(*) AS total FROM usage_records WHERE datetime>=? AND datetime<=? GROUP BY driver_id`, [dpDateFrom, dpDateToFull]),
      dbAll(env.DB, `SELECT driver_id, COUNT(*) AS cnt FROM usage_records WHERE datetime>=? AND datetime<=? AND data_quality='normal' GROUP BY driver_id`, [dpDateFrom, dpDateToFull]),
      dbAll(env.DB, `SELECT driver_id, COUNT(DISTINCT date) AS cnt FROM queue WHERE date>=? AND date<=? AND status IN ('completed','ongoing') GROUP BY driver_id`, [dpDateFrom, dpDateTo]),
      dbAll(env.DB, `SELECT q2.driver_id, COUNT(DISTINCT DATE(cl.created_at)) AS cnt FROM check_log cl JOIN (SELECT DISTINCT driver_id, car_id FROM queue WHERE date>=? AND date<=? AND status IN ('completed','ongoing')) q2 ON cl.car_id=q2.car_id WHERE cl.created_at>=? AND cl.created_at<=? GROUP BY q2.driver_id`, [dpDateFrom, dpDateTo, dpDateFrom, dpDateToFull]),
      dbAll(env.DB, `SELECT q.driver_id, COUNT(ur.datetime) AS total_dep, SUM(CASE WHEN CAST((julianday(ur.datetime)-julianday(q.date||'T'||q.time_start))*1440 AS INTEGER)<=15 THEN 1 ELSE 0 END) AS on_time FROM queue q JOIN usage_records ur ON ur.queue_id=q.id AND ur.record_type='departure' WHERE q.date>=? AND q.date<=? AND q.status IN ('completed','ongoing') AND q.time_start IS NOT NULL GROUP BY q.driver_id`, [dpDateFrom, dpDateTo]),
      dbAll(env.DB, `SELECT q2.driver_id, COALESCE(SUM(CASE WHEN rl.service_type IN ('accident') THEN COALESCE(NULLIF(rl.grand_total,0), rl.cost, 0) ELSE 0 END),0) AS tc, COUNT(rl.id) AS cnt FROM repair_log rl JOIN (SELECT DISTINCT driver_id, car_id FROM queue WHERE date>=? AND date<=?) q2 ON rl.car_id=q2.car_id WHERE rl.date_reported>=? AND rl.date_reported<=? GROUP BY q2.driver_id`, [dpDateFrom, dpDateTo, dpDateFrom, dpDateTo]),
      dbAll(env.DB, `SELECT r.driver_id, COALESCE(SUM(r.mileage-d.mileage),0) AS km FROM usage_records r JOIN usage_records d ON d.queue_id=r.queue_id AND d.record_type='departure' WHERE r.record_type='return' AND r.datetime>=? AND r.datetime<=? AND d.mileage IS NOT NULL AND r.mileage>d.mileage GROUP BY r.driver_id`, [dpDateFrom, dpDateToFull]),
      dbAll(env.DB, `SELECT driver_id, COUNT(*) AS total FROM fuel_log WHERE date>=? AND date<=? AND deleted_at IS NULL GROUP BY driver_id`, [dpDateFrom, dpDateTo]),
      dbAll(env.DB, `SELECT driver_id, COUNT(*) AS cnt FROM fuel_log WHERE date>=? AND date<=? AND deleted_at IS NULL AND mileage_before IS NOT NULL AND mileage_after IS NOT NULL GROUP BY driver_id`, [dpDateFrom, dpDateTo]),
      dbAll(env.DB, `SELECT driver_id, AVG(fuel_consumption_rate) AS avg_rate FROM fuel_log WHERE date>=? AND date<=? AND fuel_consumption_rate>0 AND deleted_at IS NULL GROUP BY driver_id`, [dpDateFrom, dpDateTo]),
      dbAll(env.DB, `SELECT q2.driver_id, COUNT(ia.id) AS cnt FROM inspection_alerts ia JOIN (SELECT DISTINCT driver_id, car_id FROM queue WHERE date>=? AND date<=? AND status IN ('completed','ongoing')) q2 ON ia.car_id=q2.car_id WHERE ia.created_at>=? AND ia.created_at<=? GROUP BY q2.driver_id`, [dpDateFrom, dpDateTo, dpDateFrom, dpDateToFull]),
      dbAll(env.DB, `SELECT reporter_name, COUNT(*) AS cnt FROM repair_log WHERE date_reported>=? AND date_reported<=? AND reporter_name IS NOT NULL GROUP BY reporter_name`, [dpDateFrom, dpDateTo]),
      dbAll(env.DB, `SELECT q2.driver_id, AVG(JULIANDAY(COALESCE(rl.date_completed,rl.date_reported))-JULIANDAY(rl.date_reported)) AS avg_days FROM repair_log rl JOIN (SELECT DISTINCT driver_id, car_id FROM queue WHERE date>=? AND date<=? AND status IN ('completed','ongoing')) q2 ON rl.car_id=q2.car_id WHERE rl.date_reported>=? GROUP BY q2.driver_id`, [dpDateFrom, dpDateTo, dpDateFrom]),
    ]);

    const svMap={}, uAllMap={}, uGoodMap={}, ddMap={}, cdMap={}, qsMap={}, rcMap={}, tkMap={}, faMap={}, fgMap={}, feMap={}, alMap={}, rtMap={};
    for(const r of svRows) svMap[r.driver_id]=r;
    for(const r of uAllRows) uAllMap[r.driver_id]=r;
    for(const r of uGoodRows) uGoodMap[r.driver_id]=r;
    for(const r of ddRows) ddMap[r.driver_id]=r;
    for(const r of cdRows) cdMap[r.driver_id]=r;
    for(const r of qsRows) qsMap[r.driver_id]=r;
    for(const r of rcRows) rcMap[r.driver_id]=r;
    for(const r of tkRows) tkMap[r.driver_id]=r;
    for(const r of faRows) faMap[r.driver_id]=r;
    for(const r of fgRows) fgMap[r.driver_id]=r;
    for(const r of feRows) feMap[r.driver_id]=r;
    for(const r of alRows) alMap[r.driver_id]=r;
    for(const r of rtRows) rtMap[r.driver_id]=r;

    const dpResults = [];
    for (const drv of dpDrivers) {
      const did = drv.id;
      const firstName = (drv.name||'').split(' ')[0];
      const rfCnt = rfRows.filter(r=>r.reporter_name&&r.reporter_name.includes(firstName)).reduce((s,r)=>s+(r.cnt||0),0);
      const sv=svMap[did], uAll=uAllMap[did], uGood=uGoodMap[did], dd=ddMap[did], cd=cdMap[did];
      const qs=qsMap[did], rc=rcMap[did], tk=tkMap[did], fa=faMap[did], fg=fgMap[did];
      const fe=feMap[did], al=alMap[did], rt=rtMap[did];
      const dims=[];
      dims.push({name:'survey',score:Math.min(sv?.avg_score||0,5),count:sv?.cnt||0,hasData:(sv?.cnt||0)>0});
      dims.push({name:'usage_quality',score:uAll?.total>0?((uGood?.cnt||0)/uAll.total)*5:0,count:uAll?.total||0,hasData:(uAll?.total||0)>0});
      dims.push({name:'daily_check',score:dd?.cnt>0?Math.min(((cd?.cnt||0)/dd.cnt)*5,5):0,count:dd?.cnt||0,hasData:(dd?.cnt||0)>0});
      const totalDep=qs?.total_dep||0, onTime=qs?.on_time||0;
      dims.push({name:'punctuality',score:totalDep>0?(onTime/totalDep)*5:0,count:totalDep,hasData:totalDep>0});
      const cpk=(tk?.km||0)>0?(rc?.tc||0)/tk.km:0;
      const vcHas=(tk?.km||0)>0||(rc?.cnt||0)>0;
      dims.push({name:'vehicle_care',score:vcHas?Math.min(cpk===0?5:Math.max(5-cpk,0),5):0,hasData:vcHas});
      dims.push({name:'fuel_records',score:fa?.total>0?((fg?.cnt||0)/fa.total)*5:0,count:fa?.total||0,hasData:(fa?.total||0)>0});
      const er=fe?.avg_rate||0;
      dims.push({name:'fuel_efficiency',score:er>0?Math.min((er/8)*5,5):0,hasData:er>0});
      const rrHas=(al?.cnt||0)>0||rfCnt>0;
      dims.push({name:'repair_reporting',score:al?.cnt>0?Math.min((rfCnt/al.cnt)*5,5):(rfCnt>0?5:0),hasData:rrHas});
      const atd=rt?.avg_days||0;
      dims.push({name:'repair_turnaround',score:rc?.cnt>0?(atd<=1?5:atd<=3?4:atd<=7?3:atd<=14?2:1):0,hasData:(rc?.cnt||0)>0});
      const dimsWithData=dims.filter(d=>d.hasData);
      const avg=dimsWithData.length>0?dimsWithData.reduce((s,d)=>s+d.score,0)/dimsWithData.length:null;
      dpResults.push({driver_id:drv.id,driver_name:drv.name,driver_status:drv.status,avg_score:avg===null?null:Math.round(avg*100)/100,dimensions_with_data:dimsWithData.length,dimensions:dims,date_from:dpDateFrom,date_to:dpDateTo});
    }
    return success(dpResults);
  }

  // ========== Driver Performance — Single Driver ==========
  if (path.match(/^\/api\/reports\/driver-performance\/[^/]+$/) && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const dpId = path.split('/').pop();
    const dpDF = url.searchParams.get('date_from') || new Date(Date.now()-90*86400000).toISOString().substr(0,10);
    const dpDT = url.searchParams.get('date_to') || now().substr(0,10);
    const dpDrv = await dbFirst(env.DB, "SELECT id, name, status FROM drivers WHERE id=?", [dpId]);
    if (!dpDrv) return error('ไม่พบพนักงาน', 404);
    const did=dpDrv.id;
    const sv=await dbFirst(env.DB,`SELECT AVG((politeness_score+safety_score+punctuality_score+cleanliness_score+appearance_score+overall_score)/6.0) AS avg_score,COUNT(*) AS cnt FROM survey_responses WHERE driver_id=? AND created_at>=? AND created_at<=?`,[did,dpDF,dpDT+' 23:59:59']);
    const uAll=await dbFirst(env.DB,`SELECT COUNT(*) AS total FROM usage_records WHERE driver_id=? AND datetime>=? AND datetime<=?`,[did,dpDF,dpDT+' 23:59:59']);
    const uGood=await dbFirst(env.DB,`SELECT COUNT(*) AS cnt FROM usage_records WHERE driver_id=? AND datetime>=? AND datetime<=? AND data_quality='normal'`,[did,dpDF,dpDT+' 23:59:59']);
    const dd=await dbFirst(env.DB,`SELECT COUNT(DISTINCT date) AS cnt FROM queue WHERE driver_id=? AND date>=? AND date<=? AND status IN ('completed','ongoing')`,[did,dpDF,dpDT]);
    const cd=await dbFirst(env.DB,`SELECT COUNT(DISTINCT DATE(created_at)) AS cnt FROM check_log WHERE car_id IN (SELECT car_id FROM queue WHERE driver_id=? AND date>=? AND date<=?) AND created_at>=? AND created_at<=?`,[did,dpDF,dpDT,dpDF,dpDT+' 23:59:59']);
    const qs=await dbAll(env.DB,`SELECT q.date,q.time_start,ur.datetime AS dep FROM queue q LEFT JOIN usage_records ur ON ur.queue_id=q.id AND ur.record_type='departure' WHERE q.driver_id=? AND q.date>=? AND q.date<=? AND q.status IN ('completed','ongoing')`,[did,dpDF,dpDT]);
    let ot=0;for(const s of qs){if(!s.dep||!s.time_start)continue;if((new Date(s.dep)-new Date(s.date+'T'+s.time_start))/60000<=15)ot++;}
    const rc=await dbFirst(env.DB,`SELECT COALESCE(SUM(CASE WHEN rl.service_type IN ('accident') THEN COALESCE(NULLIF(rl.grand_total,0), rl.cost, 0) ELSE 0 END),0) AS tc,COUNT(*) AS cnt FROM repair_log rl JOIN (SELECT DISTINCT car_id FROM queue WHERE driver_id=? AND date>=? AND date<=?) q ON rl.car_id=q.car_id WHERE rl.date_reported>=? AND rl.date_reported<=?`,[did,dpDF,dpDT,dpDF,dpDT]);
    const tk=await dbFirst(env.DB,`SELECT COALESCE(SUM(r.mileage - d.mileage),0) AS km FROM usage_records r LEFT JOIN usage_records d ON d.queue_id=r.queue_id AND d.record_type='departure' WHERE r.driver_id=? AND r.record_type='return' AND r.datetime>=? AND r.datetime<=? AND d.mileage IS NOT NULL AND r.mileage>d.mileage`,[did,dpDF,dpDT+' 23:59:59']);
    const fa=await dbFirst(env.DB,`SELECT COUNT(*) AS total FROM fuel_log WHERE driver_id=? AND date>=? AND date<=? AND deleted_at IS NULL`,[did,dpDF,dpDT]);
    const fg=await dbFirst(env.DB,`SELECT COUNT(*) AS cnt FROM fuel_log WHERE driver_id=? AND date>=? AND date<=? AND deleted_at IS NULL AND mileage_before IS NOT NULL AND mileage_after IS NOT NULL`,[did,dpDF,dpDT]);
    const fe=await dbFirst(env.DB,`SELECT AVG(fuel_consumption_rate) AS avg_rate FROM fuel_log WHERE driver_id=? AND date>=? AND date<=? AND fuel_consumption_rate>0 AND deleted_at IS NULL`,[did,dpDF,dpDT]);
    const al=await dbFirst(env.DB,`SELECT COUNT(*) AS cnt FROM inspection_alerts WHERE car_id IN (SELECT car_id FROM queue WHERE driver_id=? AND date>=? AND date<=?) AND created_at>=? AND created_at<=?`,[did,dpDF,dpDT,dpDF,dpDT+' 23:59:59']);
    const rf=await dbFirst(env.DB,`SELECT COUNT(*) AS cnt FROM repair_log WHERE reporter_name LIKE ? AND date_reported>=? AND date_reported<=?`,['%'+(dpDrv.name||'').split(' ')[0]+'%',dpDF,dpDT]);
    const rtd=await dbFirst(env.DB,`SELECT AVG(JULIANDAY(COALESCE(date_completed,date_reported))-JULIANDAY(date_reported)) AS avg_days FROM repair_log WHERE car_id IN (SELECT car_id FROM queue WHERE driver_id=? AND date>=? AND date<=?) AND date_reported>=?`,[did,dpDF,dpDT,dpDF]);
    const dims=[];
    dims.push({name:'survey',score:Math.min(sv?.avg_score||0,5),count:sv?.cnt||0,hasData:(sv?.cnt||0)>0});
    dims.push({name:'usage_quality',score:uAll?.total>0?((uGood?.cnt||0)/uAll.total)*5:0,hasData:(uAll?.total||0)>0});
    dims.push({name:'daily_check',score:dd?.cnt>0?Math.min(((cd?.cnt||0)/dd.cnt)*5,5):0,hasData:(dd?.cnt||0)>0});
    dims.push({name:'punctuality',score:qs.length>0?(ot/qs.length)*5:0,hasData:qs.length>0});
    const cpk2=(tk?.km||0)>0?(rc?.tc||0)/tk.km:0;
    const vcHas2=(tk?.km||0)>0||(rc?.cnt||0)>0;
    dims.push({name:'vehicle_care',score:vcHas2?Math.min(cpk2===0?5:Math.max(5-cpk2,0),5):0,hasData:vcHas2});
    dims.push({name:'fuel_records',score:fa?.total>0?((fg?.cnt||0)/fa.total)*5:0,hasData:(fa?.total||0)>0});
    dims.push({name:'fuel_efficiency',score:(fe?.avg_rate||0)>0?Math.min((fe.avg_rate/8)*5,5):0,hasData:(fe?.avg_rate||0)>0});
    const rrHas2=(al?.cnt||0)>0||(rf?.cnt||0)>0;
    dims.push({name:'repair_reporting',score:al?.cnt>0?Math.min(((rf?.cnt||0)/al.cnt)*5,5):(rf?.cnt>0?5:0),hasData:rrHas2});
    const atd2=rtd?.avg_days||0;
    dims.push({name:'repair_turnaround',score:rc?.cnt>0?(atd2<=1?5:atd2<=3?4:atd2<=7?3:atd2<=14?2:1):0,hasData:(rc?.cnt||0)>0});
    const dimsWithData2=dims.filter(d=>d.hasData);
    const avg2=dimsWithData2.length>0?dimsWithData2.reduce((s,d)=>s+d.score,0)/dimsWithData2.length:null;
    return success({driver_id:dpDrv.id,driver_name:dpDrv.name,driver_status:dpDrv.status,avg_score:avg2===null?null:Math.round(avg2*100)/100,dimensions_with_data:dimsWithData2.length,dimensions:dims,date_from:dpDF,date_to:dpDT});
  }

  // ========== Vehicle Timeline ==========
  if (path.match(/^\/api\/reports\/vehicle-timeline\/[^/]+$/) && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const vtCarId = path.split('/').pop();
    const vtFrom = url.searchParams.get('date_from') || '2020-01-01';
    const vtTo = url.searchParams.get('date_to') || now().substr(0, 10);
    const vtType = url.searchParams.get('type');
    const events = [];
    if (!vtType || vtType === 'queue') { const r = await dbAll(env.DB, `SELECT q.id,q.date,q.time_start,q.time_end,q.destination,q.mission,q.status,d.name AS driver_name FROM queue q LEFT JOIN drivers d ON q.driver_id=d.id WHERE q.car_id=? AND q.date>=? AND q.date<=? ORDER BY q.date DESC`, [vtCarId,vtFrom,vtTo]); r.forEach(x=>events.push({type:'queue',date:x.date,data:x})); }
    if (!vtType || vtType === 'usage') { const r = await dbAll(env.DB, `SELECT id,datetime,record_type,mileage,data_quality FROM usage_records WHERE car_id=? AND datetime>=? AND datetime<=? ORDER BY datetime DESC`, [vtCarId,vtFrom,vtTo+' 23:59:59']); r.forEach(x=>events.push({type:'usage',date:x.datetime?.substr(0,10),data:x})); }
    if (!vtType || vtType === 'fuel') { const r = await dbAll(env.DB, `SELECT id,date,liters,amount,fuel_type,gas_station_name FROM fuel_log WHERE car_id=? AND date>=? AND date<=? AND deleted_at IS NULL ORDER BY date DESC`, [vtCarId,vtFrom,vtTo]); r.forEach(x=>events.push({type:'fuel',date:x.date,data:x})); }
    if (!vtType || vtType === 'repair') { const r = await dbAll(env.DB, `SELECT id,date_reported,issue_description,COALESCE(NULLIF(grand_total,0), cost, 0) AS cost,status FROM repair_log WHERE car_id=? AND date_reported>=? AND date_reported<=? ORDER BY date_reported DESC`, [vtCarId,vtFrom,vtTo]); r.forEach(x=>events.push({type:'repair',date:x.date_reported,data:x})); }
    if (!vtType || vtType === 'check') { const r = await dbAll(env.DB, `SELECT id,created_at,overall_status,inspector FROM check_log WHERE car_id=? AND created_at>=? AND created_at<=? ORDER BY created_at DESC`, [vtCarId,vtFrom,vtTo+' 23:59:59']); r.forEach(x=>events.push({type:'check',date:x.created_at?.substr(0,10),data:x})); }
    if (!vtType || vtType === 'tax') { const r = await dbAll(env.DB, `SELECT id,paid_date,expiry_date,amount,tax_type FROM tax_records WHERE car_id=? ORDER BY paid_date DESC`, [vtCarId]); r.forEach(x=>events.push({type:'tax',date:x.paid_date,data:x})); }
    if (!vtType || vtType === 'insurance') { const r = await dbAll(env.DB, `SELECT id,paid_date,expiry_date,amount,insurance_type,insurance_company FROM insurance_records WHERE car_id=? ORDER BY paid_date DESC`, [vtCarId]); r.forEach(x=>events.push({type:'insurance',date:x.paid_date,data:x})); }
    if (!vtType || vtType === 'inspection') { const r = await dbAll(env.DB, `SELECT id,inspection_date,expiry_date,result,cost,inspection_center FROM inspection_records WHERE car_id=? ORDER BY inspection_date DESC`, [vtCarId]); r.forEach(x=>events.push({type:'inspection',date:x.inspection_date,data:x})); }
    if (!vtType || vtType === 'incident') { const r = await dbAll(env.DB, `SELECT id,incident_date,incident_type,description,damage_cost,status FROM incidents WHERE car_id=? ORDER BY incident_date DESC`, [vtCarId]); r.forEach(x=>events.push({type:'incident',date:x.incident_date,data:x})); }
    events.sort((a,b)=>(b.date||'').localeCompare(a.date||''));
    return success(events);
  }

  // ========== Vehicle Cost Summary ==========
  if (path.match(/^\/api\/reports\/vehicle-cost\/[^/]+$/) && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const vcCarId = path.split('/').pop();
    const vcFrom = url.searchParams.get('date_from') || '2020-01-01';
    const vcTo = url.searchParams.get('date_to') || now().substr(0, 10);
    const [vcFuel,vcRepair,vcTax,vcIns,vcInsp] = await Promise.all([
      dbFirst(env.DB, `SELECT COALESCE(SUM(amount),0) AS total FROM fuel_log WHERE car_id=? AND date>=? AND date<=? AND deleted_at IS NULL`, [vcCarId,vcFrom,vcTo]),
      dbFirst(env.DB, `SELECT COALESCE(SUM(COALESCE(NULLIF(grand_total,0), cost, 0)),0) AS total FROM repair_log WHERE car_id=? AND date_reported>=? AND date_reported<=?`, [vcCarId,vcFrom,vcTo]),
      dbFirst(env.DB, `SELECT COALESCE(SUM(amount),0) AS total FROM tax_records WHERE car_id=?`, [vcCarId]),
      dbFirst(env.DB, `SELECT COALESCE(SUM(amount),0) AS total FROM insurance_records WHERE car_id=?`, [vcCarId]),
      dbFirst(env.DB, `SELECT COALESCE(SUM(cost),0) AS total FROM inspection_records WHERE car_id=?`, [vcCarId])
    ]);
    return success({ car_id:vcCarId, fuel:vcFuel?.total||0, repair:vcRepair?.total||0, tax:vcTax?.total||0, insurance:vcIns?.total||0, inspection:vcInsp?.total||0, grand_total:(vcFuel?.total||0)+(vcRepair?.total||0)+(vcTax?.total||0)+(vcIns?.total||0)+(vcInsp?.total||0), date_from:vcFrom, date_to:vcTo });
  }

  // ========== Data Quality Report ==========
  if (path === '/api/reports/data-quality' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }

    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const where = [];
    const params = [];
    if (dateFrom) { where.push('ur.datetime >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('ur.datetime <= ?'); params.push(dateTo + ' 23:59:59'); }

    // Overview counts
    const overview = await dbFirst(env.DB,
      `SELECT
       COUNT(*) AS total_records,
       SUM(CASE WHEN data_quality = 'normal' THEN 1 ELSE 0 END) AS normal,
       SUM(CASE WHEN data_quality = 'auto_departure' THEN 1 ELSE 0 END) AS auto_departure,
       SUM(CASE WHEN data_quality = 'auto_return' THEN 1 ELSE 0 END) AS auto_return,
       SUM(CASE WHEN data_quality = 'auto_unresolved' THEN 1 ELSE 0 END) AS auto_unresolved,
       SUM(CASE WHEN data_quality = 'gap_record' THEN 1 ELSE 0 END) AS gap_record,
       SUM(CASE WHEN data_quality = 'late_return' THEN 1 ELSE 0 END) AS late_return,
       SUM(CASE WHEN data_quality = 'departure_only' THEN 1 ELSE 0 END) AS departure_only,
       SUM(CASE WHEN is_historical = 1 THEN 1 ELSE 0 END) AS historical
       FROM usage_records ur
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
      params
    );

    // Per-vehicle gap analysis
    const vehicleGaps = await dbAll(env.DB,
      `SELECT c.license_plate, c.brand,
       COUNT(*) AS gap_count,
       GROUP_CONCAT(ur.auto_notes, ' | ') AS gap_details
       FROM usage_records ur
       LEFT JOIN cars c ON ur.car_id = c.id
       WHERE ur.data_quality = 'gap_record'
       ${where.length ? 'AND ' + where.join(' AND ') : ''}
       GROUP BY ur.car_id
       ORDER BY gap_count DESC`,
      params
    );

    // Per-driver missing record stats
    const driverStats = await dbAll(env.DB,
      `SELECT d.name AS driver_name,
       SUM(CASE WHEN ur.data_quality = 'auto_departure' THEN 1 ELSE 0 END) AS missed_departures,
       SUM(CASE WHEN ur.data_quality = 'auto_return' THEN 1 ELSE 0 END) AS missed_returns,
       SUM(CASE WHEN ur.data_quality = 'late_return' THEN 1 ELSE 0 END) AS late_returns,
       SUM(CASE WHEN ur.data_quality = 'gap_record' THEN 1 ELSE 0 END) AS gaps,
       COUNT(*) AS total_issues
       FROM usage_records ur
       LEFT JOIN drivers d ON ur.driver_id = d.id
       WHERE ur.data_quality != 'normal'
       ${where.length ? 'AND ' + where.join(' AND ') : ''}
       GROUP BY ur.driver_id
       ORDER BY total_issues DESC`,
      params
    );

    // Gap cost estimation
    const defaultRate = await dbFirst(env.DB,
      "SELECT value FROM system_settings WHERE key = 'default_fuel_consumption_rate'", []);
    const fuelRate = parseFloat(defaultRate?.value || '8'); // km/liter

    // Get average fuel price from fuel_log
    const avgPrice = await dbFirst(env.DB,
      `SELECT AVG(price_per_liter) AS avg_price FROM fuel_log
       WHERE price_per_liter IS NOT NULL AND price_per_liter > 0`, []);

    return success({
      overview,
      vehicle_gaps: vehicleGaps,
      driver_stats: driverStats,
      estimation: {
        fuel_consumption_rate: fuelRate,
        avg_fuel_price: Math.round((avgPrice?.avg_price || 0) * 100) / 100
      }
    });
  }

  // ========== รายงานการใช้รถรายเที่ยว (สำหรับตรวจสอบ) ==========
  if (path === '/api/reports/trips' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    try { await dbFirst(env.DB, 'SELECT is_unauthorized, unauthorized_reason FROM usage_records LIMIT 1', []); } catch {
      try { await dbRun(env.DB, 'ALTER TABLE usage_records ADD COLUMN is_unauthorized INTEGER DEFAULT 0'); } catch {}
      try { await dbRun(env.DB, 'ALTER TABLE usage_records ADD COLUMN unauthorized_reason TEXT'); } catch {}
    }
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const carId = url.searchParams.get('car_id');
    const driverId = url.searchParams.get('driver_id');
    const where = [];
    const params = [];
    if (dateFrom) { where.push('q.date >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('q.date <= ?'); params.push(dateTo); }
    if (carId) { where.push('q.car_id = ?'); params.push(carId); }
    if (driverId) { where.push('q.driver_id = ?'); params.push(driverId); }
    const rows = await dbAll(env.DB,
      `SELECT q.id, q.date, q.time_start, q.time_end, q.status,
       q.mission, q.destination, q.passengers, q.notes, q.cancel_reason,
       q.requested_by, q.requester_id, q.estimated_km, q.waypoints, q.distance_justification,
       q.purpose_category, q.travel_order_number,
       q.signed_vehicle_chief, q.signed_deputy_director, q.signed_director,
       c.license_plate, c.brand, c.model,
       d.name AS driver_name,
       bd.name AS backup_driver_name,
       u.display_name AS requester_display_name,
       uc.display_name AS created_by_name,
       uu.display_name AS updated_by_name,
       q.created_at, q.updated_at,
       dep.datetime AS actual_departure,
       dep.mileage AS mileage_start,
       dep.data_quality AS dep_quality,
       dep.auto_notes AS dep_auto_notes,
       dep.notes AS dep_notes,
       ret.datetime AS actual_return,
       ret.mileage AS mileage_end,
       ret.data_quality AS ret_quality,
       ret.auto_notes AS ret_auto_notes,
       ret.notes AS ret_notes,
       vr.id AS vehicle_request_id,
       vr.request_no AS vr_doc_number,
       vr.status AS vr_status,
       CASE WHEN (dep.id IS NOT NULL OR ret.id IS NOT NULL)
             AND (COALESCE(dep.is_unauthorized, 0) = 1 OR COALESCE(ret.is_unauthorized, 0) = 1 OR vr.id IS NULL OR vr.status != 'approved')
            THEN 1 ELSE 0 END AS is_unauthorized,
       COALESCE(
         dep.unauthorized_reason,
         ret.unauthorized_reason,
         CASE
           WHEN (dep.id IS NOT NULL OR ret.id IS NOT NULL) AND vr.id IS NULL THEN 'มีการใช้รถโดยไม่ขออนุญาต (ไม่พบคำขอใช้รถที่อนุมัติในระบบ)'
           WHEN (dep.id IS NOT NULL OR ret.id IS NOT NULL) AND vr.status != 'approved' THEN 'คำขอใช้รถยังไม่ได้รับการอนุมัติ'
           ELSE NULL
         END
       ) AS unauthorized_reason,
       (CASE WHEN dep.mileage IS NOT NULL AND ret.mileage IS NOT NULL AND ret.mileage > dep.mileage
             THEN ret.mileage - dep.mileage ELSE NULL END) AS km_used,
       (SELECT ur2.mileage FROM usage_records ur2
        JOIN queue q2 ON ur2.queue_id = q2.id AND ur2.record_type = 'departure'
        WHERE q2.car_id = q.car_id
          AND (q2.date > q.date OR (q2.date = q.date AND q2.time_start > q.time_start))
        ORDER BY q2.date ASC, q2.time_start ASC LIMIT 1) AS next_dep_mileage,
       (SELECT ur3.mileage FROM usage_records ur3
        JOIN queue q3 ON ur3.queue_id = q3.id AND ur3.record_type = 'return'
        WHERE q3.car_id = q.car_id
          AND (q3.date < q.date OR (q3.date = q.date AND q3.time_start < q.time_start))
        ORDER BY q3.date DESC, q3.time_start DESC LIMIT 1) AS prev_ret_mileage
       FROM queue q
       LEFT JOIN cars c ON q.car_id = c.id
       LEFT JOIN drivers d ON q.driver_id = d.id
       LEFT JOIN drivers bd ON q.backup_driver_id = bd.id
       LEFT JOIN users u ON q.requester_id = u.id
       LEFT JOIN users uc ON q.created_by = uc.id
       LEFT JOIN users uu ON q.updated_by = uu.id
       LEFT JOIN usage_records dep ON dep.queue_id = q.id AND dep.record_type = 'departure'
       LEFT JOIN usage_records ret ON ret.queue_id = q.id AND ret.record_type = 'return'
       LEFT JOIN vehicle_requests vr ON vr.assigned_queue_id = q.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY q.date DESC, q.time_start ASC
       LIMIT 2000`,
      params
    );
    const summary = await dbFirst(env.DB,
      `SELECT COUNT(*) AS total,
       SUM(CASE WHEN q.status='completed' THEN 1 ELSE 0 END) AS completed,
       SUM(CASE WHEN q.status='cancelled' THEN 1 ELSE 0 END) AS cancelled,
       SUM(CASE WHEN q.status IN ('scheduled','ongoing') THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN dep.mileage IS NOT NULL AND ret.mileage IS NOT NULL AND ret.mileage > dep.mileage
                THEN ret.mileage - dep.mileage ELSE 0 END) AS total_km
       FROM queue q
       LEFT JOIN usage_records dep ON dep.queue_id = q.id AND dep.record_type = 'departure'
       LEFT JOIN usage_records ret ON ret.queue_id = q.id AND ret.record_type = 'return'
       LEFT JOIN vehicle_requests vr ON vr.assigned_queue_id = q.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
      params
    );

    // Also fetch Google Form records (usage_records with no queue_id)
    const gfWhere = ["dep.queue_id IS NULL", "dep.record_type = 'departure'"];
    const gfParams = [];
    if (dateFrom) { gfWhere.push('DATE(dep.datetime) >= ?'); gfParams.push(dateFrom); }
    if (dateTo) { gfWhere.push('DATE(dep.datetime) <= ?'); gfParams.push(dateTo); }
    if (carId) { gfWhere.push('dep.car_id = ?'); gfParams.push(carId); }
    if (driverId) {
      // Match driver_id OR fuzzy match manual name (strip spaces, prefixes, and common typos like ค์/ศ์)
      gfWhere.push(`(dep.driver_id = ? OR (SELECT REPLACE(REPLACE(REPLACE(name, ' ', ''), 'ค์', ''), 'ศ์', '') FROM drivers WHERE id = ?) LIKE '%' || REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(dep.driver_name_manual, 'นาย', ''), 'นางสาว', ''), 'นาง', ''), ' ', ''), 'ค์', '') || '%')`);
      gfParams.push(driverId, driverId);
    }
    const gfRows = await dbAll(env.DB,
      `SELECT dep.id, DATE(dep.datetime) AS date, TIME(dep.datetime) AS time_start,
       dep.destination, dep.requester_name AS requested_by,
       c.license_plate, c.brand, c.model,
       COALESCE(d.name, dep.driver_name_manual) AS driver_name,
       dep.datetime AS actual_departure, dep.mileage AS mileage_start,
       dep.data_quality AS dep_quality, dep.auto_notes AS dep_auto_notes, dep.notes AS dep_notes,
       dep.record_source AS dep_record_source, dep.unauthorized_reason AS dep_unauth_reason,
       (SELECT r.datetime FROM usage_records r WHERE r.car_id=dep.car_id AND r.record_type='return'
        AND r.queue_id IS NULL AND r.datetime>dep.datetime ORDER BY r.datetime ASC LIMIT 1) AS actual_return,
       (SELECT r.mileage FROM usage_records r WHERE r.car_id=dep.car_id AND r.record_type='return'
        AND r.queue_id IS NULL AND r.datetime>dep.datetime ORDER BY r.datetime ASC LIMIT 1) AS mileage_end,
       (SELECT r.data_quality FROM usage_records r WHERE r.car_id=dep.car_id AND r.record_type='return'
        AND r.queue_id IS NULL AND r.datetime>dep.datetime ORDER BY r.datetime ASC LIMIT 1) AS ret_quality,
       (SELECT r.notes FROM usage_records r WHERE r.car_id=dep.car_id AND r.record_type='return'
        AND r.queue_id IS NULL AND r.datetime>dep.datetime ORDER BY r.datetime ASC LIMIT 1) AS ret_notes
       FROM usage_records dep
       LEFT JOIN cars c ON dep.car_id = c.id
       LEFT JOIN drivers d ON dep.driver_id = d.id
       WHERE ${gfWhere.join(' AND ')}
       ORDER BY dep.datetime DESC LIMIT 1000`,
      gfParams
    );
    const gfNormalized = gfRows.map(r => ({
      id: 'gf-' + r.id,
      date: r.date,
      time_start: r.time_start ? r.time_start.substr(0, 5) : null,
      time_end: r.actual_return ? r.actual_return.substr(11, 5) : null,
      status: r.actual_return ? 'completed' : 'ongoing',
      mission: r.destination,
      destination: r.destination,
      passengers: null, notes: r.dep_notes, cancel_reason: null,
      requested_by: r.requested_by, requester_id: null,
      purpose_category: null, travel_order_number: null,
      signed_vehicle_chief: 0, signed_deputy_director: 0, signed_director: 0,
      license_plate: r.license_plate, brand: r.brand, model: r.model,
      driver_name: r.driver_name,
      backup_driver_name: null, requester_display_name: null,
      created_by_name: null, updated_by_name: null,
      created_at: r.actual_departure, updated_at: r.actual_departure,
      actual_departure: r.actual_departure,
      mileage_start: r.mileage_start,
      dep_quality: r.dep_quality, dep_auto_notes: r.dep_auto_notes, dep_notes: r.dep_notes,
      actual_return: r.actual_return,
      mileage_end: r.mileage_end,
      ret_quality: r.ret_quality, ret_auto_notes: null, ret_notes: r.ret_notes,
      km_used: (r.mileage_start && r.mileage_end && r.mileage_end > r.mileage_start)
        ? r.mileage_end - r.mileage_start : null,
      next_dep_mileage: null, prev_ret_mileage: null,
      vehicle_request_id: null, vr_doc_number: null, vr_status: null,
      is_unauthorized: 1,
      unauthorized_reason: r.dep_unauth_reason || 'มีการใช้รถโดยไม่ขออนุญาต (สแกนใช้รถโดยไม่มีคิวที่ผ่านการขอใช้รถและอนุมัติ)',
      record_source: r.dep_record_source || 'google_form',
    }));
    const allRows = [...rows, ...gfNormalized].sort((a, b) => {
      const ad = a.actual_departure || (a.date + 'T' + (a.time_start || '00:00'));
      const bd2 = b.actual_departure || (b.date + 'T' + (b.time_start || '00:00'));
      return bd2.localeCompare(ad);
    });
    const gfCompleted = gfNormalized.filter(r => r.actual_return).length;
    const unauthorizedCount = allRows.filter(r => Number(r.is_unauthorized) === 1).length;
    const combinedSummary = {
      total: (summary?.total || 0) + gfNormalized.length,
      completed: (summary?.completed || 0) + gfCompleted,
      cancelled: summary?.cancelled || 0,
      pending: (summary?.pending || 0) + gfNormalized.filter(r => !r.actual_return).length,
      total_km: (summary?.total_km || 0) + gfNormalized.reduce((s, r) => s + (r.km_used || 0), 0),
      unauthorized_count: unauthorizedCount,
    };
    return success({ records: allRows, summary: combinedSummary });
  }

  // ========== รายงานค่าใช้จ่ายรวม (ตามช่วงเวลา/รถ) ==========
  if (path === '/api/reports/expenses' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const dateFrom = url.searchParams.get('date_from') || '2020-01-01';
    const dateTo = url.searchParams.get('date_to') || now().substr(0, 10);
    const carId = url.searchParams.get('car_id');
    const carWhere = carId ? 'AND car_id = ?' : '';
    const carParam = carId ? [carId] : [];
    const cars = await dbAll(env.DB,
      `SELECT c.id, c.license_plate, c.brand, c.model, c.year, c.status,
       f.total_fuel, f.fuel_count,
       r.total_repair, r.repair_count,
       tx.total_tax,
       ins.total_insurance,
       insp.total_inspection,
       (COALESCE(f.total_fuel,0)+COALESCE(r.total_repair,0)+COALESCE(tx.total_tax,0)+COALESCE(ins.total_insurance,0)+COALESCE(insp.total_inspection,0)) AS grand_total,
       km.total_km
       FROM cars c
       LEFT JOIN (SELECT car_id, SUM(amount) AS total_fuel, COUNT(*) AS fuel_count FROM fuel_log WHERE date>=? AND date<=? AND deleted_at IS NULL ${carWhere} GROUP BY car_id) f ON f.car_id=c.id
       LEFT JOIN (SELECT car_id, SUM(COALESCE(NULLIF(grand_total,0), cost, 0)) AS total_repair, COUNT(*) AS repair_count FROM repair_log WHERE date_reported>=? AND date_reported<=? ${carWhere} GROUP BY car_id) r ON r.car_id=c.id
       LEFT JOIN (SELECT car_id, SUM(amount) AS total_tax FROM tax_records ${carWhere ? 'WHERE car_id=?' : ''} GROUP BY car_id) tx ON tx.car_id=c.id
       LEFT JOIN (SELECT car_id, SUM(amount) AS total_insurance FROM insurance_records ${carWhere ? 'WHERE car_id=?' : ''} GROUP BY car_id) ins ON ins.car_id=c.id
       LEFT JOIN (SELECT car_id, SUM(cost) AS total_inspection FROM inspection_records ${carWhere ? 'WHERE car_id=?' : ''} GROUP BY car_id) insp ON insp.car_id=c.id
       LEFT JOIN (SELECT ret.car_id, COALESCE(SUM(ret.mileage - dep.mileage),0) AS total_km FROM usage_records ret LEFT JOIN usage_records dep ON dep.queue_id=ret.queue_id AND dep.record_type='departure' WHERE ret.record_type='return' AND ret.datetime>=? AND ret.datetime<=? AND dep.mileage IS NOT NULL AND ret.mileage > dep.mileage GROUP BY ret.car_id) km ON km.car_id=c.id
       ${carId ? 'WHERE c.id=?' : ''}
       ORDER BY grand_total DESC`,
      [dateFrom, dateTo, ...carParam, dateFrom, dateTo, ...carParam,
       ...(carId ? [carId] : []), ...(carId ? [carId] : []), ...(carId ? [carId] : []),
       dateFrom, dateTo + ' 23:59:59', ...(carId ? [carId] : [])]
    );
    const grand = cars.reduce((acc, c) => {
      acc.total_fuel += c.total_fuel || 0;
      acc.total_repair += c.total_repair || 0;
      acc.total_tax += c.total_tax || 0;
      acc.total_insurance += c.total_insurance || 0;
      acc.total_inspection += c.total_inspection || 0;
      acc.grand_total += c.grand_total || 0;
      acc.total_km += c.total_km || 0;
      return acc;
    }, { total_fuel: 0, total_repair: 0, total_tax: 0, total_insurance: 0, total_inspection: 0, grand_total: 0, total_km: 0 });
    return success({ cars, grand_total: grand, date_from: dateFrom, date_to: dateTo });
  }

  // ========== รายงานนอกเวลาราชการ (before 07:00 / after 20:00 / weekend) ==========
  if (path === '/api/reports/offhours' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const where = ['q.status IN (\'completed\',\'ongoing\',\'scheduled\')'];
    const params = [];
    if (dateFrom) { where.push('q.date >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('q.date <= ?'); params.push(dateTo); }
    // Before 07:00 or after 18:00 or weekend (strftime %w: 0=Sun, 6=Sat)
    where.push('(q.time_start < \'07:00\' OR q.time_start >= \'18:00\' OR CAST(strftime(\'%w\', q.date) AS INTEGER) IN (0,6))');
    const rows = await dbAll(env.DB,
      `SELECT q.id, q.date, q.time_start, q.time_end, q.mission, q.destination,
       q.passengers, q.status, q.notes, q.requested_by,
       c.license_plate, c.brand,
       d.name AS driver_name,
       u.display_name AS requester_display_name,
       dep.datetime AS actual_departure, dep.mileage AS mileage_start,
       ret.datetime AS actual_return, ret.mileage AS mileage_end,
       CAST(strftime('%w', q.date) AS INTEGER) AS weekday,
       CASE CAST(strftime('%w', q.date) AS INTEGER)
         WHEN 0 THEN 'อาทิตย์' WHEN 1 THEN 'จันทร์' WHEN 2 THEN 'อังคาร'
         WHEN 3 THEN 'พุธ' WHEN 4 THEN 'พฤหัส' WHEN 5 THEN 'ศุกร์' WHEN 6 THEN 'เสาร์'
       END AS weekday_th
       FROM queue q
       LEFT JOIN cars c ON q.car_id = c.id
       LEFT JOIN drivers d ON q.driver_id = d.id
       LEFT JOIN users u ON q.requester_id = u.id
       LEFT JOIN usage_records dep ON dep.queue_id = q.id AND dep.record_type = 'departure'
       LEFT JOIN usage_records ret ON ret.queue_id = q.id AND ret.record_type = 'return'
       WHERE ${where.join(' AND ')}
       ORDER BY q.date DESC, q.time_start ASC`,
      params
    );
    return success({ records: rows, count: rows.length });
  }

  // ========== Audit Log export (สำหรับตรวจสอบการแก้ไข) ==========
  if (path === '/api/reports/audit-export' && method === 'GET') {
    try { requirePermission(user, 'admin', 'view'); } catch { return error('ไม่มีสิทธิ์ (admin เท่านั้น)', 403); }
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const targetTable = url.searchParams.get('table') || url.searchParams.get('module');
    const where = [];
    const params = [];
    if (dateFrom) { where.push('al.created_at >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('al.created_at <= ?'); params.push(dateTo + ' 23:59:59'); }
    if (targetTable) { where.push('al.module = ?'); params.push(targetTable); }
    const rows = await dbAll(env.DB,
      `SELECT al.id, al.created_at, al.module AS table_name, al.module, al.entity_id AS record_id, al.entity_id,
       al.action, al.details, al.ip_address,
       COALESCE(u.display_name, al.username) AS actor_name,
       COALESCE(u.username, al.username) AS actor_username
       FROM audit_log al
       LEFT JOIN users u ON al.user_id = u.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY al.created_at DESC
       LIMIT 5000`,
      params
    );
    const summary = await dbFirst(env.DB,
      `SELECT COUNT(*) AS total,
       COUNT(DISTINCT al.user_id) AS unique_users,
       COUNT(DISTINCT al.module) AS tables_affected
       FROM audit_log al
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
      params
    );
    return success({ records: rows, summary });
  }

  // ========== Standalone QR Scan Records (สแกน QR โดยตรง ไม่มีคิวผูก) ==========
  if (path === '/api/reports/standalone-scans' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const carId = url.searchParams.get('car_id');
    const extraWhere = [];
    const params = [];
    if (dateFrom) { extraWhere.push("DATE(dep.datetime) >= ?"); params.push(dateFrom); }
    if (dateTo) { extraWhere.push("DATE(dep.datetime) <= ?"); params.push(dateTo); }
    if (carId) { extraWhere.push("dep.car_id = ?"); params.push(carId); }
    const whereStr = extraWhere.length ? 'AND ' + extraWhere.join(' AND ') : '';
    const rows = await dbAll(env.DB,
      `WITH dep AS (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY car_id ORDER BY datetime) AS rn
         FROM usage_records ur
         WHERE record_type = 'departure'
           AND queue_id IS NULL
           AND data_quality != 'gap_record'
           AND NOT EXISTS (
             SELECT 1 FROM usage_records ur2
             WHERE ur2.car_id = ur.car_id
               AND ur2.queue_id IS NOT NULL
               AND ur2.record_type = 'departure'
               AND ABS(CAST((JULIANDAY(ur2.datetime) - JULIANDAY(ur.datetime)) * 86400 AS INTEGER)) <= 300
           )
       ),
       ret AS (
         SELECT *, ROW_NUMBER() OVER (PARTITION BY car_id ORDER BY datetime) AS rn
         FROM usage_records ur
         WHERE record_type = 'return'
           AND queue_id IS NULL
           AND data_quality != 'gap_record'
           AND NOT EXISTS (
             SELECT 1 FROM usage_records ur2
             WHERE ur2.car_id = ur.car_id
               AND ur2.queue_id IS NOT NULL
               AND ur2.record_type = 'return'
               AND ABS(CAST((JULIANDAY(ur2.datetime) - JULIANDAY(ur.datetime)) * 86400 AS INTEGER)) <= 300
           )
       )
       SELECT
         dep.id,
         DATE(dep.datetime) AS date,
         dep.car_id,
         c.license_plate, c.brand, c.model,
         COALESCE(d.name, dep.driver_name_manual) AS driver_name,
         dep.datetime AS actual_departure,
         dep.mileage AS mileage_start,
         dep.data_quality AS dep_quality,
         dep.auto_notes AS dep_auto_notes,
         dep.notes AS dep_notes,
         dep.destination,
         dep.purpose,
         dep.requester_name,
         ret.datetime AS actual_return,
         ret.mileage AS mileage_end,
         ret.data_quality AS ret_quality,
         ret.auto_notes AS ret_auto_notes,
         ret.notes AS ret_notes,
         CASE WHEN ret.mileage IS NOT NULL AND dep.mileage IS NOT NULL AND ret.mileage > dep.mileage
              THEN ret.mileage - dep.mileage ELSE NULL END AS km_used
       FROM dep
       LEFT JOIN ret ON ret.car_id = dep.car_id AND ret.rn = dep.rn
       LEFT JOIN cars c ON c.id = dep.car_id
       LEFT JOIN drivers d ON d.id = dep.driver_id
       WHERE 1=1 ${whereStr}
       ORDER BY dep.datetime DESC
       LIMIT 5000`,
      params
    );
    return success({ records: rows, total: rows.length });
  }

  // ========== Check Log (ตรวจสภาพรถ) — ใช้ใน audit export ==========
  if (path === '/api/reports/check-log' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('\u0e44\u0e21\u0e48\u0e21\u0e35\u0e2a\u0e34\u0e17\u0e18\u0e34\u0e4c', 403); }
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const carId = url.searchParams.get('car_id');
    const where = [];
    const params = [];
    if (dateFrom) { where.push('cl.created_at >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('cl.created_at <= ?'); params.push(dateTo + ' 23:59:59'); }
    if (carId) { where.push('cl.car_id = ?'); params.push(carId); }
    const rows = await dbAll(env.DB,
      `SELECT cl.id, cl.car_id, cl.created_at, cl.overall_status, cl.inspector,
       cl.notes, cl.check_image AS image_url, cl.check_image,
       c.license_plate, c.brand, c.model
       FROM check_log cl
       LEFT JOIN cars c ON cl.car_id = c.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY cl.created_at DESC`,
      params
    );
    return success({ records: rows, total: rows.length });
  }

  // ========== Driver Summary Report ==========
  if (path === '/api/reports/driver-summary' && method === 'GET') {
    try { requirePermission(user, 'reports', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const driverId = url.searchParams.get('driver_id');

    const rows = await dbAll(env.DB,
      `WITH combined_trips AS (
         SELECT q.id AS trip_id, q.driver_id, q.date,
           dep.datetime AS dep_time, ret.datetime AS ret_time,
           dep.mileage AS dep_mileage, ret.mileage AS ret_mileage,
           NULL AS driver_name_manual
         FROM queue q
         LEFT JOIN usage_records dep ON dep.queue_id = q.id AND dep.record_type = 'departure'
         LEFT JOIN usage_records ret ON ret.queue_id = q.id AND ret.record_type = 'return'
         WHERE q.status IN ('completed','ongoing')
         UNION ALL
         SELECT 'gf-' || dep.id, dep.driver_id, DATE(dep.datetime),
           dep.datetime,
           (SELECT r.datetime FROM usage_records r WHERE r.car_id=dep.car_id AND r.record_type='return' AND r.queue_id IS NULL AND r.datetime>dep.datetime ORDER BY r.datetime ASC LIMIT 1),
           dep.mileage,
           (SELECT r.mileage FROM usage_records r WHERE r.car_id=dep.car_id AND r.record_type='return' AND r.queue_id IS NULL AND r.datetime>dep.datetime ORDER BY r.datetime ASC LIMIT 1),
           dep.driver_name_manual
         FROM usage_records dep
         WHERE dep.queue_id IS NULL AND dep.record_type = 'departure'
       )
       SELECT
       COALESCE(d.id, 'manual-' || ct.driver_name_manual) AS driver_id,
       COALESCE(d.name, ct.driver_name_manual, 'ไม่ระบุชื่อ') AS driver_name,
       COALESCE(d.status, 'active') AS driver_status,
       d.license_expiry,
       COUNT(DISTINCT ct.trip_id) AS trip_count,
       COALESCE(SUM(CASE WHEN ct.dep_mileage IS NOT NULL AND ct.ret_mileage IS NOT NULL AND ct.ret_mileage > ct.dep_mileage
                        THEN ct.ret_mileage - ct.dep_mileage ELSE 0 END), 0) AS total_km,
       COUNT(DISTINCT CASE WHEN ct.dep_mileage IS NOT NULL AND ct.ret_mileage IS NOT NULL AND ct.ret_mileage > ct.dep_mileage
                           THEN ct.trip_id END) AS trips_with_km,
       COALESCE(SUM(CASE
         WHEN ct.dep_time IS NOT NULL AND ct.ret_time IS NOT NULL
         THEN ROUND((JULIANDAY(ct.ret_time) - JULIANDAY(ct.dep_time)) * 24, 2)
         ELSE 0 END), 0) AS total_hours,
       COUNT(DISTINCT CASE WHEN CAST(strftime('%w', ct.date) AS INTEGER) NOT IN (0,6)
                           THEN ct.date END) AS weekday_trips,
       COUNT(DISTINCT CASE WHEN CAST(strftime('%w', ct.date) AS INTEGER) IN (0,6)
                           THEN ct.trip_id END) AS weekend_trips,
       SUM(CASE WHEN ct.dep_time IS NULL AND ct.ret_time IS NULL THEN 1 ELSE 0 END) AS trips_no_record,
       SUM(CASE WHEN ct.dep_time IS NULL OR ct.ret_time IS NULL THEN 1 ELSE 0 END) AS trips_incomplete
       FROM combined_trips ct
       LEFT JOIN drivers d ON ct.driver_id = d.id OR (ct.driver_id IS NULL AND REPLACE(ct.driver_name_manual, ' ', '') = REPLACE(d.name, ' ', ''))
       WHERE 1=1
         ${dateFrom ? 'AND ct.date >= ?' : ''} ${dateTo ? 'AND ct.date <= ?' : ''}
       ${driverId ? 'AND (d.id = ? OR ct.driver_id = ?)' : ''}
       GROUP BY COALESCE(d.id, ct.driver_name_manual)
       ORDER BY trip_count DESC`,
      [...(dateFrom ? [dateFrom] : []), ...(dateTo ? [dateTo] : []), ...(driverId ? [driverId, driverId] : [])]
    );
    // Merge drivers with similar names or aliases (especially from Google Forms to system drivers)
    const mergedDrivers = {};
    rows.forEach(r => {
      let nName = (r.driver_name || '').replace(/ /g, '').replace(/^นาย/, '').replace(/^นางสาว/, '').replace(/^นาง/, '');
      nName = nName.replace(/\(.*\)/g, ''); // remove suffixes like (สำรอง1)
      nName = nName.replace(/ศ์/g, 'ค์'); // handle common typo in this school for ใหญ่วงศ์/ใหญ่วงค์
      
      let key = r.driver_id && !r.driver_id.startsWith('manual-') ? r.driver_id : nName;
      if (mergedDrivers[key]) {
         mergedDrivers[key].trip_count += r.trip_count;
         mergedDrivers[key].total_km += r.total_km;
         mergedDrivers[key].trips_with_km += r.trips_with_km;
         mergedDrivers[key].total_hours += r.total_hours;
         mergedDrivers[key].weekday_trips += r.weekday_trips;
         mergedDrivers[key].weekend_trips += r.weekend_trips;
         mergedDrivers[key].trips_no_record += r.trips_no_record;
         mergedDrivers[key].trips_incomplete += r.trips_incomplete;
         // Keep the registered driver's name if we found a match
         if (r.driver_id && !r.driver_id.startsWith('manual-')) {
            mergedDrivers[key].driver_name = r.driver_name;
            mergedDrivers[key].driver_id = r.driver_id;
         }
      } else {
         mergedDrivers[key] = { ...r };
      }
    });
    const finalDrivers = Object.values(mergedDrivers).sort((a,b) => b.trip_count - a.trip_count);

    const summary = finalDrivers.reduce((acc, r) => {
      acc.total_drivers += r.trip_count > 0 ? 1 : 0;
      acc.total_trips += r.trip_count || 0;
      acc.total_km += r.total_km || 0;
      acc.total_hours += r.total_hours || 0;
      acc.weekend_trips += r.weekend_trips || 0;
      return acc;
    }, { total_drivers: 0, total_trips: 0, total_km: 0, total_hours: 0, weekend_trips: 0 });

    return success({ drivers: finalDrivers, summary, date_from: dateFrom, date_to: dateTo });
  }

  return error('Not Found', 404);
  } catch (e) {
    console.error('API Error:', e);
    return error(e.message || 'Internal Server Error', 500);
  }
}