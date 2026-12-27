// Build state, saved builds (localStorage, when the browser allows it) and import/export.
// Export and import are text only (a JSON block or a short build code), so they work in
// sandboxed pages where file downloads are blocked.
const KEY = 'leonida-mod-selector:v1';
const LAST = 'leonida-mod-selector:last';
export const DEFAULT_PAINT = '#b0122e';
const HEX = /^#[0-9a-f]{6}$/i;

export function emptyBuild(vehicleId) {
  return { version: 1, name: '', vehicleId, selections: {}, fullKit: null, wheelKit: null, paint: DEFAULT_PAINT, updated: null };
}

function readAll() {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) || '[]');
    return Array.isArray(list) ? list.filter((b) => b && typeof b === 'object') : [];
  } catch { return []; }
}
function writeAll(list) {
  try { localStorage.setItem(KEY, JSON.stringify(list)); return true; } catch { return false; }
}

export function listSaved() { return readAll(); }

/** Save (insert or replace by name+vehicle). Returns false when storage is unavailable. */
export function saveBuild(build) {
  const list = readAll();
  const name = build.name?.trim() || 'Untitled build';
  const rec = { ...structuredClone(build), name, updated: new Date().toISOString() };
  const i = list.findIndex((b) => b.name === name && b.vehicleId === build.vehicleId);
  if (i >= 0) list[i] = rec; else list.unshift(rec);
  return writeAll(list.slice(0, 60)) ? rec : null;
}

export function deleteSaved(index) {
  const list = readAll(); list.splice(index, 1); return writeAll(list);
}

/** Remember the working build between visits (convenience only). */
export function rememberLast(build) {
  try { localStorage.setItem(LAST, JSON.stringify(build)); } catch { /* storage unavailable */ }
}
export function recallLast() {
  try { return JSON.parse(localStorage.getItem(LAST) || 'null'); } catch { return null; }
}

/** Validate an imported object against the data; drops unknown ids. */
export function sanitize(obj, data) {
  if (!obj || typeof obj !== 'object' || !data.vehicleById.has(obj.vehicleId)) return null;
  const b = emptyBuild(obj.vehicleId);
  b.name = typeof obj.name === 'string' ? obj.name.slice(0, 60) : '';
  for (const [c, o] of Object.entries(obj.selections || {})) {
    const cat = data.categoryById.get(c);
    if (cat && cat.options.some((x) => x.id === o)) b.selections[c] = o;
  }
  if (obj.fullKit && data.kitById.has(obj.fullKit.id)) b.fullKit = { id: obj.fullKit.id, tier: String(obj.fullKit.tier || 'Standard') };
  if (obj.wheelKit && data.kitById.has(obj.wheelKit)) b.wheelKit = obj.wheelKit;
  if (typeof obj.paint === 'string' && HEX.test(obj.paint)) b.paint = obj.paint.toLowerCase();
  return b;
}

/*
 * Build code: one line of text that carries a build, for pasting into the Import box.
 * Format: "LMS1." + base64url(JSON of { v, n, s, f, w, p }). Only ids go in; sanitize() checks them on the way back.
 */
const CODE_PREFIX = 'LMS1.';

function toB64url(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (const x of bytes) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(str) {
  const b64 = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const bin = atob(b64);
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
}

export function buildCode(build) {
  const o = { v: build.vehicleId, s: build.selections };
  if (build.name) o.n = build.name;
  if (build.fullKit) o.f = [build.fullKit.id, build.fullKit.tier];
  if (build.wheelKit) o.w = build.wheelKit;
  if (build.paint && build.paint !== DEFAULT_PAINT) o.p = build.paint;
  return CODE_PREFIX + toB64url(JSON.stringify(o));
}

/**
 * Read pasted text: a build code, an exported JSON block, or a saved build object.
 * Returns a sanitized build, or throws an Error with a short reason.
 */
export function parseBuildText(text, data) {
  const t = String(text || '').trim();
  if (!t) throw new Error('the box is empty');
  let obj;
  const code = /LMS1\.([A-Za-z0-9_-]+)/.exec(t);
  if (code && !t.startsWith('{')) {
    let o;
    try { o = JSON.parse(fromB64url(code[1])); } catch { throw new Error('that build code is damaged or cut short'); }
    obj = { vehicleId: o.v, name: o.n, selections: o.s, fullKit: o.f ? { id: o.f[0], tier: o.f[1] } : null, wheelKit: o.w, paint: o.p };
  } else {
    try { obj = JSON.parse(t); } catch { throw new Error('it is neither a build code nor valid JSON'); }
    obj = obj && obj.build ? obj.build : obj;
  }
  const b = sanitize(obj, data);
  if (!b) throw new Error('it does not name a vehicle in this data');
  return b;
}
