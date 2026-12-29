// Shared PPK School Personnel Directory Sync (https://ppk.ac.th/category/personnel/)
// Auto-refreshes every 30 days and supports on-demand admin sync.
import { dbAll, dbFirst, dbRun, now } from '../_helpers.js';

const PPK_PERSONNEL_API = 'https://ppk.ac.th/wp-json/wp/v2/posts?categories=8&per_page=50';
const SYNC_INTERVAL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#8211;/g, '-')
    .replace(/&#8217;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/<[^>]+>/g, '\n');
}

function splitTitleAndName(fullName) {
  const m = fullName.match(/^(ว่าที่ร้อยตรีหญิง|ว่าที่ร้อยตรี|ว่าที่ ร\.ต\.|ว่าที่ร้อยโท|นางสาว|นาย|นาง|ดร\.|ผศ\.)\s*(.+)$/);
  if (!m) return { title: '', full_name_only: fullName.trim() };
  return { title: m[1].trim(), full_name_only: m[2].replace(/\s+/g, ' ').trim() };
}

export async function fetchPpkPersonnelFromWeb() {
  const resp = await fetch(PPK_PERSONNEL_API, {
    headers: { 'User-Agent': 'PPK-DriveHub/1.0' }
  });
  if (!resp.ok) throw new Error('HTTP ' + resp.status);
  const posts = await resp.json();
  if (!Array.isArray(posts)) throw new Error('Invalid WP API response');

  const re = /(?:ว่าที่ร้อยตรีหญิง|ว่าที่ร้อยตรี|ว่าที่ ร\.ต\.|ว่าที่ร้อยโท|นางสาว|นาย|นาง|ดร\.|ผศ\.)\s*[ก-๙]+(?:\s+[ก-๙]+){1,2}/g;
  const map = new Map();

  for (const post of posts) {
    const deptRaw = decodeHtmlEntities(post.title?.rendered || '').replace(/\s+/g, ' ').trim();
    if (!deptRaw || deptRaw.includes('โครงสร้างและอำนาจหน้าที่')) continue;
    const text = decodeHtmlEntities(post.content?.rendered || '');
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
      const clean = m[0]
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\s+(ครู|รองผู้อำนวยการ|ผู้อำนวยการ|หัวหน้า|เจ้าหน้า|นักการ|ลูกจ้าง|พนักงาน|อาจารย์|ผู้ช่วย|ที่ปรึกษา).*$/, '')
        .trim();
      if (clean.split(' ').length < 2 || clean.length < 6) continue;
      if (!map.has(clean)) {
        const parts = splitTitleAndName(clean);
        map.set(clean, {
          name: clean,
          title: parts.title,
          full_name_only: parts.full_name_only,
          department: deptRaw
        });
      }
    }
  }

  return Array.from(map.values()).sort((a, b) => a.name.localeCompare(b.name, 'th'));
}

export async function getStaffDirectoryWithAutoSync(db, forceSync = false, updatedBy = null) {
  let directory = [];
  let names = [];
  let syncedAt = null;
  let didSync = false;

  try {
    const [dirRow, listRow, tsRow] = await Promise.all([
      dbFirst(db, "SELECT value FROM system_settings WHERE key = 'staff_directory_json'", []),
      dbFirst(db, "SELECT value FROM system_settings WHERE key = 'staff_names_list'", []),
      dbFirst(db, "SELECT value FROM system_settings WHERE key = 'staff_names_synced_at'", [])
    ]);
    syncedAt = tsRow?.value || null;
    if (dirRow?.value) {
      try { directory = JSON.parse(dirRow.value); } catch { directory = []; }
    }
    if (listRow?.value) {
      try { names = JSON.parse(listRow.value); } catch { names = []; }
    }
  } catch {}

  const isStale = !syncedAt || (Date.now() - new Date(syncedAt).getTime()) > SYNC_INTERVAL_MS || directory.length === 0;
  if (forceSync || isStale) {
    try {
      const fetched = await fetchPpkPersonnelFromWeb();
      if (fetched.length > 0) {
        directory = fetched;
        names = fetched.map(x => x.name);
        syncedAt = now();
        didSync = true;
        await dbRun(db,
          `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ('staff_directory_json', ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
          [JSON.stringify(directory), updatedBy, syncedAt]
        );
        await dbRun(db,
          `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ('staff_names_list', ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
          [JSON.stringify(names), updatedBy, syncedAt]
        );
        await dbRun(db,
          `INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ('staff_names_synced_at', ?, ?, ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
          [syncedAt, updatedBy, syncedAt]
        );
      }
    } catch (e) {
      if (forceSync) throw e;
      // Offline / network error on background auto-sync: fall back to cached DB data
    }
  }

  // Merge active registered users from DB so newly registered staff are always searchable
  try {
    const dbUsers = await dbAll(db,
      `SELECT display_name, department FROM users WHERE status = 'active' AND display_name IS NOT NULL AND display_name != ''`,
      []
    );
    const seen = new Set(directory.map(d => d.name));
    for (const u of dbUsers) {
      const dn = String(u.display_name || '').trim();
      if (!dn || seen.has(dn) || dn.length < 4) continue;
      // Skip generic/test usernames without Thai characters
      if (!/[\u0E00-\u0E7F]/.test(dn)) continue;
      seen.add(dn);
      const parts = splitTitleAndName(dn);
      directory.push({
        name: dn,
        title: parts.title,
        full_name_only: parts.full_name_only,
        department: u.department || ''
      });
    }
    directory.sort((a, b) => a.name.localeCompare(b.name, 'th'));
    names = directory.map(d => d.name);
  } catch {}

  return { names, directory, synced_at: syncedAt, count: directory.length, did_sync: didSync };
}
