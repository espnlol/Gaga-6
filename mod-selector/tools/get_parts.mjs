#!/usr/bin/env node
/*
  Downloads LeonidaPedia's 3D models of vehicle MOD PARTS (bumpers, spoilers, skirts, hoods, exhausts,
  roofs, lights, mirrors, bull bars, rims, tyres, seats, steering wheels...) for the registerable vehicles
  in data/vehicles.json. Performance parts, damage states, police/taxi kit and wear overlays are skipped.

  Run from the mod-selector folder (Node 18 or newer):
    node tools/get_parts.mjs --dry              list what would be downloaded, download nothing
    node tools/get_parts.mjs                    download everything (about 2 GB, roughly 9,500 files)
    node tools/get_parts.mjs --vehicle elegy    one vehicle (the game model name, see the Model line in the viewer note)
    node tools/get_parts.mjs --no-wheels        skip the shared rim and tyre library
    node tools/get_parts.mjs --with-performance also fetch intake, induction and engine parts

  Files land in models/parts/<game model>/<category>/<part>.glb, shared wheels in models/parts/_wheels/,
  and models/parts/index.json lists them. Re-running skips files already downloaded at the right size.
  The models are extracted game assets hosted by LeonidaPedia: keep them for personal use, do not re-upload.
*/
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const MANIFEST_URL = 'https://leonidapedia.wiki/media/downloads/data/models-manifest-3ff90d1452.zip';
const HOST = 'leonidapedia.wiki';
const ROOT = process.cwd();
const OUT = path.join(ROOT, 'models', 'parts');

const args = process.argv.slice(2);
const flag = (f) => args.includes(f);
const opt = (f) => { const i = args.indexOf(f); return i >= 0 ? args[i + 1] : null; };
const DRY = flag('--dry');
const WHEELS = !flag('--no-wheels');
const PERF = flag('--with-performance');
const ONLY = opt('--vehicle');
const JOBS = Math.max(1, Math.min(12, Number(opt('--jobs')) || 6));

if (!fs.existsSync(path.join(ROOT, 'data', 'vehicles.json'))) {
  console.error('Run this from the mod-selector folder (the one with data\\vehicles.json).');
  process.exit(1);
}

// ---- part name -> category folder (first word after the vehicle model name)
const CATEGORY = {
  bumf: 'Front Bumper', bumpf: 'Front Bumper', front: 'Front Bumper', canard: 'Front Bumper', splitter: 'Front Bumper',
  bumr: 'Rear Bumper', bumper: 'Rear Bumper', diffuser: 'Rear Bumper', rear: 'Rear Accessories',
  bonnet: 'Hood', scoop: 'Hood',
  spoiler: 'Spoiler', spolier: 'Spoiler', wing: 'Spoiler', whaletail: 'Spoiler',
  skirt: 'Side Skirts', skirts: 'Side Skirts', arches: 'Side Skirts', sidestep: 'Side Steps', curbfeeler: 'Side Skirts',
  exhaust: 'Exhaust', exh: 'Exhaust', exhuast: 'Exhaust', mod: 'Exhaust',
  mirror: 'Mirrors', roof: 'Roof', roofext: 'Roof', aerial: 'Roof',
  lights: 'Lights', headlights: 'Headlights', headlightcase: 'Headlights',
  bullbar: 'Bull Bars', nerfguards: 'Nerf Guards', skidplate: 'Bash Bars and Skid Plates', sumpguard: 'Sump Guards',
  towbar: 'Towing', towing: 'Towing', towhook: 'Towing', snorkel: 'Snorkel',
  tb: 'Rear Bed', truckbed: 'Rear Bed', pickup: 'Rear Bed',
  wheeliebar: 'Accessories', drag: 'Accessories', dangle: 'Accessories', plate: 'Plate Position', platemount: 'Plate Position', nplate: 'Plate Position', fuel: 'Gas Cap',
  handguard: 'Handguards', handguards: 'Handguards', handlebars: 'Handlebars', forks: 'Forks', fork: 'Forks',
  fairing: 'Fairing', mudguard: 'Mudguards', sissybar: 'Sissy Bar', sprocket: 'Sprocket', frame: 'Frame', windshield: 'Windshield',
  seat: 'Seats', stwheel: 'Steering Wheel', shifter: 'Shifter', plaque: 'Plaque', int: 'Interior',
  body: 'Body', bodyshell: 'Body', door: 'Body', boot: 'Body',
  grill: 'Grille', grille: 'Grille', rim: 'Rims', tyre: 'Tyres',
};
// Never wanted: damage states, emergency/taxi kit, wear overlays, breakable glass, boats.
const SKIP = /(^|_)(dmg|damage|pol|police|siren|searchlight|sign|overlay|opaque|window|boat|trailers?|adboard|whiplight|taxi|partition|\w*dirt)(_|$)/;
// Performance tab parts (Intakes, Induction, Full Engine, Strut Brace) unless --with-performance.
const PERF_RE = /(^|_)(intakes?|induction|blower|turbo|supercharger|engine|strut|strutbrace)(_|$)/;

