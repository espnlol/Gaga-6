// Build state, saved builds (localStorage) and import/export.
const KEY = 'leonida-mod-selector:v1';
const LAST = 'leonida-mod-selector:last';

export function emptyBuild(vehicleId) {
  return { version: 1, name: '', vehicleId, selections: {}, fullKit: null, wheelKit: null, updated: null };
}

function readAll() {
  try { return JSON.parse(localStorage.getItem(KEY) || '[]'); } catch { return []; }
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
  const list = readAll(); list.splice(index, 1); writeAll(list);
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
  return b;
}

export function downloadJSON(filename, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 0);
}
