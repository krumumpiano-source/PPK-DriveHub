// scripts/bump-version.mjs — Auto-bump app version, Service Worker cache, and HTML asset query strings
import fs from 'fs';
import path from 'path';

const FRONTEND = path.resolve('frontend');
const now = new Date();
const pad = (n) => String(n).padStart(2, '0');
const stamp = `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())}.${pad(now.getHours())}${pad(now.getMinutes())}`;
const assetVer = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}`;

// 1. Update frontend/version.json
const versionPath = path.join(FRONTEND, 'version.json');
fs.writeFileSync(
  versionPath,
  JSON.stringify({ version: stamp, updated_at: now.toISOString() }, null, 2) + '\n',
  'utf8'
);

// 2. Bump CACHE_NAME in frontend/sw.js
const swPath = path.join(FRONTEND, 'sw.js');
let sw = fs.readFileSync(swPath, 'utf8');
sw = sw.replace(/var CACHE_NAME\s*=\s*'ppk-[^']+';/, `var CACHE_NAME = 'ppk-${assetVer}';`);
fs.writeFileSync(swPath, sw, 'utf8');

// 3. Bump ?v=... on common.css, common.js, js/api.js across all frontend/*.html
const htmlFiles = fs.readdirSync(FRONTEND).filter((f) => f.endsWith('.html'));
let touched = 0;
for (const file of htmlFiles) {
  const fp = path.join(FRONTEND, file);
  const orig = fs.readFileSync(fp, 'utf8');
  let next = orig
    .replace(/href="common\.css(?:\?v=[^"]*)?"/g, `href="common.css?v=${assetVer}"`)
    .replace(/src="common\.js(?:\?v=[^"]*)?"/g, `src="common.js?v=${assetVer}"`)
    .replace(/src="js\/api\.js(?:\?v=[^"]*)?"/g, `src="js/api.js?v=${assetVer}"`);
  if (next !== orig) {
    fs.writeFileSync(fp, next, 'utf8');
    touched++;
  }
}

console.log(`Bumped version -> ${stamp} | SW cache -> ppk-${assetVer} | Updated ${touched} HTML files.`);