// ---- tiny zip reader: pull one file out of the manifest zip
function unzipOne(buf, name) {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error('manifest zip: no end record');
  let p = buf.readUInt32LE(eocd + 16);
  const n = buf.readUInt16LE(eocd + 10);
  for (let i = 0; i < n; i++) {
    const method = buf.readUInt16LE(p + 10), csize = buf.readUInt32LE(p + 20);
    const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
    const lho = buf.readUInt32LE(p + 42);
    const fname = buf.toString('utf8', p + 46, p + 46 + nlen);
    if (fname === name) {
      const start = lho + 30 + buf.readUInt16LE(lho + 26) + buf.readUInt16LE(lho + 28);
      const data = buf.subarray(start, start + csize);
      return method === 0 ? data : zlib.inflateRawSync(data);
    }
    p += 46 + nlen + xlen + clen;
  }
  throw new Error(`manifest zip: ${name} not found`);
}

async function getManifest() {
  fs.mkdirSync(OUT, { recursive: true });
  const cache = path.join(OUT, '_manifest.zip');
  if (!fs.existsSync(cache) || fs.statSync(cache).size < 1e6) {
    process.stdout.write('Downloading the LeonidaPedia model manifest (27 MB)... ');
    const r = await fetch(MANIFEST_URL);
    if (!r.ok) throw new Error(`manifest: HTTP ${r.status}`);
    fs.writeFileSync(cache, Buffer.from(await r.arrayBuffer()));
    console.log('done');
  }
  return unzipOne(fs.readFileSync(cache), 'models.jsonl').toString('utf8');
}

