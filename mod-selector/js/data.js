// Loads every JSON file in /data and builds lookup maps.
const FILES = ['vehicles', 'mods', 'pro-builds', 'shops', 'sources', 'stat-model', 'models'];

export async function loadData() {
  const out = {};
  await Promise.all(FILES.map(async (name) => {
    const res = await fetch(`data/${name}.json`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`data/${name}.json: HTTP ${res.status}`);
    out[name] = await res.json();
  }));

  const vehicles = out.vehicles.vehicles;
  // A user-edited models.json overrides the model path carried in vehicles.json.
  for (const v of vehicles) {
    const m = out.models.map?.[v.id];
    if (m) v.model = { ...v.model, file: m.file || v.model.file, alt: m.alt || v.model.alt };
  }

  // Optional: mod-part models (data/parts.json) and which of them tools/get_parts.mjs has downloaded.
  const optional = async (url) => {
    try { const r = await fetch(url, { cache: 'no-cache' }); return r.ok ? await r.json() : null; } catch { return null; }
  };
  // Only with "local_models": true in data/models.json; the published page has no models, so it skips them.
  const localModels = out.models.local_models === true;
  const [parts, have] = localModels
    ? await Promise.all([optional('data/parts.json'), optional('models/parts/have.json')])
    : [null, null];
  const haveSet = have?.present ? new Set(Object.entries(have.present).flatMap(([f, keys]) => keys.map((k) => `${f}/${k}`))) : null;

  const shops = out.shops.shops;
  const categories = [];
  for (const tab of out.mods.tabs) {
    for (const c of tab.categories) { c.tab = tab.id; categories.push(c); }
  }
  return {
    vehicles,
    vehicleById: new Map(vehicles.map((v) => [v.id, v])),
    mods: out.mods,
    categories,
    categoryById: new Map(categories.map((c) => [c.id, c])),
    proBuilds: out['pro-builds'],
    kitById: new Map([...out['pro-builds'].full_kits, ...out['pro-builds'].wheel_kits].map((k) => [k.id, k])),
    shops,
    shopRules: out.shops.rules,
    shopById: new Map(shops.map((s) => [s.id, s])),
    sources: out.sources.sources,
    statModel: out['stat-model'],
    localModels,    // true only when data/models.json opts in to GLB files in /models
    vehicleChecks: out.vehicles.vehicle_checks || null,
    generated: out.vehicles.generated || null,
    parts,          // null if data/parts.json is missing
    partsHave: haveSet, // null if models/parts/have.json is missing (nothing downloaded yet, or an old downloader)
  };
}

/** Does a category apply to this vehicle? */
export function appliesTo(category, vehicle) {
  return !category.applies_to || category.applies_to.includes(vehicle.type);
}
