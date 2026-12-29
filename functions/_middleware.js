import { error, dbFirst, dbRun, setCurrentClientIp } from './_helpers.js';

const PUBLIC_PATHS = [
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/check-identity',
  '/api/auth/forgot-password',
  '/api/auth/verify-reset-identity',
  '/api/auth/reset-password',
  '/api/setup',
  '/api/check/daily',           // QR ตรวจสภาพ+แจ้งซ่อม
  '/api/usage/record',          // QR บันทึกใช้รถ
  '/api/usage/latest-status',   // QR ดูสถานะรถ (ไม่ต้อง login)
  '/api/usage/staff-names',     // QR autocomplete ชื่อบุคลากร (ไม่ต้อง login)
  '/api/usage/ocr-odometer',    // QR OCR อ่านเลขไมล์ (ไม่ต้อง login)
  '/api/fuel/record',           // QR เติมน้ำมัน
  '/api/fuel/types',            // QR โชว์ประเภทน้ำมัน (ไม่ต้อง login)
  '/api/vehicles/qr-info',      // QR โหลดข้อมูลรถ (ไม่ต้อง login)
  '/api/survey/submit',         // QR แบบประเมิน (ไม่ต้อง login)
  '/api/survey/car-info',       // QR ข้อมูลรถสำหรับแบบประเมิน
  '/api/survey/drivers',        // รายชื่อคนขับสำหรับแบบประเมิน (ไม่ต้อง login)
  '/api/cron/sync-google-forms', // Cron token auth (X-Cron-Token header)
  '/api/cron/cleanup',          // Cron token auth (X-Cron-Token header)
  '/api/cron/daily',            // Cron secret auth (Authorization Bearer header)
  '/api/cron/weekly',           // Cron secret auth (Authorization Bearer header)
  '/api/maps'                   // Map proxy endpoints
];

// Rate-limited paths: max attempts per window
const RATE_LIMITS = {
  '/api/auth/login': { max: 5, windowMs: 15 * 60 * 1000 },           // 5 per 15 min
  '/api/auth/forgot-password': { max: 3, windowMs: 15 * 60 * 1000 }, // 3 per 15 min
  '/api/auth/verify-reset-identity': { max: 5, windowMs: 15 * 60 * 1000 }, // 5 per 15 min
  '/api/auth/reset-password': { max: 10, windowMs: 15 * 60 * 1000 }, // 10 per 15 min
  '/api/auth/register': { max: 5, windowMs: 60 * 60 * 1000 },        // 5 per hour
  '/api/auth/check-identity': { max: 15, windowMs: 60 * 1000 },      // 15 per min
  '/api/usage/ocr-odometer': { max: 10, windowMs: 60 * 1000 },       // 10 per min (Gemini API quota protection)
  '/api/usage/record': { max: 30, windowMs: 60 * 1000 },              // 30 per min (QR usage record)
  '/api/fuel/record': { max: 20, windowMs: 60 * 1000 },               // 20 per min (QR fuel record)
  '/api/check/daily': { max: 20, windowMs: 60 * 1000 },               // 20 per min (QR inspection)
  '/api/survey/submit': { max: 15, windowMs: 60 * 1000 }              // 15 per min (Trip survey)
};

const ALLOWED_ORIGINS = [
  'https://ppk-drivehub.pages.dev',
  'http://localhost:8788',         // wrangler dev
];

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',  // replaced at runtime by addCors()
  'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
  'Access-Control-Max-Age': '86400'
};

const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://unpkg.com",
  "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net https://cdnjs.cloudflare.com https://fonts.googleapis.com https://unpkg.com",
  "font-src 'self' https://fonts.gstatic.com https://cdn.jsdelivr.net https://cdnjs.cloudflare.com",
  "img-src 'self' data: blob: https:",
  "connect-src 'self' https://generativelanguage.googleapis.com https://fonts.googleapis.com https://fonts.gstatic.com https://cdn.jsdelivr.net https://nominatim.openstreetmap.org https://router.project-osrm.org https://unpkg.com",
  "media-src 'self' blob:",
  "worker-src 'self' blob:"
].join('; ');

