// Estimated menu-meter changes from performance parts.
//
// The game menu shows five 0-10 meters. LeonidaPedia's handling data lets us fit them:
//   Speed        ≈ a + b · gearbox top speed (km/h)          (r ≈ 0.92 cars, 0.996 bikes)
//   Acceleration ≈ a + b · ln(peak power / mass)             (r ≈ 0.98 cars, 0.99 bikes)
// Reported part effects (torque +N·m or +%, top speed +%) are pushed through those fits.
// Power scales with torque at the same rpm, so ΔAccel = b · ln(T' / T).
// Every number this returns is an estimate, shown with a range, never as game data.

export const STAT_KEYS = [
  ['speed', 'Speed'],
  ['acceleration', 'Acceleration'],
  ['asphalt', 'Asphalt handling'],
  ['offroad', 'Off-road handling'],
  ['strength', 'Strength'],
];

function fitsFor(vehicle, model) {
  return vehicle.type === 'car' ? model.fits.car : model.fits.bike;
}

/** Sum the effects of the selected options into [lo, hi] totals. */
export function collectEffects(selections, categoryById) {
  const tot = { torque_add: [0, 0], torque_pct: [0, 0], top_pct: [0, 0], shift_pct: [0, 0], temporary: false, parts: 0 };
  for (const [catId, optId] of Object.entries(selections || {})) {
    const cat = categoryById.get(catId);
    const opt = cat?.options.find((o) => o.id === optId);
    const e = opt?.effect;
    if (!e) continue;
    let used = false;
    for (const k of ['torque_add', 'torque_pct', 'top_pct', 'shift_pct']) {
      if (e[k]) { tot[k][0] += e[k][0]; tot[k][1] += e[k][1]; used = true; }
    }
    if (e.temporary) tot.temporary = true;
    if (used) tot.parts++;
  }
  return tot;
}

/** Returns { speed:[dlo,dhi], acceleration:[dlo,dhi] } or null when the vehicle has no handling data. */
export function estimate(vehicle, effects, statModel) {
  const h = vehicle.handling;
  if (!h || !h.gearbox_top_kmh || !h.peak_torque_nm || !vehicle.stats) return null;
  const f = fitsFor(vehicle, statModel);
  const sp = (pct) => f.speed_vs_gearbox_kmh.slope * h.gearbox_top_kmh * (pct / 100);
  const ac = (add, pct) => {
    const t0 = h.peak_torque_nm;
    const t1 = (t0 + add) * (1 + pct / 100);
    return f.accel_vs_ln_kw_per_kg.slope * Math.log(t1 / t0);
  };
  return {
    speed: [sp(effects.top_pct[0]), sp(effects.top_pct[1])],
    acceleration: [ac(effects.torque_add[0], effects.torque_pct[0]), ac(effects.torque_add[1], effects.torque_pct[1])],
  };
}

/** Check the model against the few menu readings guides have published. */
export function validation(vehicleById, statModel) {
  const rows = [];
  const cases = [
    { id: 'ganado', label: "'70 Vapid Ganado, Engine Stage 1", eff: { torque_add: [40, 40], torque_pct: [0, 0], top_pct: [4, 4] }, reported: [0.3, 0.3], src: 'mmoexp' },
    { id: 'ganado', label: "'70 Vapid Ganado, intake air filter", eff: { torque_add: [15, 20], torque_pct: [0, 0], top_pct: [0, 0] }, reported: [0.1, 0.1], src: 'everygaragestat' },
  ];
  for (const c of cases) {
    const v = vehicleById.get(c.id);
    if (!v) continue;
    const e = estimate(v, c.eff, statModel);
    if (e) rows.push({ label: c.label, est: [e.speed, e.acceleration], reported: c.reported, src: c.src });
  }
  return rows;
}
