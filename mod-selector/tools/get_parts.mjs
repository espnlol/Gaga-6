#!/usr/bin/env node
/*
  Downloads the LeonidaPedia 3D models of vehicle MOD PARTS listed in data/parts.json (bumpers, spoilers,
  skirts, hoods, exhausts, roof racks, bash bars, rims, tyres...) so the site can show them on the car.
  Performance parts, damage states, police/taxi kit and wear overlays are not in the list.

  Run from the mod-selector folder (Node 18 or newer):
    node tools/get_parts.mjs --dry              show what would be downloaded
    node tools/get_parts.mjs                    download everything (about 2 GB)
    node tools/get_parts.mjs --vehicle elegy    one vehicle (its game model name)
    node tools/get_parts.mjs --no-wheels        skip the shared rim and tyre library

  Files land in models/parts/<game model>/<part>.glb and models/parts/_wheels/<part>.glb;
  models/parts/have.json tells the site which parts are on disk. Re-running skips finished files.
  The models are extracted game assets hosted by LeonidaPedia: personal use only, do not re-upload.
*/
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const OUT = path.join(ROOT, 'models', 'parts');
const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const DRY = flag('--dry');
const WHEELS = !flag('--no-wheels');
const ONLY = opt('--vehicle')?.toLowerCase();
const JOBS = Math.max(1, Math.min(12, Number(opt('--jobs')) || 6));

const dataFile = path.join(ROOT, 'data', 'parts.json');
if (!fs.existsSync(dataFile)) {
  console.error('Run this from the mod-selector folder (the one with data\\parts.json). If data\\parts.json is missing, update the site files first.');
  process.exit(1);
}
const data = JSON.parse(fs.readFileSync(dataFile, 'utf8'));
const BASE = new URL(data.url_base);
if (BASE.hostname !== 'leonidapedia.wiki') throw new Error('unexpected download host in data/parts.json');

const fmt = (b) => (b / 1e9 >= 1 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.round(b / 1e6)} MB`);
const safe = (s) => /^[a-z0-9_]+$/i.test(s) ? s : null;

// ---- list of files
const picks = [];
const vehicles = ONLY ? { [ONLY]: data.vehicles[ONLY] } : data.vehicles;
if (ONLY && !data.vehicles[ONLY]) { console.error(`No parts listed for the game model "${ONLY}".`); process.exit(1); }
for (const [owner, items] of Object.entries(vehicles)) {
  for (const it of items) for (const key of it[5]) if (safe(key) && safe(owner)) picks.push({ owner, key, bytes: 0 });
}
const perKey = new Map();
for (const items of Object.values(data.vehicles)) for (const it of items) for (const k of it[5]) perKey.set(k, it[6] / it[5].length);
if (WHEELS) for (const [key, , , , bytes] of [...data.wheels.rims, ...data.wheels.tyres]) if (safe(key)) { picks.push({ owner: '_wheels', key, bytes }); }
for (const p of picks) { if (!p.bytes) p.bytes = perKey.get(p.key) || 0; p.file = path.join(OUT, p.owner, p.key + '.glb'); p.url = new URL(p.key + '.glb', BASE).href; }

const total = picks.reduce((t, p) => t + p.bytes, 0);
console.log(`${picks.length.toLocaleString()} part models${ONLY ? ` for ${ONLY}` : ''}${WHEELS ? ' including the rim and tyre library' : ''}, about ${fmt(total)}.`);
if (DRY) { console.log('Dry run: nothing downloaded.'); process.exit(0); }

console.log(`Saving to ${OUT}`);
console.log('Only run one copy of this at a time. Checking files already on disk...');

// ---- move files saved by the earlier version of this script (models/parts/<model>/<Category>/<key>.glb)
const old = new Map();
(function walk(dir, depth) {
  if (depth > 3 || !fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) walk(f, depth + 1);
    else if (e.name.endsWith('.glb')) old.set(e.name.slice(0, -4), f);
  }
})(OUT, 0);
let moved = 0;
for (const p of picks) {
  const f = old.get(p.key);
  if (!f || f === p.file || fs.existsSync(p.file)) continue;
  try { fs.mkdirSync(path.dirname(p.file), { recursive: true }); fs.renameSync(f, p.file); moved++; }
  catch { /* already moved (another copy running?) or locked: the download step fetches it if it is still missing */ }
}
// remove the old per-category folders once they are empty
for (const d of fs.existsSync(OUT) ? fs.readdirSync(OUT, { withFileTypes: true }) : []) {
  if (!d.isDirectory()) continue;
  for (const c of fs.readdirSync(path.join(OUT, d.name), { withFileTypes: true })) {
    if (!c.isDirectory()) continue;
    const sub = path.join(OUT, d.name, c.name);
    try { if (!fs.readdirSync(sub).length) fs.rmdirSync(sub); } catch { /* not empty or in use: leave it */ }
  }
}
if (moved) console.log(`Moved ${moved} files from the earlier folder layout.`);

// ---- download
let done = 0, got = 0, have = 0;
const failed = [];
const t0 = Date.now();
const show = () => {
  const s = (Date.now() - t0) / 1000;
  process.stdout.write(`\r${done}/${picks.length} · ${fmt(got)} downloaded · ${have} already here · ${failed.length} failed · ${fmt(s ? got / s : 0)}/s   `);
};
const queue = [...picks];
async function worker() {
  for (let p; (p = queue.shift());) {
    try {
      if (fs.existsSync(p.file) && fs.statSync(p.file).size > 0) { have++; continue; }
      fs.mkdirSync(path.dirname(p.file), { recursive: true });
      let ok = false, err;
      for (let attempt = 1; attempt <= 4 && !ok; attempt++) {
        try {
          const r = await fetch(p.url);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const b = Buffer.from(await r.arrayBuffer());
          fs.writeFileSync(p.file + '.part', b);
          fs.renameSync(p.file + '.part', p.file);
          got += b.length; ok = true;
        } catch (e) { err = e; await new Promise((res) => setTimeout(res, 1000 * attempt)); }
      }
      if (!ok) failed.push(`${p.key}: ${err?.message}`);
    } finally { done++; if (done % 10 === 0 || done === picks.length) show(); }
  }
}
await Promise.all(Array.from({ length: JOBS }, worker));
show();

// ---- tell the site what is on disk (all vehicles, not only this run)
const present = {};
if (fs.existsSync(OUT)) for (const d of fs.readdirSync(OUT, { withFileTypes: true })) {
  if (!d.isDirectory()) continue;
  const keys = fs.readdirSync(path.join(OUT, d.name)).filter((n) => n.endsWith('.glb')).map((n) => n.slice(0, -4));
  if (keys.length) present[d.name] = keys;
}
fs.writeFileSync(path.join(OUT, 'have.json'), JSON.stringify({ _about: 'Written by tools/get_parts.mjs: part models on disk, by folder.', present }));
console.log(`\n\nSaved under ${OUT}`);
if (failed.length) {
  fs.writeFileSync(path.join(OUT, '_failed.txt'), failed.join('\n'));
  console.log(`${failed.length} files failed; run the same command again to retry them (list in models\\parts\\_failed.txt).`);
} else console.log('All files downloaded. Reload the site (Ctrl+F5) to see parts on the cars.');