export async function onRequest(context) {
  const { request, env, next } = context;
  const url = new URL(request.url);

  const clientIp = request.headers.get('CF-Connecting-IP') ||
                   request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
                   request.headers.get('x-real-ip') || null;
  env.clientIp = clientIp;
  setCurrentClientIp(clientIp);

  // Handle CORS preflight
  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(request) });
  }

  // Static files — pass through with security headers
  if (!url.pathname.startsWith('/api/')) {
    try {
      let response = await next();
      if (response.status === 404 && !url.pathname.includes('.')) {
        const htmlUrl = new URL(request.url);
        htmlUrl.pathname = `${url.pathname}.html`;
        const htmlResp = await env.ASSETS ? await env.ASSETS.fetch(new Request(htmlUrl.toString(), request)) : null;
        if (htmlResp && htmlResp.status === 200) {
          response = htmlResp;
        }
      }
      const headers = new Headers(response.headers);
      headers.set('Content-Security-Policy', CSP);
      if (url.pathname === '/' || url.pathname.endsWith('.html') || !url.pathname.includes('.') || url.pathname.endsWith('.js') || url.pathname.endsWith('.css')) {
        headers.set('Cache-Control', 'no-cache, no-store, must-revalidate');
        headers.set('Pragma', 'no-cache');
      }
      addSecurityHeaders(headers);
      return new Response(response.body, { status: response.status, headers });
    } catch (e) {
      return new Response('Not Found', { status: 404 });
    }
  }

  // Rate limiting for sensitive endpoints
  if (request.method === 'POST' && RATE_LIMITS[url.pathname]) {
    const rl = RATE_LIMITS[url.pathname];
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    const key = `rl:${url.pathname}:${ip}`;
    const blocked = await checkRateLimit(env.DB, key, rl.max, rl.windowMs);
    if (blocked) {
      return addCors(error('คำขอมากเกินไป กรุณารอสักครู่แล้วลองใหม่', 429), request);
    }
  }

  // Check if path is public
  const isPublic = PUBLIC_PATHS.some(p =>
    url.pathname === p || url.pathname.startsWith(p + '/')
  );

  if (!isPublic) {
    let token = null;
    const authHeader = request.headers.get('Authorization');
    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7);
    } else if (url.pathname.startsWith('/api/files/')) {
      token = url.searchParams.get('token');
    }

    if (!token) {
      return addCors(error('กรุณาเข้าสู่ระบบ', 401), request);
    }
    try {
      const session = await dbFirst(env.DB,
        `SELECT s.id AS session_id, s.token, s.user_id, s.expires_at,
                s.is_impersonated, s.impersonator_id,
                u.role, u.display_name, u.first_name, u.last_name,
                u.active, u.permissions, u.must_change_password, u.driver_id
         FROM sessions s
         JOIN users u ON s.user_id = u.id
         WHERE s.token = ? AND s.expires_at > ?`,
        [token, new Date().toISOString()]
      );

      if (!session) {
        return addCors(error('Session หมดอายุ กรุณาเข้าสู่ระบบใหม่', 401), request);
      }

      if (!session.active) {
        return addCors(error('บัญชีถูกระงับการใช้งาน', 403), request);
      }

      env.user = {
        id: session.user_id,
        role: session.role,
        displayName: session.display_name || `${session.first_name} ${session.last_name}`,
        sessionId: session.session_id,
        permissions: session.permissions || '{}',
        mustChangePassword: session.must_change_password === 1,
        isImpersonated: session.is_impersonated === 1,
        impersonatorId: session.impersonator_id || null,
        driver_id: session.driver_id || null,
        ipAddress: clientIp
      };
    } catch (e) {
      console.error('Session verification error:', e);
      return addCors(error('เกิดข้อผิดพลาดในการตรวจสอบ session', 500), request);
    }
  }

  // Enforce password change before accessing any system features
  if (env.user?.mustChangePassword) {
    const ALLOWED_PWD_PATHS = [
      '/api/auth/change-password',
      '/api/auth/me',
      '/api/auth/logout',
      '/api/auth/complete-onboarding'
    ];
    if (!ALLOWED_PWD_PATHS.some(p => url.pathname === p || url.pathname.startsWith(p + '/'))) {
      return addCors(error('กรุณาเปลี่ยนรหัสผ่านเริ่มต้นก่อนเข้าใช้งานระบบ', 403, { must_change_password: true }), request);
    }
  }

  // Impersonation: enforce read-only (GET only) except stop-impersonate
  if (env.user?.isImpersonated && request.method !== 'GET') {
    if (url.pathname !== '/api/admin/stop-impersonate') {
      return addCors(error('โหมดดูอย่างเดียว — ไม่สามารถแก้ไขข้อมูลได้', 403), request);
    }
  }

  try {
    const response = await next();
    return addCors(response, request);
  } catch (e) {
    return addCors(error('Internal Server Error', 500), request);
  }
}

function corsHeaders(request) {
  const origin = request?.headers?.get('Origin') || '';
  const allowed = ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowed,
    'Access-Control-Allow-Methods': CORS_HEADERS['Access-Control-Allow-Methods'],
    'Access-Control-Allow-Headers': CORS_HEADERS['Access-Control-Allow-Headers'],
    'Access-Control-Max-Age': CORS_HEADERS['Access-Control-Max-Age']
  };
}

function addCors(response, request) {
  const headers = new Headers(response.headers);
  const cors = corsHeaders(request);
  for (const [key, value] of Object.entries(cors)) {
    headers.set(key, value);
  }
  addSecurityHeaders(headers);
  return new Response(response.body, { status: response.status, headers });
}

function addSecurityHeaders(headers) {
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'SAMEORIGIN');
  headers.set('X-XSS-Protection', '1; mode=block');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(self), microphone=()');
}

async function checkRateLimit(db, key, max, windowMs) {
  try {
    const row = await dbFirst(db,
      'SELECT attempts, first_attempt_at, blocked_until FROM rate_limits WHERE key = ?', [key]
    );

    const nowMs = Date.now();

    if (row?.blocked_until) {
      const blockedUntil = new Date(row.blocked_until).getTime();
      if (nowMs < blockedUntil) return true;
      // Block expired — reset
      await dbRun(db, 'DELETE FROM rate_limits WHERE key = ?', [key]);
    }

    if (!row || (nowMs - new Date(row.first_attempt_at).getTime() > windowMs)) {
      // New window or expired window
      await dbRun(db,
        `INSERT OR REPLACE INTO rate_limits (key, attempts, first_attempt_at, blocked_until)
         VALUES (?, 1, ?, NULL)`,
        [key, new Date(nowMs).toISOString()]
      );
      return false;
    }

    const newAttempts = row.attempts + 1;
    if (newAttempts > max) {
      // Block
      const blockedUntil = new Date(nowMs + windowMs).toISOString();
      await dbRun(db,
        'UPDATE rate_limits SET attempts = ?, blocked_until = ? WHERE key = ?',
        [newAttempts, blockedUntil, key]
      );
      return true;
    }

    // Increment
    await dbRun(db, 'UPDATE rate_limits SET attempts = ? WHERE key = ?', [newAttempts, key]);
    return false;
  } catch {
    return false; // Rate limit failure should not block the request
  }
}