const fmtGB = (b) => (b / 1e9 >= 1 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.round(b / 1e6)} MB`);
const safe = (s) => s.replace(/[^a-z0-9_.-]/gi, '_');

async function main() {
  const vehicles = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'vehicles.json'), 'utf8')).vehicles;
  let models = [...new Set(vehicles.map((v) => v.model?.game_model).filter(Boolean))];
  if (ONLY) {
    models = models.filter((m) => m === ONLY.toLowerCase());
    if (!models.length) { console.error(`No registerable vehicle uses the game model "${ONLY}".`); process.exit(1); }
  }
  models.sort((a, b) => b.length - a.length); // longest first so "buffalo6" wins over "buffalo"

  const text = await getManifest();
  const picks = [];
  const seen = new Set();
  let skipped = 0, perfSkipped = 0;
  for (const line of text.split('\n')) {
    if (!line.includes('"model_vehicle_part"')) continue;
    const r = JSON.parse(line);
    if (r.page_kind !== 'model_vehicle_part' || seen.has(r.page_key)) continue;
    const key = r.page_key;
    let owner = models.find((m) => key.startsWith(m + '_'));
    let rest;
    if (owner) rest = key.slice(owner.length + 1);
    else if (WHEELS && !ONLY && /^(rim|tyre)_/.test(key)) { owner = '_wheels'; rest = key; }
    else if (!ONLY && /^cmn_(seat|stwheel|shifter|plaque|spoiler|lights|aerial|snorkel|bonnet|curbfeeler|towhook|towing|towrope|bumr|intake)_/.test(key)) { owner = '_common'; rest = key.slice(4); }
    else continue;
    if (SKIP.test(rest)) { skipped++; continue; }
    if (!PERF && PERF_RE.test(rest)) { perfSkipped++; continue; }
    const url = new URL(r.glb);
    if (url.hostname !== HOST || !url.pathname.endsWith('.glb')) continue;
    seen.add(key);
    const cat = /^(body_kit|dre_)/.test(rest) ? 'Body Kit' : /^offr_/.test(rest) ? 'Off-road Kit' : /^boot_spoiler/.test(rest) ? 'Spoiler' : /^int_cage|_cage_/.test(rest) ? 'Roll Cage'
      : /^grill/.test(rest) ? 'Grille' : /^wind_?def/.test(rest) ? 'Accessories' : CATEGORY[rest.split('_')[0]] || 'Other';
    picks.push({ owner, cat, key, url: url.href, bytes: r.bytes, tris: r.tris,
      file: path.join(OUT, safe(owner), safe(cat), safe(key) + '.glb') });
  }

  const total = picks.reduce((t, p) => t + p.bytes, 0);
  const byOwner = new Map();
  for (const p of picks) byOwner.set(p.owner, (byOwner.get(p.owner) || 0) + 1);
  const byCat = new Map();
  for (const p of picks) byCat.set(p.cat, (byCat.get(p.cat) || 0) + 1);
  console.log(`\n${picks.length.toLocaleString()} mod-part models for ${[...byOwner.keys()].filter((o) => !o.startsWith('_')).length} vehicle models`
    + `${byOwner.has('_wheels') ? ` + ${byOwner.get('_wheels')} shared rims and tyres` : ''}`
    + `${byOwner.has('_common') ? ` + ${byOwner.get('_common')} shared parts` : ''}, ${fmtGB(total)}.`);
  console.log(`Skipped ${skipped.toLocaleString()} damage/emergency/glass/overlay pieces`
    + (PERF ? '.' : ` and ${perfSkipped.toLocaleString()} performance parts (use --with-performance to include them).`));
  console.log('By category: ' + [...byCat].sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', '));

  // index for the site (and for you)
  const index = { _about: 'LeonidaPedia vehicle mod-part models, downloaded by tools/get_parts.mjs. Personal use only.', source: MANIFEST_URL, parts: {} };
  for (const p of picks) {
    ((index.parts[p.owner] ??= {})[p.cat] ??= []).push({ name: p.key, file: path.relative(ROOT, p.file).split(path.sep).join('/'), bytes: p.bytes, tris: p.tris });
  }
  if (DRY) { console.log('\nDry run: nothing downloaded.'); return; }
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));

  let done = 0, got = 0, have = 0, failed = [];
  const t0 = Date.now();
  const show = () => {
    const s = (Date.now() - t0) / 1000;
    process.stdout.write(`\r${done}/${picks.length} files · ${fmtGB(got)} downloaded · ${have} already here · ${failed.length} failed · ${s > 0 ? fmtGB(got / s) : '0 MB'}/s   `);
  };
  const queue = [...picks];
  async function worker() {
    for (let p; (p = queue.shift());) {
      try {
        if (fs.existsSync(p.file) && fs.statSync(p.file).size === p.bytes) { have++; continue; }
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
  console.log(`\n\nSaved under ${OUT}`);
  if (failed.length) {
    fs.writeFileSync(path.join(OUT, '_failed.txt'), failed.join('\n'));
    console.log(`${failed.length} files failed; run the same command again to retry them (list in models\\parts\\_failed.txt).`);
  } else console.log('All files downloaded.');
}

main().catch((e) => { console.error('\n' + e.message); process.exit(1); });
