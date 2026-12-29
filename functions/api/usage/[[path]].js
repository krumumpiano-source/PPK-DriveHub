// Usage records — event-based (departure/return/refuel/inspection) + Auto-Heal
import {
  dbAll, dbFirst, dbRun, generateUUID, now, success, error,
  parseBody, requirePermission, extractParam, notifyAllAdmins, uploadToR2, createNotification, sendTelegramMessage
} from '../../_helpers.js';
import { autoHeal } from '../../_lib/auto-heal.js';
import { getStaffDirectoryWithAutoSync } from '../../_lib/staff-sync.js';

// Penalty points deducted per auto-heal event (auto_departure or auto_return)
const SCORE_DEDUCT_AUTO = 1;

async function notifyTelegramDriverUsage(env, recordData, user = null) {
  try {
    const { car_id, record_type, datetime, mileage, destination, purpose, notes, driver_id, driver_name_manual } = recordData;

    // ส่งแจ้งเตือน Telegram เฉพาะ 'departure' (ออกเดินทาง) และ 'return' (กลับจากเดินทาง)
    if (record_type !== 'departure' && record_type !== 'return') return;

    let driverName = null;
    let isDriver = false;

    // 1. ตรวจสอบจาก driver_id
    if (driver_id) {
      const dRow = await dbFirst(env.DB,
        `SELECT name, first_name, last_name FROM drivers WHERE id = ?`,
        [driver_id]
      );
      if (dRow) {
        driverName = dRow.name || `${dRow.first_name || ''} ${dRow.last_name || ''}`.trim();
        isDriver = true;
      }
    }

    // 2. ตรวจสอบจาก driver_name_manual
    if (!isDriver && driver_name_manual && driver_name_manual.trim()) {
      const trimmed = driver_name_manual.trim();
      const dRow = await dbFirst(env.DB,
        `SELECT id, name, first_name, last_name FROM drivers WHERE name = ? OR instr(name, ?) > 0 LIMIT 1`,
        [trimmed, trimmed]
      );
      if (dRow) {
        driverName = dRow.name || `${dRow.first_name || ''} ${dRow.last_name || ''}`.trim();
        isDriver = true;
      } else {
        driverName = trimmed;
        isDriver = true;
      }
    }

    // 3. ตรวจสอบจาก user ที่เข้าสู่ระบบ
    if (!isDriver && user) {
      if (user.driver_id) {
        const dRow = await dbFirst(env.DB,
          `SELECT name, first_name, last_name FROM drivers WHERE id = ?`,
          [user.driver_id]
        );
        if (dRow) {
          driverName = dRow.name || `${dRow.first_name || ''} ${dRow.last_name || ''}`.trim();
          isDriver = true;
        }
      } else if (user.role === 'driver') {
        driverName = user.displayName || user.username;
        isDriver = true;
      }
    }

    // ส่งเฉพาะกรณีที่เป็นพนักงานขับรถเท่านั้น
    if (!isDriver || !driverName) return;

    const car = await dbFirst(env.DB,
      `SELECT license_plate, brand, model FROM cars WHERE id = ?`,
      [car_id]
    );

    const carLabel = car
      ? `${car.brand || ''} ${car.model || ''} (${car.license_plate || car_id})`.trim()
      : car_id;

    const formattedMileage = mileage ? Number(mileage).toLocaleString('th-TH') : '-';
    const displayTime = datetime || now();

    let msg = '';
    if (record_type === 'departure') {
      msg = `🚗 <b>บันทึกการใช้รถก่อนออกเดินทาง</b>\n` +
            `🚘 รถ: ${carLabel}\n` +
            `👤 พนักงานขับรถ: ${driverName}\n` +
            `📏 เลขไมล์ออก: ${formattedMileage} กม.\n` +
            (destination ? `📍 จุดหมาย: ${destination}\n` : '') +
            (purpose ? `📝 วัตถุประสงค์: ${purpose}\n` : '') +
            `⏰ เวลา: ${displayTime}`;
    } else if (record_type === 'return') {
      msg = `🏁 <b>บันทึกกลับจากการเดินทาง</b>\n` +
            `🚘 รถ: ${carLabel}\n` +
            `👤 พนักงานขับรถ: ${driverName}\n` +
            `📏 เลขไมล์กลับ: ${formattedMileage} กม.\n` +
            (destination ? `📍 สถานที่/จุดหมาย: ${destination}\n` : '') +
            (notes ? `📝 หมายเหตุ: ${notes}\n` : '') +
            `⏰ เวลา: ${displayTime}`;
    }

    if (msg) {
      await sendTelegramMessage(env, msg);
    }
  } catch (err) {
    console.error('Error sending usage Telegram notification:', err);
  }
}

