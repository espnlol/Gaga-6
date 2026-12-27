import { loadData, appliesTo } from './data.js';
import { STAT_KEYS, collectEffects, estimate, validation } from './stats.js';
import { emptyBuild, listSaved, saveBuild, rememberLast, recallLast, sanitize, buildCode, parseBuildText, DEFAULT_PAINT } from './build.js';

const $ = (s, el = document) => el.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (n === 0 ? 'Free' : '$' + Math.round(n).toLocaleString('en-US'));
const moneyRange = (r) => (!r ? null : r[0] === r[1] ? money(r[0]) : `${money(r[0])}–${money(r[1])}`);
const num1 = (n) => (Math.round(n * 10) / 10).toFixed(1);
const signed = (n) => (n >= 0 ? '+' : '−') + Math.abs(n).toFixed(2);

const TABS = [
  ['pro', 'Pro Builds'], ['cosmetics', 'Cosmetics'], ['bodywork', 'Bodywork'], ['performance', 'Performance'],
  ['wheels', 'Wheels'], ['interior', 'Interior'], ['install', 'Where to Install'], ['shops', 'All 14 shops'],
];
const DEFAULT_VEHICLE = 'standout-annis-yago-s-elegy';

let D;            // data
let V;            // current vehicle
let B;            // current build
let viewer = null;
let tab = 'performance';
let modelResult = null;
let PV = { sel: {}, status: {} }; // mod-part previews on the 3D car: category id -> chosen item, placement result

/* ---------------- boot ---------------- */
async function boot() {
  const bootEl = $('#boot');
  try {
    D = await loadData();
  } catch (err) {
    bootEl.classList.add('err');
    bootEl.innerHTML = `Couldn't load the data files (${esc(err.message)}).<br>Serve this folder over HTTP, e.g. <code>npx serve .</code> or VS Code Live Server, then open the URL it prints. Browsers block data files opened straight from disk.`;
    return;
  }
  bootEl.hidden = true;
  $('#app').hidden = false;
  // keep the pinned viewer and side panels just under the (wrapping) header
  const head = $('.top');
  const setHead = () => document.documentElement.style.setProperty('--head-h', head.offsetHeight + 'px');
  setHead();
  new ResizeObserver(setHead).observe(head);

  try {
    const { Viewer } = await import('./viewer.js');
    viewer = new Viewer($('#viewer'), { localModels: D.localModels });
    window.__modSelector = { viewer }; // handy for debugging in the console
    $('#btn-spin').setAttribute('aria-pressed', String(viewer.autoSpin)); // off under prefers-reduced-motion
  } catch (err) {
    const note = $('#model-note');
    note.hidden = false;
    note.textContent = `3D viewer unavailable (${err.message}). WebGL may be off in this browser.`;
  }

  setupFilters();
  setupTabs();
  wireActions();
  refreshSaved();

  const fromHash = hashVehicle();
  const last = recallLast();
  const startId = (fromHash && D.vehicleById.has(fromHash) && fromHash)
    || (last && D.vehicleById.has(last.vehicleId) && last.vehicleId)
    || (D.vehicleById.has(DEFAULT_VEHICLE) ? DEFAULT_VEHICLE : D.vehicles[0].id);
  const startBuild = last && last.vehicleId === startId ? sanitize(last, D) : null;
  selectVehicle(startId, startBuild);
  renderList();
  renderEstimateAbout();

  window.addEventListener('hashchange', () => {
    const id = hashVehicle();
    if (id && id !== V?.id && D.vehicleById.has(id)) selectVehicle(id);
  });
}

/** Vehicle id from the URL hash: plain #<id>, or the older #v=<id>. */
function hashVehicle() {
  let h = location.hash.slice(1);
  if (h.startsWith('v=')) h = h.slice(2);
  try { h = decodeURIComponent(h); } catch { return null; }
  return D.vehicleById.has(h) ? h : null;
}

function setHash(id) {
  // Only a plain #name survives in some embeds, so the hash holds just the vehicle id.
  try { history.replaceState(null, '', '#' + id); } catch { /* sandboxed: leave the URL alone */ }
}

/* ---------------- browser ---------------- */
function setupFilters() {
  const classes = [...new Set(D.vehicles.map((v) => v.class))].sort();
  const makers = [...new Set(D.vehicles.map((v) => v.manufacturer).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  $('#f-class').insertAdjacentHTML('beforeend', classes.map((c) => `<option>${esc(c)}</option>`).join(''));
  $('#f-maker').insertAdjacentHTML('beforeend', makers.map((m) => `<option>${esc(m)}</option>`).join(''));
  for (const id of ['#q', '#f-class', '#f-maker', '#f-kind']) $(id).addEventListener('input', renderList);
  $('#f-sort').addEventListener('input', () => { sortReversed = false; renderList(); });
  $('#f-dir').addEventListener('click', () => { sortReversed = !sortReversed; renderList(); });
}

const baseName = (v) => v.name.replace(/^'\d\d /, '');
const byName = (a, b) => baseName(a).localeCompare(baseName(b));
const yearOf = (v) => { const m = /^'(\d\d) /.exec(v.name); return m ? (+m[1] > 30 ? 1900 : 2000) + +m[1] : null; };
const kShort = (n) => (n >= 1e6 ? `$${num1(n / 1e6)}m` : n >= 1e3 ? `$${Math.round(n / 1e3)}k` : money(n));
const rating = (k) => (v) => v.stats?.[k] ?? null;
// Each sort: value getter, default direction (biggest first unless asc), list figure and caption.
// group: section header shown above each run of vehicles sharing that value.
const SORTS = {
  name: { asc: true },
  maker: { asc: true, group: (v) => v.manufacturer || 'Unknown maker' },
  class: { asc: true, group: (v) => v.class },
  set: { asc: true, group: (v) => (v.standout ? v.standout_set || 'Standout, no set listed' : 'Stock models'), lastGroup: 'Stock models' },
  overall: { get: (v) => (v.stats ? ['speed', 'acceleration', 'asphalt', 'offroad'].reduce((t, k) => t + (v.stats[k] ?? 0), 0) / 4 : null), fmt: num1, cap: 'Overall' },
  speed: { get: rating('speed'), fmt: num1, cap: 'Speed' },
  acceleration: { get: rating('acceleration'), fmt: num1, cap: 'Accel.' },
  asphalt: { get: rating('asphalt'), fmt: num1, cap: 'Asphalt' },
  offroad: { get: rating('offroad'), fmt: num1, cap: 'Off-road' },
  strength: { get: rating('strength'), fmt: num1, cap: 'Strength' },
  topspeed: { get: (v) => v.handling?.gearbox_top_mph ?? null, fmt: Math.round, cap: 'mph gearbox' },
  power: { get: (v) => v.handling?.peak_power_hp ?? null, fmt: Math.round, cap: 'hp (inferred)' },
  torque: { get: (v) => v.handling?.peak_torque_nm ?? null, fmt: Math.round, cap: 'N·m' },
  ptw: { get: (v) => (v.handling?.peak_power_hp && v.handling?.mass_kg ? v.handling.peak_power_hp / (v.handling.mass_kg / 1000) : null), fmt: Math.round, cap: 'hp / tonne' },
  mass: { get: (v) => v.handling?.mass_kg ?? null, fmt: (n) => Math.round(n).toLocaleString('en-US'), cap: 'kg' },
  gears: { get: (v) => v.handling?.gears ?? null, fmt: String, cap: 'gears' },
  price: { get: (v) => v.price?.list_cash ?? null, fmt: kShort, cap: 'list price', missing: 'without a list price' },
  year: { get: yearOf, asc: true, fmt: String, cap: 'year', missing: 'with no year in the name' },
};
let sortReversed = false;
try {
  const saved = JSON.parse(localStorage.getItem('leonida-mod-selector:sort') || 'null');
  if (saved && SORTS[saved.key]) { $('#f-sort').value = saved.key; sortReversed = !!saved.rev; }
} catch { /* storage unavailable: use defaults */ }

function filtered() {
  const q = $('#q').value.trim().toLowerCase();
  const cls = $('#f-class').value, mk = $('#f-maker').value, kind = $('#f-kind').value;
  const S = SORTS[$('#f-sort').value] || SORTS.name;
  const list = D.vehicles.filter((v) => (!cls || v.class === cls) && (!mk || v.manufacturer === mk)
    && (!kind || (kind === 'standout') === v.standout)
    && (!q || `${v.name} ${v.manufacturer} ${v.class} ${v.standout_set || ''} ${v.bike_style || ''}`.toLowerCase().includes(q)));
  const dir = (S.asc ? 1 : -1) * (sortReversed ? -1 : 1);
  list.sort((a, b) => {
    if (S.group) {
      const ga = S.group(a), gb = S.group(b);
      if (ga !== gb && S.lastGroup && (ga === S.lastGroup || gb === S.lastGroup)) return ga === S.lastGroup ? 1 : -1;
      return ga.localeCompare(gb) * dir || byName(a, b);
    }
    if (!S.get) return byName(a, b) * dir;
    const x = S.get(a), y = S.get(b);
    if (x == null || y == null) return x == null && y == null ? byName(a, b) : x == null ? 1 : -1; // no figure: always last
    return (x - y) * dir || byName(a, b);
  });
  return list;
}

function renderList() {
  const list = filtered();
  const key = $('#f-sort').value;
  const S = SORTS[key] || SORTS.name;
  const show = S.get ? S : SORTS.speed; // name and grouping sorts show the speed rating
  const missing = S.get ? list.filter((v) => S.get(v) == null).length : 0;
  $('#f-dir').textContent = (S.asc ? !sortReversed : sortReversed) ? '↑' : '↓';
  $('#f-dir').setAttribute('aria-pressed', String(sortReversed));
  try { localStorage.setItem('leonida-mod-selector:sort', JSON.stringify({ key, rev: sortReversed })); } catch { /* ignore */ }
  $('#count').textContent = `${list.length} of ${D.vehicles.length} registerable vehicles`
    + (missing ? ` · ${missing} ${S.missing || 'with no figure'} listed last` : '');
  const counts = new Map();
  if (S.group) for (const v of list) counts.set(S.group(v), (counts.get(S.group(v)) || 0) + 1);
  let last = null;
  $('#vlist').innerHTML = list.map((v) => {
    let head = '';
    if (S.group && S.group(v) !== last) {
      last = S.group(v);
      head = `<li class="vgroup" role="presentation">${esc(last)} <span>${counts.get(last)}</span></li>`;
    }
    const val = show.get(v);
    return `${head}
    <li class="vitem" role="option" data-id="${esc(v.id)}" aria-selected="${v.id === V?.id}" tabindex="0">
      <span class="vn">${v.standout ? '<span class="star" title="Standout">★</span> ' : ''}${esc(v.name)}</span>
      <span class="vm">${esc(v.class)}${v.standout_set ? ' · ' + esc(v.standout_set) : ''}${v.registration.status === 'confirmed' ? ' · reg. confirmed' : v.registration.status === 'disputed' ? ' · reg. disputed' : ''}${v.verified ? ' · checked' : ''}</span>
      <span class="vs">${val != null ? esc(show.fmt(val)) : '–'}<small>${esc(show.cap)}</small></span>
    </li>`;
  }).join('') || '<li class="count" style="padding:12px">No vehicles match.</li>';
}

/* ---------------- select vehicle ---------------- */
function selectVehicle(id, build = null) {
  V = D.vehicleById.get(id);
  if (build) B = build;
  else {
    // keep parts that still apply when switching vehicles
    const prev = B;
    B = emptyBuild(id);
    if (prev) {
      B.name = '';
      for (const [c, o] of Object.entries(prev.selections)) if (appliesTo(D.categoryById.get(c), V)) B.selections[c] = o;
      // Full Kits are per vehicle style, so they never carry over; wheel kits carry over car to car
      const prevV = D.vehicleById.get(prev.vehicleId);
      B.wheelKit = V.type === 'car' && prevV?.type === 'car' ? prev.wheelKit : null;
      B.paint = prev.paint || DEFAULT_PAINT;
    }
  }
  B.vehicleId = id;
  PV = { sel: {}, status: {} }; // the viewer drops shown parts when it loads the next model
  $('#build-name').value = B.name || '';
  if (!B.paint) B.paint = DEFAULT_PAINT;
  $('#paint').value = B.paint;
  setHash(id);
  for (const li of document.querySelectorAll('.vitem')) li.setAttribute('aria-selected', String(li.dataset.id === id));
  renderHud();
  renderStats();
  renderFacts();
  renderTabs();
  renderTab();
  renderReceipt();
  loadModel();
}

async function loadModel() {
  const note = $('#model-note');
  if (!viewer) return;
  modelResult = null;
  renderBadges();
  const v = V;
  const res = await viewer.show(v, lookFor());
  if (res.stale || v !== V) return;
  modelResult = res;
  renderBadges();
  refreshPreviews();
  if (res.ok) { note.hidden = true; return; }
  if (!D.localModels) {
    note.hidden = false;
    note.innerHTML = `<b>Stylised 3D stand-in</b>, not the real ${esc(V.type === 'car' ? 'car' : 'vehicle')}: a low-poly ${esc(res.info?.label || 'body')} shape for its class. Paint colour, finish, rims, rim size, tyres, wheel kit, calipers, spoiler and underglow follow your build. No game models or images are used.`;
    return;
  }
  const pack = v.model.pack ? `LeonidaPedia pack <b>${esc(v.model.pack)}</b>` : 'a LeonidaPedia model pack';
  const extra = v.model.status === 'base-model-fallback' ? ' This standout has no GLB of its own in the standout pack, so it maps to its base model.' : '';
  note.hidden = false;
  note.innerHTML = `Placeholder shown: no model at <code>${esc(v.model.file)}</code>. Unzip ${pack} into <code>models/</code>, or drop any GLB at <code>${esc(v.model.alt)}</code>.${extra} See models/README.md.`;
}

/** What the 3D stand-in should show for the current build. */
function lookFor() {
  const s = B.selections;
  return {
    paint: B.paint || DEFAULT_PAINT,
    finish: s['respray'], rim: s['rim-style'], rimSize: s['rim-size'], tyre: s['tyre-style'],
    rimColour: s['rim-colour'], calipers: s['calipers'], spoiler: s['spoiler'], underglow: s['underglow'],
    wheelKit: V.type === 'car' ? B.wheelKit : null,
  };
}

/* ---------------- HUD ---------------- */
function renderHud() {
  $('#v-name').textContent = V.name;
  const bits = [V.class, V.manufacturer, V.bike_style].filter(Boolean);
  $('#v-class').textContent = bits.join(' · ');
  renderBadges();
}

function renderBadges() {
  const r = V.registration;
  const b = [];
  b.push(r.status === 'confirmed'
    ? `<span class="badge ok" title="${esc(r.detail)}">✓ Registerable${r.fee ? ' · ' + esc(money(r.fee)) : ''}</span>`
    : r.status === 'disputed'
      ? `<span class="badge bad" title="${esc(r.detail)}">Registration disputed</span>`
      : `<span class="badge warn" title="${esc(r.detail)}">Registration expected, not confirmed</span>`);
  if (V.standout) b.push(`<span class="badge sun">★ Standout · ${esc(V.standout_set)}</span>`);
  b.push(V.verified
    ? `<span class="badge ok" title="Checked against ${esc(D.sources[V.verified.source]?.site || V.verified.source)} on ${esc(V.verified.checked)}: ${esc(V.verified.fields.join(', '))}">Data checked ${esc(shortDate(V.verified.checked))}</span>`
    : '<span class="badge" title="Decoded from the game files; not re-checked against a guide one by one">Game-file data, not re-checked</span>');
  if (modelResult) b.push(modelResult.ok ? '<span class="badge cyan">3D model loaded</span>' : `<span class="badge cyan" title="A stylised low-poly shape for the class, not the real vehicle">Stand-in: ${esc(modelResult.info?.label || 'stylised')}</span>`);
  else if (viewer) b.push('<span class="badge">Loading 3D…</span>');
  $('#v-badges').innerHTML = b.join('');
}

const shortDate = (iso) => {
  const d = new Date(iso + 'T00:00:00Z');
  return isNaN(d) ? iso : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
};

/* ---------------- stats ---------------- */
function renderStats() {
  const eff = collectEffects(B.selections, D.categoryById);
  const est = eff.parts ? estimate(V, eff, D.statModel) : null;
  const rows = STAT_KEYS.map(([k, label]) => {
    const base = V.stats?.[k];
    if (base == null) return `<div class="stat"><span class="sl">${label}</span><div class="bar"></div><span class="sv">n/a</span></div>`;
    const d = est?.[k];
    const lo = d ? Math.min(10, base + d[0]) : base, hi = d ? Math.min(10, base + d[1]) : base;
    const pct = (x) => `${Math.max(0, Math.min(100, x * 10))}%`;
    const val = d && (d[0] || d[1])
      ? `${num1(base)} <span class="d">→ ${num1(lo)}${hi - lo > 0.05 ? '–' + num1(hi) : ''}</span>`
      : num1(base);
    const ticks = [2, 4, 6, 8].map((t) => `<span class="tick" style="left:${t * 10}%"></span>`).join('');
    return `<div class="stat" title="${d ? `Estimated change ${signed(d[0])}${d[1] !== d[0] ? ' to ' + signed(d[1]) : ''}` : ''}">
      <span class="sl">${label}</span>
      <div class="bar" role="img" aria-label="${label} ${num1(base)} of 10${d ? ', estimated ' + num1(lo) + (hi > lo ? ' to ' + num1(hi) : '') : ''}">
        <i class="r" style="width:${pct(hi)}"></i><i class="e" style="width:${pct(lo)}"></i><i class="b" style="width:${pct(base)}"></i>${ticks}
      </div>
      <span class="sv">${val}</span></div>`;
  });
  const notes = [];
  if (!V.stats) notes.push('No menu ratings in the game data for this vehicle.');
  else if (eff.parts && !est) notes.push('No handling data for this vehicle, so part effects cannot be estimated.');
  if (eff.parts) notes.push('Bars in orange are estimates from reported part effects, not game readings. Handling and Strength changes are not modelled.');
  if (eff.temporary) notes.push('Nitrous raises the meters only while active; not included.');
  if (B.fullKit || B.wheelKit) notes.push('Pro Build stat changes are not confirmed per vehicle, so kits are not in the estimate.');
  if (V.handling_note) notes.push(V.handling_note);
  $('#stats').innerHTML = rows.join('');
  $('#stats-notes').innerHTML = notes.map((n) => `<p class="stat-note">${esc(n)}</p>`).join('');
}

function renderEstimateAbout() {
  const f = D.statModel.fits;
  const rows = validation(D.vehicleById, D.statModel);
  const fmt = (r) => (Math.abs(r[1] - r[0]) < 0.005 ? signed(r[0]) : `${signed(r[0])} to ${signed(r[1])}`);
  $('#est-about').innerHTML = `
    <p>The game files give each vehicle's gearbox top speed, torque and mass. Across ${f.car.speed_vs_gearbox_kmh.n} stock cars, the Speed meter tracks gearbox top speed (r = ${f.car.speed_vs_gearbox_kmh.r}) and the Acceleration meter tracks ln(power ÷ mass) (r = ${f.car.accel_vs_ln_kw_per_kg.r}); bikes fit even tighter. Reported part effects (Engine Stage n: +40n N·m torque and +4n% top speed; Transmission L2/L3: +2/+4% top speed; intake +15 to +20 N·m; induction +10 to +35% torque) are pushed through those fits.</p>
    <p>Checks against published menu readings:</p>
    <ul>${rows.map((r) => `<li>${esc(r.label)}: estimate Speed ${fmt(r.est[0])}, Accel ${fmt(r.est[1])}; reported ${signed(r.reported[0])} / ${signed(r.reported[1])} (${esc(D.sources[r.src]?.site || r.src)})</li>`).join('')}</ul>
    <p>Treat the orange bars as a guide to direction and rough size. The game's own preview in the shop is the real number.</p>`;
}

function renderFacts() {
  const h = V.handling || {};
  const facts = [
    ['List price (game files)', V.price?.list_cash ? money(V.price.list_cash) : 'Not in data'],
    ['Registration fee', V.registration.fee ? money(V.registration.fee) : V.registration.status === 'disputed' ? 'Disputed' : 'Unconfirmed'],
    ['Gearbox top speed', h.gearbox_top_mph ? `${Math.round(h.gearbox_top_mph)} mph` : '—'],
    ['Peak power (inferred)', h.peak_power_hp ? `${h.peak_power_hp} hp` : '—'],
    ['Mass', h.mass_kg ? `${Math.round(h.mass_kg).toLocaleString('en-US')} kg` : '—'],
    ['Drive', [h.drivetrain || 'drivetrain unconfirmed', h.gears ? h.gears + '-speed' : null].filter(Boolean).join(' · ')],
    ['How to get it', V.unlock?.detail || V.unlock?.how || '—'],
    ['Checked', V.verified
      ? `${shortDate(V.verified.checked)} against ${D.sources[V.verified.source]?.site || V.verified.source}: ${V.verified.fields.join(', ')}`
      : `Not re-checked one by one; decoded from the game files${D.generated ? ' on ' + shortDate(D.generated) : ''}`],
  ];
  $('#facts').innerHTML = facts.map(([t, d]) => `<div><dt>${esc(t)}</dt><dd>${esc(d)}</dd></div>`).join('')
    + (V.verified?.url ? `<div class="fact-wide"><dt>Source</dt><dd><a href="${esc(V.verified.url)}" target="_blank" rel="noopener">${esc(V.name)} on GTABase</a></dd></div>` : '')
    + (V.registration.status === 'disputed' ? `<div class="fact-wide"><dt>Registration</dt><dd>${esc(V.registration.detail)}</dd></div>` : '');
}

/* ---------------- tabs ---------------- */
function setupTabs() {
  $('#tabs').innerHTML = TABS.map(([id, name]) =>
    `<button class="tab" role="tab" id="tab-${id}" data-tab="${id}" aria-selected="${id === tab}">${esc(name)}<span class="n"></span></button>`).join('');
  $('#tabs').addEventListener('click', (e) => {
    const b = e.target.closest('.tab');
    if (b) { tab = b.dataset.tab; renderTabs(); renderTab(); }
  });
  $('#tabs').addEventListener('keydown', (e) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
    const i = TABS.findIndex(([id]) => id === tab);
    tab = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length][0];
    renderTabs(); renderTab(); $(`#tab-${tab}`).focus();
  });
}

function countFor(tabId) {
  if (tabId === 'pro') return (B.fullKit ? 1 : 0) + (B.wheelKit ? 1 : 0);
  return Object.keys(B.selections).filter((c) => D.categoryById.get(c)?.tab === tabId).length;
}

function renderTabs() {
  for (const [id] of TABS) {
    const b = $(`#tab-${id}`);
    b.setAttribute('aria-selected', String(id === tab));
    const n = ['install', 'shops'].includes(id) ? 0 : countFor(id);
    b.querySelector('.n').textContent = n ? n : '';
  }
  $('#tab-panel').setAttribute('aria-labelledby', `tab-${tab}`);
}

function renderTab() {
  const el = $('#tab-panel');
  if (tab === 'pro') el.innerHTML = proBuildsHTML();
  else if (tab === 'install') el.innerHTML = installHTML();
  else if (tab === 'shops') el.innerHTML = shopsHTML();
  else {
    const t = D.mods.tabs.find((x) => x.id === tab);
    const cats = t.categories.filter((c) => appliesTo(c, V));
    el.innerHTML = (t.note ? `<p class="panel-intro">${esc(t.note)}</p>` : '')
      + `<div class="cards">${cats.map(categoryHTML).join('')}</div>`;
  }
}

/* ---------------- sources + availability ---------------- */
function sourcesHTML(ids) {
  const list = [...new Set(ids || [])].map((id) => D.sources[id]).filter(Boolean);
  if (!list.length) return '';
  return `<div class="srcs">Sources: ${list.map((s) => `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a> <span class="src-site">${esc(s.site)}</span>`).join(' · ')}</div>`;
}

function shopChip(id, exclusive) {
  const s = D.shopById.get(id);
  if (!s) return '';
  return `<button type="button" class="shopchip${exclusive ? ' ex' : ''}${s.edition === 'ultimate' ? ' ue' : ''}" data-shop="${esc(id)}" title="${esc(s.area + ', ' + s.county)}">${esc(s.name)}${exclusive ? ' <span class="x">Exclusive</span>' : ''}</button>`;
}

const carShops = () => D.shops.filter((s) => s.kind === 'car');
const bikeShops = () => D.shops.filter((s) => s.kind === 'motorcycle');

/** Sources about named car shops don't cover motorcycles: don't carry those claims over. */
function forVehicle(a) {
  if (a && a.scope === 'shops' && V.type !== 'car' && a.shops.every((id) => D.shopById.get(id)?.kind === 'car')) {
    return { scope: 'not-confirmed', note: `The source names ${a.shops.map((id) => D.shopById.get(id)?.name).join(' / ')} for cars; not confirmed for ${V.type === 'atv' ? 'ATVs' : 'motorcycles'}.` };
  }
  return a;
}

/** One "Where to get it" block for an availability object. */
function availabilityHTML(a) {
  a = forVehicle(a);
  if (!a) return '';
  const st = a.status ? `<span class="st ${esc(a.status)}">${esc(a.status === 'game-data' ? 'Game data' : a.status === 'reported' ? 'Reported' : 'Not confirmed')}</span>` : '';
  let body = '';
  if (a.scope === 'every-shop') {
    if (V.type === 'car') body = `<span>Standard part: any car mod shop (${carShops().length}).</span> ${st}`;
    else if (V.type === 'motorcycle') body = `<span>Standard part: the motorcycle mod shops.</span> ${st}<div class="shopchips">${bikeShops().map((s) => shopChip(s.id)).join('')}</div>`;
    else body = '<span class="nc">Shop not confirmed</span> <span>Which shop type works on ATVs is not confirmed.</span>';
  } else if (a.scope === 'motorcycle-shops') {
    body = `<span>Motorcycle mod shops.</span> ${st}<div class="shopchips">${bikeShops().map((s) => shopChip(s.id)).join('')}</div>`;
  } else if (a.scope === 'shops') {
    body = `<div class="shopchips">${a.shops.map((id) => shopChip(id, a.exclusive)).join('')}</div> ${st}`;
  } else if (a.scope === 'specialist') {
    body = `<span>Your vehicle's specialist shop (blue wrench on the map icon). Not named per vehicle in any source.</span> ${st}`;
  } else {
    body = '<span class="nc">Shop not confirmed</span>';
  }
  return `${body}${a.note ? `<p class="note">${esc(a.note)}</p>` : ''}`;
}

/* ---------------- category cards ---------------- */
function optionPrice(o) {
  if (o.price != null) return money(o.price);
  if (o.price_range) return moneyRange(o.price_range);
  return null;
}

function priceTitle(o, p) {
  if (!p) return 'No source confirms a price';
  const st = o.status || '';
  return st === 'game-data' ? 'Price from the game files' : st === 'reported' ? 'Price reported by a guide' : 'Price from a guide';
}

function categoryHTML(c) {
  const sel = B.selections[c.id] || c.options[0].id;
  const chosen = sel !== c.options[0].id;
  const selOpt = c.options.find((o) => o.id === sel);
  const opts = c.options.map((o) => {
    const p = optionPrice(o);
    return `<label class="opt${o.id === sel ? ' on' : ''}">
      <input type="radio" name="c-${esc(c.id)}" value="${esc(o.id)}" ${o.id === sel ? 'checked' : ''} data-cat="${esc(c.id)}">
      <span>${esc(o.name)}${o.status === 'incomplete' ? ' <span class="st incomplete">names vary</span>' : ''}</span>
      <span class="p${p ? '' : ' na'}" title="${esc(priceTitle(o, p))}">${p || 'unconfirmed'}</span></label>`;
  }).join('');
  const a = (chosen && selOpt?.availability) || c.availability;
  const optNote = chosen && selOpt?.note ? `<p class="note">${esc(selOpt.note)}</p>` : '';
  const optSrc = chosen ? (selOpt?.sources || []) : [];
  return `<article class="card${c.kind === 'special' ? ' special' : ''}${chosen ? ' chosen' : ''}">
    <div class="card-head"><h4>${esc(c.name)}</h4>${c.kind === 'special' ? '<span class="badge sun">Special</span>' : '<span class="badge">Standard</span>'}</div>
    <p class="path">${esc(c.menu_path)}</p>
    <div class="opts">${opts}</div>
    ${previewHTML(c)}
    ${c.note ? `<p class="note">${esc(c.note)}</p>` : ''}${optNote}
    <div class="where"><b>Where to get it${chosen ? ': ' + esc(selOpt.name) : ''}</b>${availabilityHTML(a)}</div>
    ${sourcesHTML([...c.sources, ...(a?.sources || []), ...optSrc])}
  </article>`;
}

/* ---------------- mod-part previews on the 3D car ---------------- */
// data/parts.json lists the LeonidaPedia part models per vehicle; tools/get_parts.mjs downloads them.
// Previews are visual only: they never change the build, the stats or the receipt.
const WHEEL_CATS = { 'rim-style': ['rims', 'rim'], 'tyre-style': ['tyres', 'tyre'] };
const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const wheelLabel = (key, type) => `${cap(type)} #${Number(/_(\d+)$/.exec(key)?.[1]) || key}`;

function previewItems(cid) {
  if (!D.parts) return [];
  const w = WHEEL_CATS[cid];
  if (w) {
    const fits = V.type === 'car' ? 'car' : 'bike';
    return D.parts.wheels[w[0]].filter((r) => r[5] === fits).map(([key, name, type, price]) => (
      { value: key, name, label: wheelLabel(key, type), group: cap(type), price, keys: [key], rule: w[1], folder: '_wheels' }));
  }
  const gm = V.model?.game_model;
  const list = (gm && D.parts.vehicles[gm]) || [];
  const out = [];
  list.forEach(([cat, rule, name, label, price, keys], i) => {
    if (cat === cid) out.push({ value: String(i), name, label, price, keys, rule, folder: gm });
  });
  return out;
}

/** true / false from models/parts/have.json, or null when that file is missing. */
function downloaded(it) {
  if (!D.partsHave) return null;
  return it.keys.every((k) => D.partsHave.has(`${it.folder}/${k}`));
}

function previewOption(it, cur) {
  const have = downloaded(it);
  const text = (it.name || `${it.label} (file name)`) + (it.price != null ? ` · ${money(it.price)}` : '') + (have === false ? ' · not downloaded' : '');
  return `<option value="${esc(it.value)}"${it.value === cur ? ' selected' : ''}>${esc(text)}</option>`;
}

function getPartsCmd() {
  const gm = V.model?.game_model;
  return `node tools/get_parts.mjs${gm && D.parts?.vehicles[gm] ? ' --vehicle ' + gm : ''}`;
}

function previewStatusHTML(cid, items) {
  if (!modelResult) return 'Waiting for the 3D model…';
  if (!modelResult.ok) return 'Needs this vehicle\'s 3D model; the placeholder can\'t show parts.';
  const st = PV.status[cid];
  const sel = PV.sel[cid];
  if (!sel) {
    const n = D.partsHave ? items.filter((it) => downloaded(it)).length : null;
    if (n === 0) return `None downloaded yet. In the mod-selector folder run <code>${esc(getPartsCmd())}</code>, then reload.`;
    return 'Pick one to see it on the car. Preview only: it doesn\'t change your build or the stats.';
  }
  if (!st || st.state === 'loading') return 'Loading the part model…';
  if (st.noModel) return 'Needs this vehicle\'s 3D model.';
  const total = items.find((i) => i.value === sel)?.keys.length || 0;
  if (!st.placed) return `<span class="pv-bad">Not downloaded.</span> Run <code>${esc(getPartsCmd())}</code> in the mod-selector folder, then pick it again.`;
  const how = {
    exact: '<span class="pv-ok">Exact position</span>, as the game places it.',
    fitted: '<span class="pv-warn">Approximate position</span>: the part file doesn\'t say where it goes, so the site fitted it to the car\'s shape.',
    beside: '<span class="pv-bad">Position unknown</span>: shown on the floor beside the car.',
    nofit: '<span class="pv-bad">Can\'t swap wheels on this model</span>: its file doesn\'t name the stock wheels.',
    replaced: `<span class="pv-warn">Replaces the stock ${WHEEL_CATS[cid]?.[1] === 'tyre' ? 'tyres' : 'rims'}</span>, scaled to the stock wheel size (approximate).`,
  }[st.placed] || '';
  const miss = st.missing?.length ? ` ${st.missing.length} of ${total} files not downloaded.` : '';
  return how + miss;
}

function previewHTML(c) {
  if (!viewer || !D.localModels) return '';
  const items = previewItems(c.id);
  if (!items.length) return '';
  const cur = PV.sel[c.id] || '';
  let opts;
  if (WHEEL_CATS[c.id]) {
    const groups = new Map();
    for (const it of items) { if (!groups.has(it.group)) groups.set(it.group, []); groups.get(it.group).push(it); }
    opts = [...groups].map(([g, list]) => `<optgroup label="${esc(g)}">${list.map((it) => previewOption(it, cur)).join('')}</optgroup>`).join('');
  } else {
    const named = items.filter((i) => i.name), unnamed = items.filter((i) => !i.name);
    opts = (named.length ? `<optgroup label="Named in the game's shop data">${named.map((it) => previewOption(it, cur)).join('')}</optgroup>` : '')
      + (unnamed.length ? `<optgroup label="No shop match: file name only">${unnamed.map((it) => previewOption(it, cur)).join('')}</optgroup>` : '');
  }
  const ok = modelResult?.ok;
  return `<div class="pv" data-pv="${esc(c.id)}">
    <label class="pv-field"><span class="pv-lab">Preview on the car <span class="pv-n">${items.length} model${items.length === 1 ? '' : 's'}</span></span>
      <select data-preview="${esc(c.id)}"${ok ? '' : ' disabled'}><option value="">Stock (no preview)</option>${opts}</select></label>
    <p class="pv-status" aria-live="polite">${previewStatusHTML(c.id, items)}</p>
  </div>`;
}

function refreshPreviews() {
  // update in place, so a select keeps keyboard focus while its part loads
  for (const el of document.querySelectorAll('.pv[data-pv]')) {
    const cid = el.dataset.pv;
    const sel = el.querySelector('select');
    sel.disabled = !modelResult?.ok;
    sel.value = PV.sel[cid] || '';
    el.querySelector('.pv-status').innerHTML = previewStatusHTML(cid, previewItems(cid));
  }
  const n = Object.keys(PV.sel).length;
  const b = $('#btn-pv-clear');
  b.hidden = !n;
  b.innerHTML = `Clear <span class="pv-long">previews </span>(${n})`;
  b.setAttribute('aria-label', `Clear ${n} part preview${n === 1 ? '' : 's'} from the 3D car`);
}

async function setPreview(cid, value) {
  if (!viewer) return;
  const item = value ? previewItems(cid).find((i) => i.value === value) : null;
  if (item) { PV.sel[cid] = value; PV.status[cid] = { state: 'loading' }; } else { delete PV.sel[cid]; delete PV.status[cid]; }
  refreshPreviews();
  const v = V;
  const at = item && D.parts.pos ? Object.fromEntries(item.keys.filter((k) => D.parts.pos[k]).map((k) => [k, D.parts.pos[k]])) : null;
  const res = await viewer.setPart(cid, item && { keys: item.keys, rule: item.rule, folder: item.folder, at });
  if (v !== V || PV.sel[cid] !== (item ? value : undefined)) return; // vehicle or choice changed meanwhile
  if (item) PV.status[cid] = res || { placed: null, missing: item.keys };
  refreshPreviews();
}

/* ---------------- Pro Builds ---------------- */
function kitShopsHTML(k) {
  if (!k.shops?.length) return '<span class="nc">Shop not confirmed</span>';
  return `<div class="shopchips">${k.shops.map((id) => shopChip(id, k.exclusive)).join('')}</div>`;
}

function proBuildsHTML() {
  const pb = D.proBuilds;
  const isCar = V.type === 'car';
  const fk = pb.full_kits.map((k) => {
    const on = B.fullKit?.id === k.id;
    const tiers = (k.tiers || []).map((t) => `<button type="button" data-kit="${esc(k.id)}" data-tier="${esc(t)}" aria-pressed="${on && B.fullKit.tier === t}">${esc(t)}</button>`).join('');
    return `<article class="card${on ? ' chosen' : ''}${k.status === 'not-confirmed' ? '' : ' special'}">
      <div class="card-head"><h4>${esc(k.name)}</h4><span class="st ${esc(k.status)}">${k.status === 'reported' ? 'Reported' : 'Not confirmed'}</span></div>
      <p class="path">Pro Builds > Full Kits · ${esc(k.style)}${k.edition === 'ultimate' ? ' · Ultimate Edition' : ''}</p>
      ${k.price_range ? `<p class="price-big">${esc(moneyRange(k.price_range))}</p><p class="note">Range across vehicles and tiers; the exact price shows in the shop.</p>` : '<p class="price-big na">Price unconfirmed</p>'}
      ${tiers ? `<div class="kit-tiers" aria-label="Tier">${tiers}${on ? `<button type="button" data-kit-clear="1">Remove</button>` : ''}</div>` : ''}
      ${k.note ? `<p class="note">${esc(k.note)}</p>` : ''}${k.shop_note ? `<p class="note">${esc(k.shop_note)}</p>` : ''}
      <div class="where"><b>Where to get it</b>${kitShopsHTML(k)}</div>
      ${sourcesHTML(k.sources)}
    </article>`;
  }).join('');
  const wk = pb.wheel_kits.map((k) => {
    const on = B.wheelKit === k.id;
    return `<article class="card${on ? ' chosen' : ''}">
      <div class="card-head"><h4>${esc(k.name)}</h4><span class="st ${esc(k.status)}">${k.status === 'reported' ? 'Reported' : 'Shop not confirmed'}</span></div>
      <p class="path">Pro Builds > Wheel Kits · ${esc(k.use)}</p>
      <p class="price-big">${esc(moneyRange(k.price_range) || 'Price unconfirmed')}</p>
      <label class="opt${on ? ' on' : ''}"><input type="checkbox" data-wheelkit="${esc(k.id)}" ${on ? 'checked' : ''} ${isCar ? '' : 'disabled'}><span>${isCar ? 'Fit this wheel kit' : 'Car wheel kit'}</span><span></span></label>
      ${k.note ? `<p class="note">${esc(k.note)}</p>` : ''}
      <div class="where"><b>Where to get it</b>${kitShopsHTML(k)}</div>
      ${sourcesHTML(k.sources)}
    </article>`;
  }).join('');
  return `
    <div class="callout warn">Which Full Kits a vehicle offers is not in the game data. In the shop, a kit only appears for vehicles of its style, and each kit is sold only at its specialist shop (reported). Kits are listed here so you can plan; check the shop menu for your vehicle.</div>
    <ul class="rules">${pb.notes.map((n) => `<li>${esc(n.text)} ${sourcesHTML(n.sources)}</li>`).join('')}</ul>
    <h3 class="sub">Full Kits</h3>
    <div class="cards">${fk}</div>
    <h3 class="sub" style="margin-top:18px">Wheel Kits</h3>
    <p class="panel-intro">Wheel kits change rims, tyres and suspension together; ride height lives here, not under Performance.</p>
    <div class="cards">${wk}</div>`;
}

/* ---------------- Where to Install ---------------- */
function chosenItems() {
  const items = [];
  for (const [cid, oid] of Object.entries(B.selections)) {
    const c = D.categoryById.get(cid); const o = c?.options.find((x) => x.id === oid);
    if (!c || !o) continue;
    items.push({ label: `${c.name}: ${o.name}`, price: o.price, range: o.price_range, avail: o.availability || c.availability, key: 'c:' + cid });
  }
  if (B.fullKit) {
    const k = D.kitById.get(B.fullKit.id);
    items.push({ label: `Full Kit: ${k.name} (${B.fullKit.tier})`, price: null, range: k.price_range,
      avail: k.shops.length ? { scope: 'shops', shops: k.shops, exclusive: k.exclusive, status: k.status } : { scope: 'not-confirmed' }, key: 'fk' });
  }
  if (B.wheelKit) {
    const k = D.kitById.get(B.wheelKit);
    items.push({ label: `Wheel Kit: ${k.name}`, price: null, range: k.price_range,
      avail: k.shops.length ? { scope: 'shops', shops: k.shops, exclusive: false, status: k.status } : { scope: 'not-confirmed' }, key: 'wk' });
  }
  return items;
}

function installHTML() {
  const items = chosenItems();
  const reg = V.registration;
  const regCallout = `<div class="callout${reg.status === 'confirmed' ? '' : ' warn'}"><b>Register first.</b> ${esc(reg.detail)} Stolen cars with no tracker can be registered with Moses from Chapter 2; standard trackers at Pay 'n' Spray from Chapter 3; advanced trackers later (Chapter 4, after Randy's '64 Mamba GT job, per one guide). ${sourcesHTML(reg.sources.concat(['outputlag']))}</div>`;
  const typeLine = V.type === 'car'
    ? `<p class="panel-intro">Cars are worked on at the ${carShops().length} car mod shops (${carShops().filter((s) => s.edition === 'ultimate').length} of them Ultimate Edition only). A blue wrench on a shop's map icon marks the specialist for the car you're driving.</p>`
    : V.type === 'motorcycle'
      ? '<p class="panel-intro">Motorcycles are worked on at the three motorcycle mod shops (game data). Whether car shops also take bikes is not confirmed.</p>'
      : '<p class="panel-intro">ATVs sit in the game\'s Bikes class. Which shop type modifies them is not confirmed.</p>';
  if (!items.length) {
    const list = V.type === 'car' ? carShops() : V.type === 'motorcycle' ? bikeShops() : D.shops;
    return regCallout + typeLine + '<p class="panel-intro">Pick parts in the other tabs and this page groups them into shop stops.</p>'
      + `<div class="install-grid">${list.map((s) => `<div class="stop${s.edition === 'ultimate' ? ' ex' : ''}"><h4>${esc(s.name)}</h4><p class="loc">${esc(s.area)}, ${esc(s.county)} · ${esc(s.specialty)}${s.edition === 'ultimate' ? ' · Ultimate Edition' : ''}</p></div>`).join('')}</div>`;
  }
  // group into stops
  const stops = new Map();
  const add = (key, meta, item) => { if (!stops.has(key)) stops.set(key, { ...meta, items: [] }); stops.get(key).items.push(item); };
  for (const it of items) {
    const a = forVehicle(it.avail) || { scope: 'not-confirmed' };
    if (a.scope === 'shops' && a.shops.length === 1) {
      const s = D.shopById.get(a.shops[0]);
      add('s:' + s.id, { title: s.name, loc: `${s.area}, ${s.county}`, cls: a.exclusive ? 'ex' : '', tag: a.exclusive ? 'Exclusive' : 'Named shop', ue: s.edition === 'ultimate' }, it);
    } else if (a.scope === 'shops') {
      add('m:' + a.shops.join(','), { title: 'Any of: ' + a.shops.map((id) => D.shopById.get(id)?.name).join(' / '), loc: a.shops.map((id) => D.shopById.get(id)?.area).join(' / '), cls: a.exclusive ? 'ex' : '', tag: a.exclusive ? 'Exclusive to these shops' : 'Named shops' }, it);
    } else if (a.scope === 'every-shop' && V.type === 'car') {
      add('every', { title: 'Any car mod shop', loc: 'Standard parts, general rule (reported)', tag: 'Standard' }, it);
    } else if ((a.scope === 'every-shop' && V.type === 'motorcycle') || a.scope === 'motorcycle-shops') {
      add('bike', { title: 'Any motorcycle mod shop', loc: bikeShops().map((s) => s.name).join(' · '), tag: 'Standard' }, it);
    } else if (a.scope === 'specialist') {
      add('spec', { title: "Your vehicle's specialist shop", loc: 'Look for the blue wrench on the map icon; not named per vehicle', tag: 'Specialist' }, it);
    } else {
      add('nc', { title: 'Shop not confirmed', loc: 'No reliable source names the shop for these', cls: 'nc', tag: 'Not confirmed' }, it);
    }
  }
  const order = (k) => (k.startsWith('s:') ? 0 : k.startsWith('m:') ? 1 : k === 'spec' ? 2 : k === 'every' || k === 'bike' ? 3 : 4);
  const sorted = [...stops.entries()].sort((a, b) => order(a[0]) - order(b[0]));
  const named = sorted.filter(([k]) => k.startsWith('s:')).length;
  return regCallout + typeLine
    + `<p class="panel-intro">${items.length} part${items.length > 1 ? 's' : ''} in ${sorted.length} stop${sorted.length > 1 ? 's' : ''}${named ? `, ${named} at a named shop` : ''}. Do the named and exclusive shops first; standard parts can be fitted at any of them on the way.</p>`
    + `<div class="install-grid">${sorted.map(([, s]) => `<div class="stop ${s.cls || ''}"><h4>${esc(s.title)}${s.ue ? ' <span class="badge sun">Ultimate Edition</span>' : ''}</h4><p class="loc">${esc(s.tag)} · ${esc(s.loc)}</p><ul>${s.items.map((i) => `<li>${esc(i.label)}${(i.price ?? null) !== null ? ' · ' + esc(money(i.price)) : i.range ? ' · ' + esc(moneyRange(i.range)) : ''}</li>`).join('')}</ul></div>`).join('')}</div>`;
}

/* ---------------- shop directory ---------------- */
function shopsHTML() {
  const card = (s) => {
    const kits = (s.pro_builds || []).map((id) => D.kitById.get(id)?.name).filter(Boolean);
    return `<article class="shop" id="shop-${esc(s.id)}">
      <span class="kind">${s.kind === 'car' ? 'Mod shop' : 'Motorcycle mod shop'}${s.edition === 'ultimate' ? ' · Ultimate Edition · Exclusive' : ''}</span>
      <h4>${esc(s.name)}</h4>
      <p><b>${esc(s.area)}</b>, ${esc(s.county)} · game data: ${esc(s.game_data_area)}</p>
      ${s.area_conflict ? `<p class="conf">${esc(s.area_conflict)}</p>` : ''}
      <p>Specialty: ${esc(s.specialty)}</p>
      <p>Pro Builds sold here: ${kits.length ? esc(kits.join(', ')) : '<span class="nc">none confirmed</span>'}</p>
      ${s.notes ? `<p>${esc(s.notes)}</p>` : ''}
      ${sourcesHTML(s.sources)}
    </article>`;
  };
  return `<ul class="rules">${D.shopRules.map((r) => `<li>${esc(r.text)} <span class="st ${esc(r.status === 'confirmed' ? 'game-data' : r.status)}">${r.status === 'confirmed' ? 'Game data' : 'Reported'}</span> ${sourcesHTML(r.sources)}</li>`).join('')}</ul>
    <h3 class="sub">Car mod shops (${carShops().length})</h3>
    <div class="shop-dir">${carShops().map(card).join('')}</div>
    <h3 class="sub" style="margin-top:18px">Motorcycle mod shops (${bikeShops().length})</h3>
    <div class="shop-dir">${bikeShops().map(card).join('')}</div>`;
}

/* ---------------- receipt ---------------- */
function renderReceipt() {
  const items = chosenItems();
  $('#r-veh').textContent = V.name;
  let lo = 0, hi = 0, unknown = 0;
  for (const i of items) {
    if (i.price != null) { lo += i.price; hi += i.price; }
    else if (i.range) { lo += i.range[0]; hi += i.range[1]; }
    else unknown++;
  }
  $('#r-list').innerHTML = items.length ? items.map((i) => `<li><span class="rn">${esc(i.label)}</span>
    <span class="rp">${esc(i.price != null ? money(i.price) : i.range ? moneyRange(i.range) : 'unconfirmed')}</span>
    <button class="rx" type="button" data-remove="${esc(i.key)}" aria-label="Remove ${esc(i.label)}">×</button></li>`).join('')
    : '<li class="empty">Stock. Pick parts in the tabs below.</li>';
  $('#r-total').textContent = lo === hi ? money(lo) : `${money(lo)}–${money(hi)}`;
  $('#r-note').textContent = [
    unknown ? `${unknown} part${unknown > 1 ? 's have' : ' has'} no confirmed price.` : '',
    items.some((i) => i.range && i.price == null) ? 'Ranges: the exact price depends on the vehicle.' : '',
    'Prices before any GTA+ or BuckMe discounts.',
  ].filter(Boolean).join(' ');
}

/* ---------------- actions ---------------- */
function changed() {
  renderStats(); renderTabs(); renderTab(); renderReceipt(); rememberLast(B);
  viewer?.setLook(lookFor());
}

function flash(msg, ok = true) {
  const el = $('#r-msg');
  el.style.color = ok ? '' : 'var(--bad)';
  el.textContent = msg;
  clearTimeout(flash.t); flash.t = setTimeout(() => { el.textContent = ''; }, 4000);
}

function refreshSaved() {
  const list = listSaved();
  $('#saved-builds').innerHTML = `<option value="">${list.length ? `Saved builds (${list.length})` : 'No saved builds'}</option>`
    + list.map((b, i) => `<option value="${i}">${esc(b.name)} · ${esc(D.vehicleById.get(b.vehicleId)?.name || b.vehicleId)}</option>`).join('');
}

function exportBuild() {
  const items = chosenItems();
  const out = {
    app: 'Leonida Mod Selector', exported: new Date().toISOString(), build: B,
    vehicle: { id: V.id, name: V.name, class: V.class, registration: V.registration.label },
    parts: items.map((i) => ({ part: i.label, price: i.price ?? null, price_range: i.range ?? null,
      where: i.avail?.scope === 'shops' ? i.avail.shops.map((id) => D.shopById.get(id)?.name) : i.avail?.scope || 'not-confirmed' })),
  };
  $('#ex-code').value = buildCode(B);
  $('#ex-json').value = JSON.stringify(out, null, 2);
  $('#ex-msg').textContent = '';
  openDialog('#dlg-export');
}

/* ---------------- in-page dialogs (no alert/confirm/prompt, no downloads) ---------------- */
let lastFocus = null;
function openDialog(sel) {
  const d = $(sel);
  lastFocus = document.activeElement;
  for (const o of document.querySelectorAll('.dlg:not([hidden])')) if (o !== d) o.hidden = true;
  d.hidden = false;
  (d.querySelector('[data-autofocus]') || d.querySelector('textarea, input, button'))?.focus();
}
function closeDialog(d) {
  if (!d || d.hidden) return;
  d.hidden = true;
  if (lastFocus?.isConnected) lastFocus.focus();
}

/** Copy a textarea or input. writeText must run inside the click handler; when the page may not
 * write to the clipboard, the text is selected so the user can copy it themselves. */
async function copyField(field, msgEl) {
  const text = field.value;
  try {
    if (!navigator.clipboard?.writeText) throw new Error('no clipboard');
    await navigator.clipboard.writeText(text);
    msgEl.textContent = 'Copied.';
  } catch {
    field.focus();
    field.select();
    msgEl.textContent = "This page isn't allowed to copy. The text is selected: press Ctrl+C (Cmd+C on a Mac), or long-press and choose Copy.";
  }
}

function importText(text) {
  const b = parseBuildText(text, D);
  selectVehicle(b.vehicleId, b); renderList(); rememberLast(B);
  flash(`Imported "${b.name || 'build'}" for ${V.name}.`);
}

function wireActions() {
  $('#vlist').addEventListener('click', (e) => {
    const li = e.target.closest('.vitem');
    if (li) { selectVehicle(li.dataset.id); closeDrawer(); }
  });
  $('#vlist').addEventListener('keydown', (e) => {
    const li = e.target.closest('.vitem');
    if (!li) return;
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); selectVehicle(li.dataset.id); closeDrawer(); }
    const step = (el, dir) => { do el = el[dir]; while (el && !el.classList.contains('vitem')); return el; };
    if (e.key === 'ArrowDown') { e.preventDefault(); step(li, 'nextElementSibling')?.focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); step(li, 'previousElementSibling')?.focus(); }
  });

  $('#tab-panel').addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.cat) {
      const c = D.categoryById.get(t.dataset.cat);
      if (t.value === c.options[0].id) delete B.selections[c.id]; else B.selections[c.id] = t.value;
      changed();
    } else if (t.dataset.preview) {
      setPreview(t.dataset.preview, t.value);
    } else if (t.dataset.wheelkit) {
      B.wheelKit = t.checked ? t.dataset.wheelkit : null;
      changed();
    }
  });
  $('#tab-panel').addEventListener('click', (e) => {
    const t = e.target.closest('button');
    if (!t) return;
    if (t.dataset.kit) {
      const same = B.fullKit?.id === t.dataset.kit && B.fullKit.tier === t.dataset.tier;
      B.fullKit = same ? null : { id: t.dataset.kit, tier: t.dataset.tier };
      changed();
    } else if (t.dataset.kitClear) { B.fullKit = null; changed(); }
    else if (t.dataset.shop) gotoShop(t.dataset.shop);
  });
  $('#r-list').addEventListener('click', (e) => {
    const k = e.target.closest('[data-remove]')?.dataset.remove;
    if (!k) return;
    if (k === 'fk') B.fullKit = null; else if (k === 'wk') B.wheelKit = null; else delete B.selections[k.slice(2)];
    changed();
  });
  $('#btn-clear').addEventListener('click', () => {
    B.selections = {}; B.fullKit = null; B.wheelKit = null; changed(); flash('Parts cleared.');
  });
  $('#build-name').addEventListener('input', (e) => { B.name = e.target.value; rememberLast(B); });

  $('#btn-save').addEventListener('click', () => {
    if (!B.name?.trim()) B.name = `${V.name} build`;
    $('#build-name').value = B.name;
    const rec = saveBuild(B);
    if (rec) { refreshSaved(); flash(`Saved "${rec.name}" in this browser.`); }
    else flash('This page can\'t use browser storage here, so the build was not saved. Use Export and keep the build code instead.', false);
  });
  $('#saved-builds').addEventListener('change', (e) => {
    const i = e.target.value;
    if (i === '') return;
    const b = sanitize(listSaved()[Number(i)], D);
    e.target.value = '';
    if (!b) { flash('That saved build no longer matches the data.', false); return; }
    selectVehicle(b.vehicleId, b); renderList(); rememberLast(B); flash(`Loaded "${b.name}".`);
  });
  $('#btn-export').addEventListener('click', exportBuild);
  $('#btn-import').addEventListener('click', () => {
    $('#im-text').value = ''; $('#im-msg').textContent = '';
    openDialog('#dlg-import');
  });
  $('#btn-copy-code').addEventListener('click', () => copyField($('#ex-code'), $('#ex-msg')));
  $('#btn-copy-json').addEventListener('click', () => copyField($('#ex-json'), $('#ex-msg')));
  $('#im-text').addEventListener('input', () => { $('#im-msg').textContent = ''; });
  $('#btn-im-go').addEventListener('click', () => {
    try { importText($('#im-text').value); closeDialog($('#dlg-import')); }
    catch (err) { $('#im-msg').textContent = `Couldn't import: ${err.message}.`; }
  });
  $('#import-file').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    try {
      if (f.size > 2e6) throw new Error('that file is too big to be a build');
      importText(await f.text()); closeDialog($('#dlg-import'));
    } catch (err) { $('#im-msg').textContent = `Couldn't import: ${err.message}.`; }
  });
  for (const d of document.querySelectorAll('.dlg')) {
    d.addEventListener('click', (e) => { if (e.target === d || e.target.closest('[data-close]')) closeDialog(d); });
  }
  $('#paint').addEventListener('input', (e) => {
    B.paint = e.target.value; rememberLast(B); viewer?.setLook(lookFor());
  });

  $('#btn-spin').addEventListener('click', (e) => {
    const on = e.currentTarget.getAttribute('aria-pressed') !== 'true';
    e.currentTarget.setAttribute('aria-pressed', String(on));
    viewer?.setAutoSpin(on);
  });
  $('#btn-reset').addEventListener('click', () => viewer?.resetView());
  $('#btn-pv-clear').addEventListener('click', () => {
    viewer?.clearParts();
    PV = { sel: {}, status: {} };
    refreshPreviews();
  });

  $('#btn-vehicles').addEventListener('click', () => {
    const open = !$('#browser').classList.contains('open');
    $('#browser').classList.toggle('open', open);
    $('#btn-vehicles').setAttribute('aria-expanded', String(open));
    if (open) $('#q').focus();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    const open = document.querySelector('.dlg:not([hidden])');
    if (open) closeDialog(open); else closeDrawer();
  });
}

function closeDrawer() {
  $('#browser').classList.remove('open');
  $('#btn-vehicles').setAttribute('aria-expanded', 'false');
}

function gotoShop(id) {
  tab = 'shops'; renderTabs(); renderTab();
  const el = document.getElementById('shop-' + id);
  if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1300); }
}

boot();