export async function onRequest(context) {
  try {
  const { request, env } = context;
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method;
  const user = env.user;

  // PUBLIC — ดึงรายชื่อบุคลากรสำหรับ autocomplete/picker (อัปเดตอัตโนมัติจาก ppk.ac.th ทุก 30 วัน)
  if (path === '/api/usage/staff-names' && method === 'GET') {
    const full = url.searchParams.get('full') === '1';
    const data = await getStaffDirectoryWithAutoSync(env.DB, false, null);
    if (full) return success(data);
    return success(data.names);
  }

  // PUBLIC — ตรวจสอบภาพหน้าปัดไมล์จริง (is_odometer) + อ่านเลขไมล์เงียบๆ เพื่อตรวจเทียบหลังบ้าน
  if (path === '/api/usage/ocr-odometer' && method === 'POST') {
    const body = await parseBody(request);
    if (!body?.base64 || !body?.mime) return error('กรุณาส่ง base64 และ mime');
    const geminiKey = env.GEMINI_API_KEY;
    if (!geminiKey) {
      return success({ is_odometer: true, mileage: null, confidence: 'unreadable', ai_disabled: true });
    }

    const prompt = `ตรวจสอบภาพนี้ว่าเป็นหน้าปัดเรือนไมล์/เลขไมล์รถยนต์จริงหรือไม่ และอ่านตัวเลขระยะทางรวม (ODO) หากมองเห็น ตอบเป็น JSON เท่านั้น ห้ามมีข้อความอื่น: {"is_odometer": true หรือ false, "mileage": <ตัวเลขเต็มไม่มีจุลภาค หรือ null>, "confidence": "high" หรือ "medium" หรือ "low" หรือ "unreadable", "reason": "<เหตุผลสั้นภาษาไทยหากไม่ใช่หน้าปัดไมล์>"}`;
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`;
    const payload = {
      contents: [{ parts: [
        { text: prompt },
        { inline_data: { mime_type: body.mime, data: body.base64 } }
      ]}],
      generationConfig: { temperature: 0.1, maxOutputTokens: 256 }
    };
    let geminiResp;
    try {
      geminiResp = await fetch(geminiUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
    } catch (e) {
      return success({ is_odometer: true, mileage: null, confidence: 'unreadable', fallback: true });
    }
    if (!geminiResp.ok) {
      return success({ is_odometer: true, mileage: null, confidence: 'unreadable', fallback: true });
    }
    const geminiData = await geminiResp.json();
    const rawText = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    let extracted = {};
    try {
      const jsonMatch = rawText.match(/```(?:json)?\s*([\s\S]*?)```/) || rawText.match(/(\{[\s\S]*\})/);
      const jsonStr = jsonMatch ? jsonMatch[1] : rawText;
      extracted = JSON.parse(jsonStr.trim());
    } catch {
      return success({ is_odometer: true, mileage: null, confidence: 'unreadable', fallback: true });
    }
    const isOdo = extracted.is_odometer !== false;
    const rawMil = extracted.mileage !== null && extracted.mileage !== undefined ? parseInt(String(extracted.mileage).replace(/\D/g, ''), 10) : null;
    return success({
      is_odometer: isOdo,
      mileage: (rawMil && !isNaN(rawMil)) ? rawMil : null,
      confidence: extracted.confidence || 'low',
      reason: extracted.reason || ''
    });
  }

const _unauthColsReady = new WeakSet();
async function ensureUnauthorizedCols(db) {
  if (_unauthColsReady.has(db)) return;
  try {
    await db.prepare('SELECT is_unauthorized, unauthorized_reason FROM usage_records LIMIT 1').first();
  } catch {
    try { await dbRun(db, 'ALTER TABLE usage_records ADD COLUMN is_unauthorized INTEGER DEFAULT 0'); } catch {}
    try { await dbRun(db, 'ALTER TABLE usage_records ADD COLUMN unauthorized_reason TEXT'); } catch {}
  }
  _unauthColsReady.add(db);
}

const _missedRetReady = new WeakSet();
async function ensureMissedReturnsTable(db) {
  if (_missedRetReady.has(db)) return;
  try {
    await db.prepare('SELECT id, missed_type FROM driver_missed_returns LIMIT 1').first();
  } catch {
    try {
      await dbRun(db, `CREATE TABLE IF NOT EXISTS driver_missed_returns (
        id TEXT PRIMARY KEY, missed_type TEXT NOT NULL DEFAULT 'missed_return',
        driver_id TEXT, driver_name TEXT NOT NULL,
        car_id TEXT NOT NULL, queue_id TEXT, departure_record_id TEXT,
        departure_datetime TEXT, detected_at TEXT NOT NULL,
        detected_by_driver_id TEXT, detected_by_driver_name TEXT,
        departure_mileage INTEGER, next_mileage INTEGER,
        destination TEXT, notes TEXT, created_at TEXT NOT NULL
      )`);
    } catch {}
    try { await dbRun(db, "ALTER TABLE driver_missed_returns ADD COLUMN missed_type TEXT NOT NULL DEFAULT 'missed_return'"); } catch {}
  }
  _missedRetReady.add(db);
}

const _auditSchemaReady = new WeakSet();
async function ensureOdometerAuditSchema(db) {
  if (_auditSchemaReady.has(db)) return;
  try {
    await db.prepare('SELECT ocr_mileage, ocr_confidence, mileage_mismatch FROM usage_records LIMIT 1').first();
  } catch {
    try { await dbRun(db, 'ALTER TABLE usage_records ADD COLUMN ocr_mileage INTEGER'); } catch {}
    try { await dbRun(db, 'ALTER TABLE usage_records ADD COLUMN ocr_confidence TEXT'); } catch {}
    try { await dbRun(db, 'ALTER TABLE usage_records ADD COLUMN mileage_mismatch INTEGER DEFAULT 0'); } catch {}
  }
  try {
    await db.prepare('SELECT id FROM unrecorded_usage_gaps LIMIT 1').first();
  } catch {
    try {
      await dbRun(db, `CREATE TABLE IF NOT EXISTS unrecorded_usage_gaps (
        id TEXT PRIMARY KEY, car_id TEXT NOT NULL,
        prev_record_id TEXT, prev_return_datetime TEXT, prev_return_mileage INTEGER,
        prev_driver_id TEXT, prev_driver_name TEXT, prev_odometer_image TEXT,
        next_record_id TEXT, next_departure_datetime TEXT, next_departure_mileage INTEGER,
        next_driver_id TEXT, next_driver_name TEXT, next_odometer_image TEXT,
        gap_km INTEGER NOT NULL, threshold_km INTEGER NOT NULL DEFAULT 2,
        status TEXT DEFAULT 'pending_review', resolution_note TEXT, created_at TEXT NOT NULL
      )`);
    } catch {}
  }
  _auditSchemaReady.add(db);
}

  // PUBLIC QR usage record
  if (path === '/api/usage/record' && method === 'POST') {
    await ensureUnauthorizedCols(env.DB);
    await ensureMissedReturnsTable(env.DB);
    await ensureOdometerAuditSchema(env.DB);
    const body = await parseBody(request);
    if (!body?.car_id || !body?.record_type) return error('กรุณาระบุ car_id และ record_type');
    const validTypes = ['departure', 'return', 'refuel', 'inspection'];
    if (!validTypes.includes(body.record_type)) return error('record_type ต้องเป็น: ' + validTypes.join(', '));

    // บังคับเลขไมล์เป็นตัวเลขจำนวนเต็มบวกล้วน (กันพิมพ์อักษร/เครื่องหมาย/เว้นวรรค)
    let cleanMileage = null;
    if (body.mileage !== undefined && body.mileage !== null && String(body.mileage).trim() !== '') {
      const stripped = String(body.mileage).replace(/\D/g, '');
      if (!stripped || isNaN(parseInt(stripped, 10))) {
        return error('กรุณากรอกเลขไมล์เป็นตัวเลขเท่านั้น (0-9)');
      }
      cleanMileage = parseInt(stripped, 10);
      if (cleanMileage < 0) return error('เลขไมล์ต้องเป็นค่าบวก');
      body.mileage = cleanMileage;
    }

    // ตรวจสอบไม่ให้เลขไมล์น้อยกว่าเลขไมล์ล่าสุดของรถ (สำหรับ departure/return)
    if (cleanMileage !== null && (body.record_type === 'departure' || body.record_type === 'return')) {
      const prevAny = await dbFirst(env.DB,
        `SELECT mileage FROM usage_records
         WHERE car_id = ? AND mileage IS NOT NULL AND mileage > 0
           AND COALESCE(data_quality, 'normal') != 'gap_record'
         ORDER BY datetime DESC LIMIT 1`,
        [body.car_id]
      );
      if (prevAny && prevAny.mileage && cleanMileage < prevAny.mileage) {
        return error(`เลขไมล์ที่กรอก (${cleanMileage.toLocaleString('th-TH')} กม.) น้อยกว่าเลขไมล์ล่าสุดของรถ (${Number(prevAny.mileage).toLocaleString('th-TH')} กม.) กรุณาตรวจสอบอีกครั้ง`, 400);
      }
    }

    // ต้องมี driver_id หรือ driver_name_manual อย่างน้อยหนึ่งอย่าง
    if (!body.driver_id && !body.driver_name_manual) {
      return error('กรุณาระบุ driver_id หรือ driver_name_manual');
    }

    // ── ตรวจสอบรอบก่อนหน้าที่ยังไม่ได้บันทึกกลับ (ป้องกันคนอื่นสแกนกลับแทน + เก็บสถิติลืมบันทึกกลับ) ──
    const openPrevDep = await dbFirst(env.DB,
      `SELECT ur.id, ur.driver_id, ur.driver_name_manual, ur.datetime, ur.mileage, ur.queue_id, ur.destination,
              COALESCE(d.name, ur.driver_name_manual, 'ไม่ระบุชื่อ') AS prev_driver_name
       FROM usage_records ur
       LEFT JOIN drivers d ON ur.driver_id = d.id
       WHERE ur.car_id = ? AND ur.record_type = 'departure'
         AND COALESCE(ur.data_quality, 'normal') != 'gap_record'
         AND NOT EXISTS (
           SELECT 1 FROM usage_records r2
           WHERE r2.car_id = ur.car_id AND r2.record_type = 'return' AND r2.datetime > ur.datetime
         )
       ORDER BY ur.datetime DESC LIMIT 1`,
      [body.car_id]
    );
    const incomingDrvRow = body.driver_id
      ? await dbFirst(env.DB, 'SELECT name FROM drivers WHERE id = ?', [body.driver_id])
      : null;
    const incomingDriverName = (incomingDrvRow && incomingDrvRow.name) || body.driver_name_manual || 'ไม่ระบุชื่อ';
    const isDifferentDriver = !!(openPrevDep && (
      (openPrevDep.driver_id && body.driver_id && openPrevDep.driver_id !== body.driver_id) ||
      (!openPrevDep.driver_id && !body.driver_id && openPrevDep.driver_name_manual && body.driver_name_manual &&
        openPrevDep.driver_name_manual.trim() !== body.driver_name_manual.trim()) ||
      (openPrevDep.driver_id && !body.driver_id && body.driver_name_manual &&
        openPrevDep.prev_driver_name && openPrevDep.prev_driver_name.trim() !== body.driver_name_manual.trim())
    ));

    if (body.record_type === 'return' && isDifferentDriver) {
      return error(`ไม่สามารถบันทึกกลับแทนพนักงานขับรถท่านอื่นได้ (รอบก่อนหน้าเป็นของ ${openPrevDep.prev_driver_name}) กรุณาบันทึกเป็น "ออกเดินทาง" สำหรับรอบของท่าน`, 400);
    }

    const id = generateUUID();
    const ts = now();

    let missedReturnLogged = null;
    const isDifferentQueue = !!(openPrevDep && body.queue_id && openPrevDep.queue_id && body.queue_id !== openPrevDep.queue_id);
    const isPrevDay = !!(openPrevDep && (openPrevDep.datetime || '').substr(0, 10) < (body.datetime || ts).substr(0, 10));

    // กรณี 1: ลืมบันทึกกลับมาจากเดินทาง (มี departure ค้างอยู่แล้วมีรอบใหม่/คิวใหม่/คนขับใหม่มาสแกนออก)
    if (body.record_type === 'departure' && openPrevDep && (isDifferentDriver || isPrevDay || isDifferentQueue)) {
      const mrId = generateUUID();
      const mrNote = `ไม่บันทึกกลับมาจากเดินทาง (ตรวจพบเมื่อ ${incomingDriverName} สแกนออกเดินทางรอบถัดไป)`;
      await dbRun(env.DB,
        `INSERT INTO driver_missed_returns
         (id, missed_type, driver_id, driver_name, car_id, queue_id, departure_record_id, departure_datetime,
          detected_at, detected_by_driver_id, detected_by_driver_name, departure_mileage, next_mileage,
          destination, notes, created_at)
         VALUES (?, 'missed_return', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [mrId, openPrevDep.driver_id || null, openPrevDep.prev_driver_name, body.car_id,
         openPrevDep.queue_id || null, openPrevDep.id, openPrevDep.datetime || null,
         body.datetime || ts, body.driver_id || null, incomingDriverName,
         openPrevDep.mileage || null, body.mileage || null,
         openPrevDep.destination || null, mrNote, ts]
      );
      if (openPrevDep.queue_id) {
        await dbRun(env.DB,
          `UPDATE queue SET status = 'completed', updated_at = ? WHERE id = ? AND status IN ('ongoing','scheduled','in_progress','approved')`,
          [ts, openPrevDep.queue_id]
        );
      }
      missedReturnLogged = { id: mrId, type: 'missed_return', prev_driver_name: openPrevDep.prev_driver_name, departure_datetime: openPrevDep.datetime };

      // แจ้งเตือนเฉพาะผู้บริหาร/หัวหน้างาน/รองหัวหน้างาน/แอดมิน (ห้ามแจ้งเตือนไปยังพนักงานขับรถ)
      try {
        const carRow = await dbFirst(env.DB, 'SELECT license_plate FROM cars WHERE id = ?', [body.car_id]);
        const plate = (carRow && carRow.license_plate) || body.car_id;
        const depDateStr = (openPrevDep.datetime || '').substr(0, 10);
        const reviewers = await dbAll(env.DB,
          `SELECT id FROM users WHERE role IN ('admin','super_admin','vehicle','deputy_vehicle','executive','manager') AND active = 1`,
          []
        );
        for (const rev of reviewers) {
          await createNotification(env.DB, rev.id, 'missed_return',
            '⚠️ สถิติไม่บันทึกกลับมาจากเดินทาง',
            `${openPrevDep.prev_driver_name} ไม่ได้บันทึกกลับรถทะเบียน ${plate} (รอบออก ${depDateStr}) — ตรวจพบเมื่อ ${incomingDriverName} สแกนออกรอบถัดไป`
          );
        }
      } catch {}
    }

    // กรณี 2: ลืมบันทึกก่อนออกเดินทาง (กดสแกนกลับโดยไม่มีบันทึกออกเดินทางค้างอยู่เลย)
    if (body.record_type === 'return' && !openPrevDep) {
      const mdId = generateUUID();
      const mdNote = 'ไม่บันทึกก่อนออกเดินทาง (บันทึกกลับถึงโรงเรียนโดยไม่มีบันทึกก่อนออกเดินทาง)';
      await dbRun(env.DB,
        `INSERT INTO driver_missed_returns
         (id, missed_type, driver_id, driver_name, car_id, queue_id, departure_record_id, departure_datetime,
          detected_at, detected_by_driver_id, detected_by_driver_name, departure_mileage, next_mileage,
          destination, notes, created_at)
         VALUES (?, 'missed_departure', ?, ?, ?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?)`,
        [mdId, body.driver_id || null, incomingDriverName, body.car_id,
         body.queue_id || null, body.datetime || ts,
         body.datetime || ts, body.driver_id || null, incomingDriverName,
         body.mileage || null, body.destination || null, mdNote, ts]
      );
      missedReturnLogged = { id: mdId, type: 'missed_departure', prev_driver_name: incomingDriverName, departure_datetime: body.datetime || ts };

      // แจ้งเตือนเฉพาะผู้บริหาร/หัวหน้างาน/รองหัวหน้างาน/แอดมิน (ห้ามแจ้งเตือนไปยังพนักงานขับรถ)
      try {
        const carRow = await dbFirst(env.DB, 'SELECT license_plate FROM cars WHERE id = ?', [body.car_id]);
        const plate = (carRow && carRow.license_plate) || body.car_id;
        const retDateStr = (body.datetime || ts).substr(0, 10);
        const reviewers = await dbAll(env.DB,
          `SELECT id FROM users WHERE role IN ('admin','super_admin','vehicle','deputy_vehicle','executive','manager') AND active = 1`,
          []
        );
        for (const rev of reviewers) {
          await createNotification(env.DB, rev.id, 'missed_departure',
            '⚠️ สถิติไม่บันทึกก่อนออกเดินทาง',
            `${incomingDriverName} ไม่ได้บันทึกก่อนออกเดินทาง รถทะเบียน ${plate} (วันที่ ${retDateStr})`
          );
        }
      } catch {}
    }

    // Upload odometer image to R2 if provided
    let odometerImagePath = null;
    if (body.odometer_image_base64 && body.odometer_image_mime) {
      odometerImagePath = await uploadToR2(
        env,
        body.odometer_image_base64,
        body.odometer_image_name || 'odometer.jpg',
        'ODOMETER',
        body.odometer_image_mime
      );
    }

    // ── Silent OCR Cross-Check: เทียบเลขไมล์ที่คนขับกรอกกับตัวเลขที่ AI อ่านจากภาพหน้าปัด ──
    const ocrMilNum = (body.ocr_mileage !== undefined && body.ocr_mileage !== null && String(body.ocr_mileage).trim() !== '')
      ? parseInt(String(body.ocr_mileage).replace(/\D/g, ''), 10) : null;
    const ocrConf = body.ocr_confidence || null;
    const mileageMismatch = (cleanMileage !== null && ocrMilNum && !isNaN(ocrMilNum) &&
      (ocrConf === 'high' || ocrConf === 'medium') && Math.abs(cleanMileage - ocrMilNum) > 5) ? 1 : 0;

    await dbRun(env.DB,
      `INSERT INTO usage_records (id, car_id, driver_id, record_type, datetime, mileage, location, notes, queue_id, data_quality, requester_name, record_source, purpose, destination, driver_name_manual, passengers, odometer_image, lat, lng, ocr_mileage, ocr_confidence, mileage_mismatch, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'normal', ?, 'qr_manual', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, body.car_id, body.driver_id || null, body.record_type,
       body.datetime || ts, body.mileage || null,
       body.location || '', body.notes || '', body.queue_id || null,
       body.requester_name || null,
       body.purpose || null, body.destination || null, body.driver_name_manual || null,
       body.passengers || null, odometerImagePath,
       body.lat || null, body.lng || null,
       (ocrMilNum && !isNaN(ocrMilNum)) ? ocrMilNum : null, ocrConf, mileageMismatch, ts]
    );

    // แจ้งเตือนแอดมิน/หัวหน้างาน/ผู้บริหาร เมื่อเลขไมล์ที่กรอกไม่ตรงกับภาพหน้าปัด
    if (mileageMismatch === 1) {
      try {
        const carRowM = await dbFirst(env.DB, 'SELECT license_plate FROM cars WHERE id = ?', [body.car_id]);
        const plateM = (carRowM && carRowM.license_plate) || body.car_id;
        const reviewersM = await dbAll(env.DB,
          `SELECT id FROM users WHERE role IN ('admin','super_admin','vehicle','deputy_vehicle','executive','manager') AND active = 1`,
          []
        );
        for (const rev of reviewersM) {
          await createNotification(env.DB, rev.id, 'mileage_mismatch',
            '⚠️ เลขไมล์ไม่ตรงกับภาพหน้าปัด',
            `รถทะเบียน ${plateM} โดย ${incomingDriverName}: กรอก ${cleanMileage.toLocaleString('th-TH')} กม. แต่ภาพหน้าปัดอ่านได้ ${ocrMilNum.toLocaleString('th-TH')} กม.`
          );
        }
      } catch {}
    }

    // ── ตรวจจับ "การใช้รถโดยไม่บันทึกข้อมูล" เมื่อไมล์ออกรอบนี้สูงกว่าไมล์กลับรอบก่อน >= เกณฑ์ (เฉพาะเมื่อรอบก่อนปิดด้วย return แล้ว ไม่ใช่ open departure) ──
    let unrecordedGapLogged = null;
    if (body.record_type === 'departure' && cleanMileage !== null && !openPrevDep) {
      try {
        const thRow = await dbFirst(env.DB, "SELECT value FROM system_settings WHERE key = 'mileage_gap_alert_km'", []);
        const gapThresholdKm = Math.max(1, parseInt(thRow?.value || '2', 10) || 2);
        const prevRet = await dbFirst(env.DB,
          `SELECT ur.id, ur.datetime, ur.mileage, ur.driver_id, ur.driver_name_manual, ur.odometer_image,
                  COALESCE(d.name, ur.driver_name_manual, 'ไม่ระบุ') AS prev_driver_name
           FROM usage_records ur
           LEFT JOIN drivers d ON ur.driver_id = d.id
           WHERE ur.car_id = ? AND ur.record_type = 'return' AND ur.id != ?
             AND ur.mileage IS NOT NULL AND ur.mileage > 0
             AND COALESCE(ur.data_quality, 'normal') != 'gap_record'
           ORDER BY ur.datetime DESC LIMIT 1`,
          [body.car_id, id]
        );
        if (prevRet && prevRet.mileage && (cleanMileage - prevRet.mileage) >= gapThresholdKm) {
          const gapKm = cleanMileage - prevRet.mileage;
          const gapId = generateUUID();
          await dbRun(env.DB,
            `INSERT INTO unrecorded_usage_gaps
             (id, car_id, prev_record_id, prev_return_datetime, prev_return_mileage, prev_driver_id, prev_driver_name, prev_odometer_image,
              next_record_id, next_departure_datetime, next_departure_mileage, next_driver_id, next_driver_name, next_odometer_image,
              gap_km, threshold_km, status, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?)`,
            [gapId, body.car_id, prevRet.id, prevRet.datetime || null, prevRet.mileage,
             prevRet.driver_id || null, prevRet.prev_driver_name, prevRet.odometer_image || null,
             id, body.datetime || ts, cleanMileage,
             body.driver_id || null, incomingDriverName, odometerImagePath,
             gapKm, gapThresholdKm, ts]
          );
          unrecordedGapLogged = { id: gapId, gap_km: gapKm, threshold_km: gapThresholdKm };
          const carRowG = await dbFirst(env.DB, 'SELECT license_plate FROM cars WHERE id = ?', [body.car_id]);
          const plateG = (carRowG && carRowG.license_plate) || body.car_id;
          const reviewersG = await dbAll(env.DB,
            `SELECT id FROM users WHERE role IN ('admin','super_admin','vehicle','deputy_vehicle','executive','manager') AND active = 1`,
            []
          );
          for (const rev of reviewersG) {
            await createNotification(env.DB, rev.id, 'unrecorded_usage_gap',
              '🚨 พบการใช้รถโดยไม่บันทึกข้อมูล',
              `รถทะเบียน ${plateG}: เลขไมล์กระโดด ${gapKm.toLocaleString('th-TH')} กม. (กลับรอบก่อน ${Number(prevRet.mileage).toLocaleString('th-TH')} → ออกรอบนี้ ${cleanMileage.toLocaleString('th-TH')} กม.)`
            );
          }
        }
      } catch {}
    }
    // Update car mileage if provided
    if (body.mileage && body.mileage > 0) {
      await dbRun(env.DB,
        'UPDATE cars SET current_mileage = ? WHERE id = ? AND (current_mileage IS NULL OR current_mileage < ?)',
        [body.mileage, body.car_id, body.mileage]
      );
    }

    // Auto-heal: detect and fix missing records
    const healed = await autoHeal(env.DB, { id, car_id: body.car_id, driver_id: body.driver_id || null, record_type: body.record_type, datetime: body.datetime || ts, mileage: body.mileage || null, queue_id: body.queue_id || null }, env);

    // ── helper: resolve driver_id จาก body หรือ driver_name_manual ──────────
    async function resolveDriverId(driverId, driverNameManual) {
      if (driverId) return driverId;
      if (!driverNameManual) return null;
      const row = await dbFirst(env.DB,
        `SELECT id FROM drivers WHERE name = ? AND status = 'active' LIMIT 1`,
        [driverNameManual]);
      return row ? row.id : null;
    }

    // ── helper: สร้าง queue อัตโนมัติ ────────────────────────────────────────
    async function autoCreateQueue(queueId, qDate, qTimeStart, qTimeEnd, qStatus, driverId, mission, destination, note) {
      await dbRun(env.DB,
        `INSERT INTO queue (id, date, time_start, time_end, car_id, driver_id,
           mission, destination, status, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        [queueId, qDate, qTimeStart, qTimeEnd, body.car_id, driverId,
         mission, destination, qStatus, note, ts, ts]
      );
    }

    // Auto-complete queue เมื่อสแกนกลับ
    let queueCompleted = false;
    let autoCreatedQueueId = null;

    if (body.record_type === 'return') {
      let linkedQueueId = null;
      const scanDate = (body.datetime || ts).substr(0, 10);
      // หา queue ที่ผูกอยู่: ถ้ามี queue_id ตรงๆ ใช้เลย, ถ้าไม่มีให้ค้นจาก car_id ที่กำลัง ongoing หรือมีคิวของวันนี้/ก่อนหน้า (ห้ามปิดคิวอนาคตล่วงหน้า!)
      let targetQueueId = body.queue_id || null;
      if (!targetQueueId) {
        const openQ = await dbFirst(env.DB,
          `SELECT id FROM queue
           WHERE car_id = ?
             AND (
               status IN ('ongoing', 'in_progress')
               OR (status IN ('scheduled', 'approved') AND date <= ?)
             )
           ORDER BY CASE WHEN status IN ('ongoing', 'in_progress') THEN 0 ELSE 1 END,
                    date DESC, time_start DESC LIMIT 1`,
          [body.car_id, scanDate]
        );
        if (openQ) targetQueueId = openQ.id;
      }
      if (targetQueueId) {
        // อัปเดต time_end ด้วยเวลาจริงที่กลับ
        const retTime = (body.datetime || ts).length >= 16 ? (body.datetime || ts).substr(11, 5) : '00:00';
        await dbRun(env.DB,
          `UPDATE queue SET status = 'completed', time_end = ?, updated_at = ?
           WHERE id = ? AND status IN ('ongoing', 'scheduled', 'in_progress', 'approved')`,
          [retTime, ts, targetQueueId]
        );
        // ผูก return record กับ queue
        await dbRun(env.DB, 'UPDATE usage_records SET queue_id = ? WHERE id = ?', [targetQueueId, id]);
        queueCompleted = true;
      } else {
        // ไม่มี open queue — หา departure record ล่าสุดของรถที่ยังไม่มี return
        const depRecord = await dbFirst(env.DB,
          `SELECT ur.id, ur.driver_id, ur.driver_name_manual, ur.datetime,
                  ur.destination, ur.purpose, ur.queue_id
           FROM usage_records ur
           WHERE ur.car_id = ? AND ur.record_type = 'departure'
             AND NOT EXISTS (
               SELECT 1 FROM usage_records r2
               WHERE r2.car_id = ur.car_id AND r2.record_type = 'return'
                 AND r2.datetime > ur.datetime
             )
           ORDER BY ur.datetime DESC LIMIT 1`,
          [body.car_id]
        );
        if (depRecord) {
          linkedQueueId = depRecord.queue_id;
          if (!linkedQueueId) {
            // สร้าง queue ย้อนหลังจาก departure record
            const driverId = await resolveDriverId(depRecord.driver_id, depRecord.driver_name_manual);
            if (driverId) {
              const newQueueId = generateUUID();
              const depDate = depRecord.datetime.substr(0, 10);
              const depTime = depRecord.datetime.length >= 16 ? depRecord.datetime.substr(11, 5) : '00:00';
              const retTime = (body.datetime || ts).length >= 16 ? (body.datetime || ts).substr(11, 5) : '00:00';
              await autoCreateQueue(newQueueId, depDate, depTime, retTime, 'completed',
                driverId,
                depRecord.purpose || 'บันทึกผ่าน QR',
                depRecord.destination || '',
                'สร้างอัตโนมัติจากการสแกน QR (ย้อนหลัง)'
              );
              await dbRun(env.DB, 'UPDATE usage_records SET queue_id = ? WHERE id = ?', [newQueueId, depRecord.id]);
              linkedQueueId = newQueueId;
              autoCreatedQueueId = newQueueId;
            }
          } else {
            // departure มี queue แล้ว — complete มัน
            const retTime = (body.datetime || ts).length >= 16 ? (body.datetime || ts).substr(11, 5) : '00:00';
            await dbRun(env.DB,
              `UPDATE queue SET status = 'completed', time_end = ?, updated_at = ?
               WHERE id = ? AND status IN ('ongoing', 'scheduled', 'in_progress', 'approved')`,
              [retTime, ts, linkedQueueId]
            );
          }
          if (linkedQueueId) {
            await dbRun(env.DB, 'UPDATE usage_records SET queue_id = ? WHERE id = ?', [linkedQueueId, id]);
            queueCompleted = true;
          }
        }
      }
      if (queueCompleted) {
        let finalQueueId = targetQueueId || linkedQueueId;
        if (finalQueueId) {
          const qRow = await dbFirst(env.DB, 'SELECT requester_id, requested_by, destination, date FROM queue WHERE id = ?', [finalQueueId]);
          if (qRow && qRow.requester_id) {
            const surveyUrl = `${url.origin}/qr-survey.html?queue_id=${finalQueueId}`;
            await createNotification(env.DB, qRow.requester_id, 'survey', `เดินทางเสร็จสิ้น โปรดประเมินคนขับ`,
              `การเดินทางวันที่ ${qRow.date} ไป${qRow.destination || ''} เสร็จสิ้นแล้ว โปรดให้คะแนนและประเมินพนักงานขับรถได้ที่นี่: ${surveyUrl}`);
          }
        }
      }
    }

    // Auto-set queue status = 'ongoing' เมื่อสแกนออก (ถ้ายังเป็น scheduled)
    // หรือสร้าง queue ใหม่อัตโนมัติถ้าไม่มีคิวเลย
    if (body.record_type === 'departure') {
      const scanDate = (body.datetime || ts).substr(0, 10);
      let targetQueueId = body.queue_id || null;
      if (!targetQueueId) {
        const schedQ = await dbFirst(env.DB,
          `SELECT id FROM queue
           WHERE car_id = ? AND status IN ('scheduled', 'approved', 'pending')
             AND date <= ? AND COALESCE(return_date, date) >= ?
           ORDER BY date ASC, time_start ASC LIMIT 1`,
          [body.car_id, scanDate, scanDate]
        );
        if (schedQ) targetQueueId = schedQ.id;
      }
      if (targetQueueId) {
        await dbRun(env.DB,
          `UPDATE queue SET status = 'ongoing', updated_at = ? WHERE id = ? AND status IN ('scheduled', 'approved', 'pending')`,
          [ts, targetQueueId]
        );
        // ผูก departure record กับ queue ที่มีอยู่
        await dbRun(env.DB, 'UPDATE usage_records SET queue_id = ? WHERE id = ?', [targetQueueId, id]);
      } else {
        // ไม่มี queue เลย — สร้างใหม่อัตโนมัติ
        const driverId = await resolveDriverId(body.driver_id, body.driver_name_manual);
        if (driverId) {
          const newQueueId = generateUUID();
          const depDatetime = body.datetime || ts;
          const depDate = depDatetime.substr(0, 10);
          const depTime = depDatetime.length >= 16 ? depDatetime.substr(11, 5) : '00:00';
          await autoCreateQueue(newQueueId, depDate, depTime, depTime, 'ongoing',
            driverId,
            body.purpose || body.mission || 'บันทึกผ่าน QR',
            body.destination || '',
            'สร้างอัตโนมัติจากการสแกน QR'
          );
          await dbRun(env.DB, 'UPDATE usage_records SET queue_id = ? WHERE id = ?', [newQueueId, id]);
          autoCreatedQueueId = newQueueId;
        }
      }
    }

    // ── ตรวจสอบเงื่อนไข "การใช้รถโดยไม่ขออนุญาต" ผูกกับระบบขอใช้รถและการอนุมัติคิว ──
    let isUnauthorized = 0;
    let unauthorizedReason = null;
    if (body.record_type === 'departure' || body.record_type === 'return') {
      const linkedRec = await dbFirst(env.DB, 'SELECT queue_id FROM usage_records WHERE id = ?', [id]);
      const finalQId = (linkedRec && linkedRec.queue_id) || body.queue_id || null;
      if (!finalQId || (autoCreatedQueueId && finalQId === autoCreatedQueueId)) {
        isUnauthorized = 1;
        unauthorizedReason = 'มีการใช้รถโดยไม่ขออนุญาต (ไม่พบคิวจัดรถที่ผ่านการขอใช้รถและอนุมัติในระบบ)';
      } else {
        const vrRow = await dbFirst(env.DB,
          `SELECT id, status, request_no FROM vehicle_requests WHERE assigned_queue_id = ? LIMIT 1`,
          [finalQId]
        );
        if (!vrRow) {
          isUnauthorized = 1;
          unauthorizedReason = 'มีการใช้รถโดยไม่ขออนุญาต (ไม่พบคำขอใช้รถที่ได้รับการอนุมัติในระบบ)';
        } else if (vrRow.status !== 'approved') {
          isUnauthorized = 1;
          unauthorizedReason = 'คำขอใช้รถยังไม่ได้รับการอนุมัติ (' + (vrRow.request_no || vrRow.status) + ')';
        }
      }
      await dbRun(env.DB,
        'UPDATE usage_records SET is_unauthorized = ?, unauthorized_reason = ? WHERE id = ?',
        [isUnauthorized, unauthorizedReason, id]
      );

      // แจ้งเตือนผู้บริหารและหัวหน้างานยานพาหนะทันทีเมื่อพบการใช้รถโดยไม่ขออนุญาต
      if (isUnauthorized === 1 && body.record_type === 'departure') {
        try {
          const carRow = await dbFirst(env.DB, 'SELECT license_plate FROM cars WHERE id = ?', [body.car_id]);
          const drvRow = body.driver_id ? await dbFirst(env.DB, 'SELECT name FROM drivers WHERE id = ?', [body.driver_id]) : null;
          const actorName = (drvRow && drvRow.name) || body.driver_name_manual || 'ไม่ระบุชื่อ';
          const plate = (carRow && carRow.license_plate) || body.car_id;
          const scanDateStr = (body.datetime || ts).substr(0, 10);
          const admins = await dbAll(env.DB,
            `SELECT id FROM users WHERE role IN ('admin','super_admin','vehicle','deputy_vehicle','executive','manager') AND active = 1`,
            []
          );
          for (const adm of admins) {
            await createNotification(
              env.DB,
              adm.id,
              'unauthorized_usage',
              '🚨 แจ้งเตือนการใช้รถโดยไม่ขออนุญาต',
              `รถทะเบียน ${plate} ถูกใช้งานโดย ${actorName} วันที่ ${scanDateStr} — ${unauthorizedReason}`
            );
          }
        } catch {}
      }
    }

    await notifyTelegramDriverUsage(env, { ...body, datetime: body.datetime || ts }, null);

    return success({
      id,
      message: 'บันทึกการใช้งานเรียบร้อย',
      auto_healed: healed,
      queue_completed: queueCompleted,
      auto_queue_id: autoCreatedQueueId,
      is_unauthorized: isUnauthorized,
      unauthorized_reason: unauthorizedReason,
      missed_return_logged: missedReturnLogged
    }, 201);
  }

    // PUBLIC — ดึงข้อมูลคิวที่เตรียมไว้สำหรับ pre-fill หน้า QR (ไม่ต้อง login)
  if (path === '/api/usage/queue-prefill' && method === 'GET') {
    const carId = url.searchParams.get('car_id');
    const date = url.searchParams.get('date') || now().substr(0, 10);
    if (!carId) return error('กรุณาระบุ car_id');
    const queue = await dbFirst(env.DB,
      `SELECT q.id, q.destination, q.mission, q.departure_time, q.time_start,
              q.passengers, q.driver_id,
              COALESCE(u.display_name, q.requested_by) AS requested_by,
              d.name AS driver_name
       FROM queue q
       LEFT JOIN users u ON q.requester_id = u.id
       LEFT JOIN drivers d ON q.driver_id = d.id
       WHERE q.car_id = ? AND (q.date = ? OR (q.date <= ? AND COALESCE(q.return_date, q.date) >= ?))
         AND q.status IN ('scheduled', 'ongoing', 'in_progress', 'approved')
       ORDER BY q.date ASC, q.time_start ASC LIMIT 1`,
      [carId, date, date, date]
    );
    return success(queue || null);
  }

  // PUBLIC — ดึงสถานะล่าสุดของรถ (ใช้โดยหน้า QR ไม่ต้อง login)
  if (path === '/api/usage/latest-status' && method === 'GET') {
    const car_id = url.searchParams.get('car_id');
    if (!car_id) return error('กรุณาระบุ car_id');
    const lastRecord = await dbFirst(env.DB,
      `SELECT ur.id, ur.record_type, ur.datetime, ur.mileage, ur.driver_id, ur.driver_name_manual,
              ur.queue_id, ur.destination, COALESCE(d.name, ur.driver_name_manual) AS last_driver_name
       FROM usage_records ur
       LEFT JOIN drivers d ON ur.driver_id = d.id
       WHERE ur.car_id = ? AND ur.record_type IN ('departure', 'return') AND COALESCE(ur.data_quality, 'normal') != 'gap_record'
       ORDER BY ur.datetime DESC LIMIT 1`,
      [car_id]
    );
    if (!lastRecord) return success({ status: 'unknown', mileage: null, datetime: null, last_driver_id: null, last_driver_name: null });
    return success({
      status: lastRecord.record_type === 'departure' ? 'out' : 'in',
      last_record_type: lastRecord.record_type,
      last_record_id: lastRecord.id,
      last_queue_id: lastRecord.queue_id || null,
      last_driver_id: lastRecord.driver_id || null,
      last_driver_name: lastRecord.last_driver_name || null,
      last_destination: lastRecord.destination || null,
      mileage: lastRecord.mileage,
      datetime: lastRecord.datetime
    });
  }

  // AUTH — รายงานสถิติการใช้รถโดยไม่บันทึกข้อมูล (Gap) + เลขไมล์ไม่ตรงภาพ (สำหรับหัวหน้า/รองฯ/ผอ./แอดมิน)
  if (path === '/api/usage/audit-alerts' && method === 'GET') {
    const authUser = env.user || await getAuthUser(request, env.DB);
    if (!authUser) return error('Unauthorized', 401);
    if (!['admin', 'super_admin', 'vehicle', 'executive', 'manager'].includes(authUser.role)) {
      return error('ไม่มีสิทธิ์เข้าถึงข้อมูลตรวจสอบนี้', 403);
    }
    await ensureOdometerAuditSchema(env.DB);
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const carFilter = url.searchParams.get('car_id');

    const thRow = await dbFirst(env.DB, "SELECT value FROM system_settings WHERE key = 'mileage_gap_alert_km'", []);
    const thresholdKm = Math.max(1, parseInt(thRow?.value || '2', 10) || 2);

    const gWhere = [], gParams = [];
    if (dateFrom) { gWhere.push('substr(g.next_departure_datetime, 1, 10) >= ?'); gParams.push(dateFrom); }
    if (dateTo) { gWhere.push('substr(g.next_departure_datetime, 1, 10) <= ?'); gParams.push(dateTo); }
    if (carFilter) { gWhere.push('g.car_id = ?'); gParams.push(carFilter); }

    const unrecordedGaps = await dbAll(env.DB,
      `SELECT g.*, c.license_plate, c.brand, c.model
       FROM unrecorded_usage_gaps g
       LEFT JOIN cars c ON g.car_id = c.id
       ${gWhere.length ? 'WHERE ' + gWhere.join(' AND ') : ''}
       ORDER BY g.next_departure_datetime DESC LIMIT 500`,
      gParams
    );

    const mWhere = ['COALESCE(ur.mileage_mismatch, 0) = 1'], mParams = [];
    if (dateFrom) { mWhere.push('substr(ur.datetime, 1, 10) >= ?'); mParams.push(dateFrom); }
    if (dateTo) { mWhere.push('substr(ur.datetime, 1, 10) <= ?'); mParams.push(dateTo); }
    if (carFilter) { mWhere.push('ur.car_id = ?'); mParams.push(carFilter); }

    const mileageMismatches = await dbAll(env.DB,
      `SELECT ur.id, ur.car_id, ur.record_type, ur.datetime, ur.mileage, ur.ocr_mileage, ur.ocr_confidence,
              ur.odometer_image, ur.destination, COALESCE(d.name, ur.driver_name_manual, 'ไม่ระบุ') AS driver_name,
              c.license_plate, c.brand, c.model
       FROM usage_records ur
       LEFT JOIN cars c ON ur.car_id = c.id
       LEFT JOIN drivers d ON ur.driver_id = d.id
       WHERE ${mWhere.join(' AND ')}
       ORDER BY ur.datetime DESC LIMIT 500`,
      mParams
    );

    const totalGapKm = unrecordedGaps.reduce((s, r) => s + (Number(r.gap_km) || 0), 0);
    return success({
      threshold_km: thresholdKm,
      summary: {
        total_gaps: unrecordedGaps.length,
        total_gap_km: totalGapKm,
        total_mismatches: mileageMismatches.length
      },
      unrecorded_gaps: unrecordedGaps,
      mileage_mismatches: mileageMismatches
    });
  }

  // AUTH — สถิติและรายละเอียดการไม่บันทึกกลับมาจากเดินทาง (คนขับดูของตนเอง / แอดมิน-หัวหน้างาน-ผู้บริหารดูทั้งหมด)
  if (path === '/api/usage/missed-returns' && method === 'GET') {
    const authUser = env.user || await getAuthUser(request, env.DB);
    if (!authUser) return error('Unauthorized', 401);
    await ensureMissedReturnsTable(env.DB);
    const isReviewer = ['admin', 'super_admin', 'vehicle', 'executive', 'manager'].includes(authUser.role);
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const filterDriverId = url.searchParams.get('driver_id');

    const where = [];
    const params = [];
    if (!isReviewer) {
      const myDriverId = authUser.driver_id || authUser.id;
      where.push('(mr.driver_id = ? OR mr.driver_name = ?)');
      params.push(myDriverId, authUser.display_name || authUser.full_name || '');
    } else if (filterDriverId) {
      where.push('mr.driver_id = ?');
      params.push(filterDriverId);
    }
    if (dateFrom) { where.push('substr(mr.departure_datetime, 1, 10) >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('substr(mr.departure_datetime, 1, 10) <= ?'); params.push(dateTo); }

    const records = await dbAll(env.DB,
      `SELECT mr.*, c.license_plate, c.brand, c.model
       FROM driver_missed_returns mr
       LEFT JOIN cars c ON mr.car_id = c.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY mr.detected_at DESC LIMIT 500`,
      params
    );

    const byDriverMap = {};
    let missedReturnTotal = 0;
    let missedDepartureTotal = 0;
    for (const r of records) {
      const mType = r.missed_type || 'missed_return';
      if (mType === 'missed_departure') missedDepartureTotal++;
      else missedReturnTotal++;
      const key = r.driver_id || r.driver_name || 'unknown';
      if (!byDriverMap[key]) {
        byDriverMap[key] = {
          driver_id: r.driver_id,
          driver_name: r.driver_name || 'ไม่ระบุชื่อ',
          missed_return: 0,
          missed_departure: 0,
          count: 0,
          last_missed_at: r.detected_at
        };
      }
      if (mType === 'missed_departure') byDriverMap[key].missed_departure++;
      else byDriverMap[key].missed_return++;
      byDriverMap[key].count++;
    }
    const by_driver = Object.values(byDriverMap).sort((a, b) => b.count - a.count);
    return success({
      total: records.length,
      missed_return_total: missedReturnTotal,
      missed_departure_total: missedDepartureTotal,
      by_driver,
      records
    });
  }

  // PUBLIC — ดึงรายการรถที่ยังออกอยู่ (last record = departure, ไม่มี return ตามหลัง)
  // ใช้โดย dashboard ต้อง login (user required)
  if (path === '/api/usage/cars-out' && method === 'GET') {
    if (!env.user) return error('Unauthorized', 401);
    const rows = await dbAll(env.DB,
      `WITH latest_per_car AS (
         SELECT car_id, MAX(datetime) AS max_dt
         FROM usage_records
         WHERE data_quality NOT IN ('gap_record', 'auto_departure')
         GROUP BY car_id
       )
       SELECT ur.car_id, ur.datetime AS last_departure, ur.driver_id,
              ur.driver_name_manual, ur.queue_id, ur.destination,
              c.license_plate, c.brand, c.model,
              COALESCE(d.name, ur.driver_name_manual) AS driver_name
       FROM latest_per_car lpc
       JOIN usage_records ur ON ur.car_id = lpc.car_id AND ur.datetime = lpc.max_dt
       JOIN cars c ON ur.car_id = c.id
       LEFT JOIN drivers d ON ur.driver_id = d.id
       WHERE ur.record_type = 'departure'
       ORDER BY ur.datetime ASC`,
      []
    );
    return success(rows);
  }

  if (!user) return error('Unauthorized', 401);

  // --- GET /api/usage ---
  if (path === '/api/usage' && method === 'GET') {
    if (user.role !== 'driver') {
      try { requirePermission(user, 'usage', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    }
    const carId = url.searchParams.get('car_id');
    const recordType = url.searchParams.get('record_type');
    const dateFrom = url.searchParams.get('date_from');
    const dateTo = url.searchParams.get('date_to');
    const queueId = url.searchParams.get('queue_id');
    const dataQuality = url.searchParams.get('data_quality');
    const driverId = url.searchParams.get('driver_id');
    const where = [];
    const params = [];
    if (carId) { where.push('ur.car_id = ?'); params.push(carId); }
    if (recordType) { where.push('ur.record_type = ?'); params.push(recordType); }
    if (dateFrom) { where.push('ur.datetime >= ?'); params.push(dateFrom); }
    if (dateTo) { where.push('ur.datetime <= ?'); params.push(dateTo + ' 23:59:59'); }
    if (queueId) { where.push('ur.queue_id = ?'); params.push(queueId); }
    if (dataQuality) { where.push('ur.data_quality = ?'); params.push(dataQuality); }
    if (user.role === 'driver' && user.driver_id) {
      where.push('ur.driver_id = ?');
      params.push(user.driver_id);
    } else if (driverId) {
      where.push('ur.driver_id = ?');
      params.push(driverId);
    }
    const rows = await dbAll(env.DB,
      `SELECT ur.*, c.license_plate, c.brand, COALESCE(d.name, ur.driver_name_manual) AS driver_name
       FROM usage_records ur
       LEFT JOIN cars c ON ur.car_id = c.id
       LEFT JOIN drivers d ON ur.driver_id = d.id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY ur.datetime DESC LIMIT 500`,
      params
    );
    return success(rows);
  }

  // --- GET /api/usage/:id ---
  if (path.match(/^\/api\/usage\/[^/]+$/) && !path.endsWith('/summary') && !path.endsWith('/batch-heal') && !path.endsWith('/backfill-queues') && method === 'GET') {
    try { requirePermission(user, 'usage', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = extractParam(path, '/api/usage/');
    const row = await dbFirst(env.DB,
      `SELECT ur.*, c.license_plate, c.brand, COALESCE(d.name, ur.driver_name_manual) AS driver_name
       FROM usage_records ur
       LEFT JOIN cars c ON ur.car_id = c.id
       LEFT JOIN drivers d ON ur.driver_id = d.id
       WHERE ur.id = ?`, [id]);
    if (!row) return error('ไม่พบข้อมูล', 404);
    return success(row);
  }

  // --- POST /api/usage ---
  if (path === '/api/usage' && method === 'POST') {
    try { requirePermission(user, 'usage', 'create'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const body = await parseBody(request);
    if (!body?.car_id || !body?.record_type) return error('กรุณาระบุยานพาหนะและประเภทการบันทึก');

    if (body.mileage !== undefined && body.mileage !== null && body.mileage < 0) {
      return error('เลขไมล์ต้องเป็นค่าบวก');
    }

    const id = generateUUID();
    const ts = now();

    // Upload odometer image to R2 if provided
    let odometerImagePathAuth = null;
    if (body.odometer_image_base64 && body.odometer_image_mime) {
      odometerImagePathAuth = await uploadToR2(
        env,
        body.odometer_image_base64,
        body.odometer_image_name || 'odometer.jpg',
        'ODOMETER',
        body.odometer_image_mime
      );
    }

    await dbRun(env.DB,
      `INSERT INTO usage_records (id, car_id, driver_id, record_type, datetime, mileage, location, notes, queue_id, data_quality, requester_name, record_source, purpose, destination, driver_name_manual, passengers, odometer_image, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'normal', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, body.car_id, body.driver_id || null, body.record_type,
       body.datetime || ts, body.mileage || null,
       body.location || '', body.notes || '', body.queue_id || null,
       body.requester_name || null,
       body.record_source || 'qr_logged_in',
       body.purpose || null, body.destination || null, body.driver_name_manual || null,
       body.passengers || null, odometerImagePathAuth, ts]
    );
    if (body.mileage && body.mileage > 0) {
      await dbRun(env.DB,
        'UPDATE cars SET current_mileage = ? WHERE id = ? AND (current_mileage IS NULL OR current_mileage < ?)',
        [body.mileage, body.car_id, body.mileage]
      );
    }

    const healed = await autoHeal(env.DB, { id, car_id: body.car_id, driver_id: body.driver_id || null, record_type: body.record_type, datetime: body.datetime || ts, mileage: body.mileage || null, queue_id: body.queue_id || null }, env);

    await notifyTelegramDriverUsage(env, { ...body, datetime: body.datetime || ts }, user);

    return success({ id, message: 'บันทึกการใช้งานเรียบร้อย', auto_healed: healed }, 201);
  }

  // --- PUT /api/usage/:id ---
  if (path.match(/^\/api\/usage\/[^/]+$/) && method === 'PUT') {
    try { requirePermission(user, 'usage', 'edit'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = extractParam(path, '/api/usage/');
    const body = await parseBody(request);

    // Fetch old record for audit trail
    const oldRecord = await dbFirst(env.DB, 'SELECT * FROM usage_records WHERE id = ?', [id]);
    if (!oldRecord) return error('ไม่พบข้อมูลบันทึกการใช้งาน', 404);

    const sets = [];
    const params = [];
    const fields = ['car_id','driver_id','record_type','datetime','mileage','location','notes','queue_id','destination','requester_name','purpose','driver_name_manual'];
    for (const f of fields) {
      if (body[f] !== undefined) { sets.push(`${f} = ?`); params.push(body[f]); }
    }
    if (body.correction_note !== undefined) { sets.push('correction_note = ?'); params.push(body.correction_note); }
    sets.push('updated_by = ?'); params.push(user.id || user.user_id || '');
    sets.push('updated_at = ?'); params.push(now());
    if (sets.length <= 2) return error('ไม่มีข้อมูลที่จะอัปเดต');
    params.push(id);
    await dbRun(env.DB, `UPDATE usage_records SET ${sets.join(', ')} WHERE id = ?`, params);

    // Audit log — only if mileage was changed
    if (body.mileage !== undefined && body.mileage !== oldRecord.mileage) {
      const auditId = generateUUID();
      await dbRun(env.DB,
        `INSERT INTO audit_log (id, user_id, username, action, module, entity_id, details, created_at)
         VALUES (?, ?, ?, 'UPDATE', 'usage_records', ?, ?, ?)`,
        [auditId, user.id || '', user.username || '',
         id,
         JSON.stringify({
           field: 'mileage',
           old_value: oldRecord.mileage,
           new_value: body.mileage,
           correction_note: body.correction_note || '',
           car_id: oldRecord.car_id,
           record_type: oldRecord.record_type,
           datetime: oldRecord.datetime
         }),
         now()]
      );
    }

    return success({ message: 'อัปเดตข้อมูลการใช้งานเรียบร้อย' });
  }

  // --- DELETE /api/usage/:id ---
  if (path.match(/^\/api\/usage\/[^/]+$/) && method === 'DELETE') {
    try { requirePermission(user, 'usage', 'delete'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const id = extractParam(path, '/api/usage/');
    await dbRun(env.DB, 'DELETE FROM usage_records WHERE id = ?', [id]);
    return success({ message: 'ลบข้อมูลการใช้งานเรียบร้อย' });
  }

  // --- GET /api/usage/summary ---
  if (path === '/api/usage/summary' && method === 'GET') {
    try { requirePermission(user, 'usage', 'view'); } catch { return error('ไม่มีสิทธิ์', 403); }
    const carId = url.searchParams.get('car_id');
    const month = url.searchParams.get('month');
    const where = [];
    const params = [];
    if (carId) { where.push('car_id = ?'); params.push(carId); }
    if (month) { where.push("datetime LIKE ?"); params.push(month + '%'); }
    const row = await dbFirst(env.DB,
      `SELECT COUNT(*) AS total_records,
       SUM(CASE WHEN record_type = 'departure' THEN 1 ELSE 0 END) AS departures,
       SUM(CASE WHEN record_type = 'return' THEN 1 ELSE 0 END) AS returns,
       SUM(CASE WHEN record_type = 'refuel' THEN 1 ELSE 0 END) AS refuels,
       SUM(CASE WHEN record_type = 'inspection' THEN 1 ELSE 0 END) AS inspections
       FROM usage_records ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`,
      params
    );
    return success(row);
  }

  // --- POST /api/usage/batch-heal ---
  // Scans ALL records per car chronologically, creates missing departure/return
  if (path === '/api/usage/batch-heal' && method === 'POST') {
    try { requirePermission(user, 'admin', 'manage'); } catch { return error('ต้องเป็นผู้ดูแลระบบ', 403); }

    const gapSetting = await dbFirst(env.DB,
      "SELECT value FROM system_settings WHERE key = 'gap_minimum_km'", []);
    const gapMinKm = parseInt(gapSetting?.value || '50');
    const ts = now();

    // Get all cars
    const cars = await dbAll(env.DB, 'SELECT id, license_plate FROM cars', []);
    const summary = { cars_scanned: 0, auto_returns_created: 0, auto_departures_created: 0, gaps_detected: 0, departure_only_resolved: 0, total_healed: 0 };
    const details = [];

    for (const car of cars) {
      summary.cars_scanned++;

      // Get all departure/return records for this car (excluding synthetic gap_record), ordered chronologically
      const records = await dbAll(env.DB,
        `SELECT id, car_id, driver_id, record_type, datetime, mileage, queue_id, data_quality
         FROM usage_records
         WHERE car_id = ? AND record_type IN ('departure','return')
           AND COALESCE(data_quality, 'normal') != 'gap_record'
         ORDER BY datetime ASC, record_type ASC`,
        [car.id]
      );

      if (records.length < 2) {
        // Single record — check if departure_only
        if (records.length === 1 && records[0].record_type === 'departure' && records[0].data_quality === 'departure_only') {
          // Create auto_return with same mileage
          const autoId = generateUUID();
          await dbRun(env.DB,
            `INSERT INTO usage_records (id, car_id, driver_id, record_type, datetime, mileage, location, notes, queue_id, data_quality, auto_notes, is_historical, created_at)
             VALUES (?, ?, ?, 'return', ?, ?, '', '', ?, 'auto_return', ?, 1, ?)`,
            [autoId, car.id, records[0].driver_id,
             records[0].datetime.replace(/\d{2}:\d{2}/, '17:00'),
             records[0].mileage,
             records[0].queue_id,
             'Batch heal: สร้างอัตโนมัติ — ออกเดินทางแต่ไม่มีบันทึกกลับ ' + records[0].datetime.substring(0, 10),
             ts]
          );
          await dbRun(env.DB, "UPDATE usage_records SET data_quality = 'normal' WHERE id = ?", [records[0].id]);
          summary.auto_returns_created++;
          summary.departure_only_resolved++;
          summary.total_healed++;
          details.push({ car: car.license_plate, type: 'auto_return', date: records[0].datetime.substring(0, 10) });
        }
        continue;
      }

      // Walk through records sequentially
      for (let i = 0; i < records.length - 1; i++) {
        const curr = records[i];
        const next = records[i + 1];

        // Case 1: Two consecutive departures → missing return between them
        if (curr.record_type === 'departure' && next.record_type === 'departure') {
          // Check if auto_return already exists between them
          const existing = await dbFirst(env.DB,
            `SELECT id FROM usage_records
             WHERE car_id = ? AND record_type = 'return' AND data_quality IN ('auto_return','normal')
             AND datetime >= ? AND datetime <= ?`,
            [car.id, curr.datetime, next.datetime]
          );
          if (!existing) {
            const autoId = generateUUID();
            const autoMileage = next.mileage || curr.mileage || null;
            await dbRun(env.DB,
              `INSERT INTO usage_records (id, car_id, driver_id, record_type, datetime, mileage, location, notes, queue_id, data_quality, auto_notes, is_historical, created_at)
               VALUES (?, ?, ?, 'return', ?, ?, '', '', ?, 'auto_return', ?, 1, ?)`,
              [autoId, car.id, curr.driver_id,
               next.datetime,
               autoMileage,
               curr.queue_id,
               'Batch heal: ออก ' + curr.datetime.substring(0, 10) + ' แต่ไม่มีบันทึกกลับ → สร้างอัตโนมัติ',
               ts]
            );
            // If it was marked departure_only, change to normal
            if (curr.data_quality === 'departure_only') {
              await dbRun(env.DB, "UPDATE usage_records SET data_quality = 'normal' WHERE id = ?", [curr.id]);
              summary.departure_only_resolved++;
            }
            summary.auto_returns_created++;
            summary.total_healed++;
            details.push({ car: car.license_plate, type: 'auto_return', date: curr.datetime.substring(0, 10) });

            // Gap detection
            if (autoMileage && curr.mileage && (autoMileage - curr.mileage) > gapMinKm) {
              const gap = autoMileage - curr.mileage;
              const existingGap = await dbFirst(env.DB,
                `SELECT id FROM usage_records
                 WHERE car_id = ? AND data_quality = 'gap_record'
                 AND datetime >= ? AND datetime <= ?`,
                [car.id, curr.datetime, next.datetime]
              );
              if (!existingGap) {
                const gapId = generateUUID();
                await dbRun(env.DB,
                  `INSERT INTO usage_records (id, car_id, driver_id, record_type, datetime, mileage, location, notes, data_quality, auto_notes, is_historical, created_at)
                   VALUES (?, ?, ?, 'departure', ?, NULL, '', '', 'gap_record', ?, 1, ?)`,
                  [gapId, car.id, curr.driver_id, curr.datetime,
                   'Batch heal: ช่องว่าง ' + gap + ' กม. (' + curr.datetime.substring(0, 10) + ' → ' + next.datetime.substring(0, 10) + ')',
                   ts]
                );
                summary.gaps_detected++;
                summary.total_healed++;
              }
            }
          }
        }

        // Case 2: Two consecutive returns → missing departure between them
        if (curr.record_type === 'return' && next.record_type === 'return') {
          const existing = await dbFirst(env.DB,
            `SELECT id FROM usage_records
             WHERE car_id = ? AND record_type = 'departure' AND data_quality IN ('auto_departure','normal')
             AND datetime >= ? AND datetime <= ?`,
            [car.id, curr.datetime, next.datetime]
          );
          if (!existing) {
            const autoId = generateUUID();
            const autoMileage = curr.mileage || null;
            await dbRun(env.DB,
              `INSERT INTO usage_records (id, car_id, driver_id, record_type, datetime, mileage, location, notes, queue_id, data_quality, auto_notes, is_historical, created_at)
               VALUES (?, ?, ?, 'departure', ?, ?, '', '', ?, 'auto_departure', ?, 1, ?)`,
              [autoId, car.id, next.driver_id,
               curr.datetime,
               autoMileage,
               next.queue_id,
               'Batch heal: กลับ ' + next.datetime.substring(0, 10) + ' แต่ไม่มีบันทึกออก → สร้างอัตโนมัติ',
               ts]
            );
            summary.auto_departures_created++;
            summary.total_healed++;
            details.push({ car: car.license_plate, type: 'auto_departure', date: next.datetime.substring(0, 10) });
          }
        }
      }

      // Handle the last record — if it's a departure_only
      const lastRec = records[records.length - 1];
      if (lastRec.record_type === 'departure' && lastRec.data_quality === 'departure_only') {
        const existingReturn = await dbFirst(env.DB,
          `SELECT id FROM usage_records
           WHERE car_id = ? AND record_type = 'return'
           AND datetime >= ? AND data_quality IN ('auto_return','normal')`,
          [car.id, lastRec.datetime]
        );
        if (!existingReturn) {
          const autoId = generateUUID();
          await dbRun(env.DB,
            `INSERT INTO usage_records (id, car_id, driver_id, record_type, datetime, mileage, location, notes, queue_id, data_quality, auto_notes, is_historical, created_at)
             VALUES (?, ?, ?, 'return', ?, ?, '', '', ?, 'auto_return', ?, 1, ?)`,
            [autoId, car.id, lastRec.driver_id,
             lastRec.datetime.replace(/\d{2}:\d{2}/, '17:00'),
             lastRec.mileage,
             lastRec.queue_id,
             'Batch heal: ออก ' + lastRec.datetime.substring(0, 10) + ' แต่ไม่มีบันทึกกลับ → สร้างอัตโนมัติ',
             ts]
          );
          await dbRun(env.DB, "UPDATE usage_records SET data_quality = 'normal' WHERE id = ?", [lastRec.id]);
          summary.auto_returns_created++;
          summary.departure_only_resolved++;
          summary.total_healed++;
          details.push({ car: car.license_plate, type: 'auto_return (last)', date: lastRec.datetime.substring(0, 10) });
        }
      }
    }

    // Notify admins
    if (summary.total_healed > 0) {
      await notifyAllAdmins(env.DB, 'data_quality',
        'Batch Auto-Heal เสร็จสิ้น',
        'สแกน ' + summary.cars_scanned + ' คัน — สร้างอัตโนมัติ: กลับ ' + summary.auto_returns_created + ' | ออก ' + summary.auto_departures_created + ' | ช่องว่าง ' + summary.gaps_detected + ' | แก้ departure_only ' + summary.departure_only_resolved
      );
    }

    return success({ summary, details: details.slice(0, 100) });
  }

  // --- POST /api/usage/backfill-queues ---
  // สร้าง queue ย้อนหลังสำหรับ usage_records ที่ไม่มี queue_id (เคยสแกนตรงโดยไม่ผ่านคิว)
  if (path === '/api/usage/backfill-queues' && method === 'POST') {
    try { requirePermission(user, 'admin', 'manage'); } catch { return error('ต้องเป็นผู้ดูแลระบบ', 403); }
    const bfTs = now();
    let created = 0, skipped = 0;
    const details = [];

    // หา departure records ทั้งหมดที่ไม่มี queue_id (จำกัดทีละ batch 30 รายการเพื่อไม่ให้กิน resource เกินกำหนด)
    const depRecords = await dbAll(env.DB,
      `SELECT ur.id, ur.car_id, ur.driver_id, ur.driver_name_manual,
              ur.datetime, ur.destination, ur.purpose, ur.mileage,
              c.license_plate
       FROM usage_records ur
       LEFT JOIN cars c ON ur.car_id = c.id
       WHERE ur.record_type = 'departure' AND ur.queue_id IS NULL
         AND ur.data_quality NOT IN ('gap_record','auto_departure')
       ORDER BY ur.datetime ASC
       LIMIT 30`,
      []
    );

    for (const dep of depRecords) {
      // หา return record ที่ตามหลัง departure นี้ (ต้องยังไม่มี queue_id เพื่อไม่ดึง return ที่ถูกจับคู่ไปแล้ว)
      const retRecord = await dbFirst(env.DB,
        `SELECT id, datetime, queue_id FROM usage_records
         WHERE car_id = ? AND record_type = 'return'
           AND queue_id IS NULL
           AND datetime > ?
           AND NOT EXISTS (
             SELECT 1 FROM usage_records dep2
             WHERE dep2.car_id = ? AND dep2.record_type = 'departure'
               AND dep2.datetime > ? AND dep2.datetime < usage_records.datetime
           )
         ORDER BY datetime ASC LIMIT 1`,
        [dep.car_id, dep.datetime, dep.car_id, dep.datetime]
      );

      // resolve driver_id
      let driverId = dep.driver_id;
      if (!driverId && dep.driver_name_manual) {
        const dr = await dbFirst(env.DB,
          `SELECT id FROM drivers WHERE name = ? AND status = 'active' LIMIT 1`,
          [dep.driver_name_manual]);
        if (dr) driverId = dr.id;
      }

      if (!driverId) { skipped++; continue; }

      const newQueueId = generateUUID();
      const depDate = dep.datetime.substr(0, 10);
      const depTime = dep.datetime.length >= 16 ? dep.datetime.substr(11, 5) : '00:00';

      // idempotency guard: ถ้ามีคิวสำหรับ (รถ+วันที่+เวลาออก) นี้อยู่แล้ว ให้ผูก record เข้าคิวเดิม
      // แทนการสร้างคิวใหม่ (กันการรัน backfill ซ้ำ/ซ้อนแล้วเกิดคิวซ้ำแบบครึ่งๆ)
      const existingQ = await dbFirst(env.DB,
        `SELECT id FROM queue WHERE car_id = ? AND date = ? AND time_start = ? LIMIT 1`,
        [dep.car_id, depDate, depTime]);
      if (existingQ) {
        await dbRun(env.DB, 'UPDATE usage_records SET queue_id = ? WHERE id = ?', [existingQ.id, dep.id]);
        if (retRecord && !retRecord.queue_id) {
          await dbRun(env.DB, 'UPDATE usage_records SET queue_id = ? WHERE id = ?', [existingQ.id, retRecord.id]);
        }
        skipped++;
        continue;
      }

      const retTime = retRecord ? (retRecord.datetime.length >= 16 ? retRecord.datetime.substr(11, 5) : '00:00') : depTime;
      const qStatus = retRecord ? 'completed' : 'ongoing';
      const bfNote = retRecord
        ? 'สร้างอัตโนมัติจากการสแกน QR (ก่อนออกเดินทาง + กลับมาจากเดินทาง)'
        : 'สร้างอัตโนมัติจากการสแกน QR (เฉพาะก่อนออกเดินทาง ยังไม่สแกนกลับ)';

      await dbRun(env.DB,
        `INSERT INTO queue (id, date, time_start, time_end, car_id, driver_id,
           mission, destination, status, notes, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)`,
        [newQueueId, depDate, depTime, retTime, dep.car_id, driverId,
         dep.purpose || 'บันทึกผ่าน QR', dep.destination || '',
         qStatus, bfNote, bfTs, bfTs]
      );
      await dbRun(env.DB, 'UPDATE usage_records SET queue_id = ? WHERE id = ?', [newQueueId, dep.id]);
      if (retRecord && !retRecord.queue_id) {
        await dbRun(env.DB, 'UPDATE usage_records SET queue_id = ? WHERE id = ?', [newQueueId, retRecord.id]);
      }

      created++;
      details.push({ plate: dep.license_plate, date: depDate, status: qStatus });
    }

    return success({ created, skipped, details: details.slice(0, 200) });
  }

  return error('Not Found', 404);
  } catch (e) {
    console.error('API Error:', e);
    return error(e.message || 'Internal Server Error', 500);
  }
}