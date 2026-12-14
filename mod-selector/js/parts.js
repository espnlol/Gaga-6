// Puts LeonidaPedia mod-part models on a loaded vehicle.
//
// The part files are centred on their own bounding box, so where they sat on the car is lost.
// We get it back three ways, best first:
//   exact   the part file still carries its root node offset (vehicle origin -> part), so
//           position = car's chassis bone - that offset;
//   fitted  a placement rule per part type, measured against the car's own skeleton and the
//           stock geometry skinned to each bone (bumper_f, bonnet, boot, roof, sills, wheels...);
//   beside  no rule fits: shown on the floor next to the car, labelled as such.
// Rims and tyres replace the stock wheel meshes, which the car files name (rim_..._hi@wheel_lf).
// Stock parts that a part replaces are hidden by collapsing their bone (scale ~0), and restored after.
import * as THREE from 'three';

const V3 = () => new THREE.Vector3();
// _l/_lf/_lr = left, _r/_rf/_rr = right; dside/pside = driver/passenger side (left/right in Leonida)
const sideOf = (key) => (/dside/.test(key) ? 'l' : /pside/.test(key) ? 'r'
  : /_(l|lf|lr)(_|$)/.test(key) ? 'l' : /_(r|rf|rr)(_|$)/.test(key) ? 'r' : null);

// Typical leftover error of each fitting rule against the game's own placement (tools/measure_parts.md):
// [outward, up, forward] in metres, added after the rule. Only rules with at least 3 measured parts.
const RULE_FIX = {
  canard: [0.036, 0.010, -0.293], sidestep: [-0.068, 0.047, 0.137], 'skirt-split': [-0.018, 0.045, 0.001],
  'roof-lights': [0, -0.012, 0.020], mirror: [0.099, 0.028, 0.001], 'bar-r': [0, -0.126, 0.131],
  skidplate: [0, 0.139, -0.315], cage: [0, 0.011, 0.161], snorkel: [-0.188, 0.104, 0.089], bullbar: [0, 0.193, -0.016],
  'bar-f': [0, 0.136, -0.077], 'flare-f': [0.051, 0.209, -0.010], 'roof-rack': [0, 0.006, 0.151],
  exhaust: [0.160, 0.026, -0.861], fender: [-0.023, 0.112, -0.381], skirt: [-0.011, 0.040, -0.012],
};

export class PartRig {
  static baked = new Map(); // url -> Promise<{ group, rootOffset }>

  constructor(car, loader, urlFor) {
    this.car = car;
    this.loader = loader;
    this.urlFor = urlFor;
    this.slots = new Map();      // slot -> { objs: [], hidden: [] }
    this.hideCount = new Map();  // bone name -> count
    this.measure();
  }

  /* ---------------- measuring the car ---------------- */
  measure() {
    const car = this.car;
    // updateMatrixWorld (not updateWorldMatrix): only it refreshes a skinned mesh's bindMatrixInverse,
    // and a stale one double-counts the car's own offset on the turntable.
    let top = car; while (top.parent) top = top.parent;
    top.updateMatrixWorld(true);
    const inv = car.matrixWorld.clone().invert();
    this.inv = inv;
    this.bones = new Map();
    this.rest = new Map(); // bone positions at rest, so hiding a parent bone never moves an anchor
    car.traverse((o) => {
      if (o.name && !o.isMesh && !this.bones.has(o.name)) {
        this.bones.set(o.name, o);
        this.rest.set(o.name, o.getWorldPosition(V3()).applyMatrix4(inv));
      }
    });

    // sample every skinned vertex at rest pose, in the car's local frame, tagged with its main bone
    const pts = [], boneIdx = [], boneNames = [], boneId = new Map();
    this.wheelMeshes = [];
    const v = V3();
    car.traverse((m) => {
      if (!m.isMesh) return;
      const wheel = /@(wheel_[a-z]+?)(geom|$)/.exec(m.name);
      const kind = /^(rim|tyre)_/.exec(m.name)?.[1];
      if (wheel) { if (kind) this.wheelMeshes.push({ mesh: m, wheel: wheel[1], kind, box: this.meshBox(m) }); return; }
      const g = m.geometry, pos = g.attributes.position;
      if (!pos) return;
      const si = g.attributes.skinIndex, sw = g.attributes.skinWeight;
      if (m.isSkinnedMesh) m.skeleton.update();
      const step = pos.count > 60000 ? 3 : pos.count > 20000 ? 2 : 1;
      for (let i = 0; i < pos.count; i += step) {
        v.fromBufferAttribute(pos, i);
        let name = m.parent?.name || '';
        if (m.isSkinnedMesh && si) {
          m.applyBoneTransform(i, v);
          let best = 0, bw = -1;
          for (let k = 0; k < 4; k++) { const w = sw.getComponent(i, k); if (w > bw) { bw = w; best = si.getComponent(i, k); } }
          name = m.skeleton.bones[best]?.name || name;
        }
        v.applyMatrix4(m.matrixWorld).applyMatrix4(inv);
        let id = boneId.get(name);
        if (id === undefined) { id = boneNames.length; boneNames.push(name); boneId.set(name, id); }
        pts.push(v.x, v.y, v.z); boneIdx.push(id);
      }
    });
    this.pts = new Float32Array(pts);
    this.ptBone = new Uint16Array(boneIdx);
    this.boneNames = boneNames;
    const body = new THREE.Box3();
    for (let i = 0; i < this.pts.length; i += 3) body.expandByPoint(v.set(this.pts[i], this.pts[i + 1], this.pts[i + 2]));
    this.body = body;
    this.cx = (body.min.x + body.max.x) / 2;

    // which way is forward (front bumper side) and which x is the car's left
    const bf = this.pos('bumper_f'), br = this.pos('bumper_r'), wl = this.pos('wheel_lf') || this.pos('wheel_lr');
    this.f = bf && br ? Math.sign(bf.z - br.z) || -1 : -1;
    this.s = wl ? Math.sign(wl.x - this.cx) || -1 : -1;
    this.frontZ = this.f < 0 ? body.min.z : body.max.z;
    this.rearZ = this.f < 0 ? body.max.z : body.min.z;
  }

  /** Bone position in the car's local frame. */
  pos(name) {
    const p = this.rest.get(name);
    return p ? p.clone() : null;
  }

  /** Box of the stock geometry skinned to a bone and its child bones. */
  boneBox(...names) {
    const want = new Set();
    for (const n of names) {
      const b = this.bones.get(n);
      if (!b) continue;
      b.traverse((c) => { if (c.name) want.add(c.name); });
    }
    if (!want.size) return null;
    const ids = new Set(this.boneNames.map((n, i) => (want.has(n) ? i : -1)).filter((i) => i >= 0));
    const box = new THREE.Box3(), v = V3();
    for (let i = 0, k = 0; i < this.pts.length; i += 3, k++) if (ids.has(this.ptBone[k])) box.expandByPoint(v.set(this.pts[i], this.pts[i + 1], this.pts[i + 2]));
    return box.isEmpty() ? null : box;
  }

  /**
   * The lid at one end of the car: { name, box } or null. Front-engined cars call the front lid 'bonnet' and the
   * rear one 'boot'; mid- and rear-engined cars (Thrax...) call the FRONT trunk lid 'boot'. So go by where it sits.
   */
  lid(end) {
    const cz = (this.body.min.z + this.body.max.z) / 2;
    for (const name of end === 'front' ? ['bonnet', 'boot'] : ['boot', 'bonnet']) {
      const box = this.boneBox(name);
      if (!box) continue;
      const atFront = ((box.min.z + box.max.z) / 2 - cz) * this.f > 0;
      if (atFront === (end === 'front')) return { name, box };
    }
    return null;
  }

  /** Extreme of the stock points inside a region: which = 'maxY' | 'minY' | 'minX' | 'maxX' | 'minZ' | 'maxZ'. */
  extreme(which, { x0 = -1e9, x1 = 1e9, y0 = -1e9, y1 = 1e9, z0 = -1e9, z1 = 1e9 } = {}) {
    const a = which[3].toLowerCase(), max = which.startsWith('max');
    const ax = { x: 0, y: 1, z: 2 }[a];
    let best = null;
    const P = this.pts;
    for (let i = 0; i < P.length; i += 3) {
      const x = P[i], y = P[i + 1], z = P[i + 2];
      if (x < x0 || x > x1 || y < y0 || y > y1 || z < Math.min(z0, z1) || z > Math.max(z0, z1)) continue;
      const val = P[i + ax];
      if (best === null || (max ? val > best : val < best)) best = val;
    }
    return best;
  }

  /* ---------------- loading parts ---------------- */
  async loadPart(url) {
    if (!PartRig.baked.has(url)) PartRig.baked.set(url, this.loader.loadAsync(url).then(bake));
    try { return await PartRig.baked.get(url); }
    catch (e) { PartRig.baked.delete(url); throw e; }
  }

  /**
   * Show one menu item. item = { keys: [...], rule, folder, at?: { key: [x, y, z] centre relative to the chassis bone } }.
   * Resolves to { placed: 'exact'|'fitted'|'beside'|'replaced'|'nofit', missing: [keys] }.
   */
  async set(slot, item) {
    this.remove(slot);
    if (!item) return null;
    const token = Symbol(slot);
    this.slots.set(slot, { token, objs: [], hidden: [] });
    const results = await Promise.all(item.keys.map(async (key) => {
      try { return { key, gltf: await this.loadPart(this.urlFor(`models/parts/${item.folder}/${key}.glb`)) }; }
      catch { return { key, gltf: null }; }
    }));
    const entry = this.slots.get(slot);
    if (!entry || entry.token !== token) return null; // replaced while loading
    const missing = results.filter((r) => !r.gltf).map((r) => r.key);
    const how = new Set();
    for (const { key, gltf } of results) {
      if (!gltf) continue;
      if (item.rule === 'rim' || item.rule === 'tyre') how.add(this.fitWheels(entry, gltf, item.rule));
      else how.add(this.placeBody(entry, key, gltf, item.rule, item.at?.[key]));
    }
    const placed = how.has('nofit') ? 'nofit' : how.has('beside') ? 'beside' : how.has('fitted') ? 'fitted' : how.has('replaced') ? 'replaced' : how.size ? 'exact' : null;
    return { placed, missing };
  }

  remove(slot) {
    const e = this.slots.get(slot);
    if (!e) return;
    for (const o of e.objs) o.parent?.remove(o);
    for (const n of e.hidden) this.unhide(n);
    this.slots.delete(slot);
  }

  clearAll() { for (const s of [...this.slots.keys()]) this.remove(s); }

  hide(entry, name) {
    const b = this.bones.get(name);
    if (!b) return;
    const c = (this.hideCount.get(name) || 0) + 1;
    this.hideCount.set(name, c);
    if (c === 1) { b.userData.keepScale = b.scale.clone(); b.scale.setScalar(1e-4); }
    entry.hidden.push(name);
  }

  unhide(name) {
    const c = (this.hideCount.get(name) || 0) - 1;
    this.hideCount.set(name, Math.max(0, c));
    const b = this.bones.get(name);
    if (b && c <= 0 && b.userData.keepScale) { b.scale.copy(b.userData.keepScale); delete b.userData.keepScale; }
  }

  hideMesh(entry, mesh) {
    mesh.visible = false;
    entry.objs.push({ parent: { remove: () => { mesh.visible = true; } } });
  }

  /* ---------------- body parts ---------------- */
  placeBody(entry, key, part, rule, at) {
    const obj = part.group.clone(true);
    obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    obj.updateMatrixWorld(true);
    const pb = new THREE.Box3().setFromObject(obj, true);
    if (pb.isEmpty()) return 'beside';
    const size = pb.getSize(V3());

    // exact: (1) the part's centre as measured in one of the game's stock configurations of this vehicle, or
    // (2) a non-mesh root node with an offset = where the vehicle origin sat in the part file
    const chassis = this.pos('chassis');
    let how;
    if (at && chassis && !this.noExact) {
      obj.position.set(chassis.x + at[0] - (pb.min.x + pb.max.x) / 2, chassis.y + at[1] - (pb.min.y + pb.max.y) / 2, chassis.z + at[2] - (pb.min.z + pb.max.z) / 2);
      how = 'exact';
    } else if (part.rootOffset && chassis && !this.noExact && this.attachBone(key)) {
      // the offset is measured from the bone the part hangs on, not always the chassis
      obj.position.copy(this.pos(this.attachBone(key))).sub(part.rootOffset);
      how = 'exact';
    } else {
      const t = this.rule(rule, key, size);
      if (t) {
        const at = (ax, [edge, val]) => val - (edge === 'c' ? (pb.min[ax] + pb.max[ax]) / 2 : pb[edge][ax]);
        obj.position.set(at('x', t.x), at('y', t.y), at('z', t.z));
        const fix = RULE_FIX[rule];
        if (fix) {
          const sd = sideOf(key), out = sd === 'l' ? this.s : sd === 'r' ? -this.s : 0;
          obj.position.x += out * fix[0]; obj.position.y += fix[1]; obj.position.z += this.f * fix[2];
        }
        how = 'fitted';
      } else {
        // line unplaced parts up along the car's side, front to back, so they never overlap
        let z0 = this.body.min.z;
        for (const e of [...this.slots.values()]) for (const o of e.objs) if (o.userData?.besideEnd != null) z0 = Math.max(z0, o.userData.besideEnd + 0.15);
        obj.position.set(this.s < 0 ? this.body.max.x + 0.6 - pb.min.x : this.body.min.x - 0.6 - pb.max.x,
          this.body.min.y - pb.min.y, z0 - pb.min.z);
        obj.userData.besideEnd = z0 + size.z;
        how = 'beside';
      }
    }
    if (how !== 'beside') for (const n of this.hidesFor(rule, key)) this.hide(entry, n);
    this.car.add(obj);
    entry.objs.push(obj);
    return how;
  }

  /**
   * The bone a part file's root offset is measured from, worked out by matching 1,119 parts against the game's
   * own stock configurations. null = the offset is not reliable for this kind of part (use the fitting rule).
   */
  attachBone(key) {
    const sd = sideOf(key) || 'l';
    const pick = (...names) => names.find((n) => this.rest.has(n)) || 'chassis';
    if (/exhaust_(l|r)f_/.test(key)) return pick('engineblock'); // side pipes coming off the engine
    if (/_exh(aust)?(_|$)/.test(key)) return pick(`mod_attach_exhaust_${sd}r`, 'exhaust_pipe_break');
    if (/_pickup$|_tb_|towbar|dangle_mount|flatbed|towbed/.test(key)) return pick('mod_bed_attach');
    if (/aerial/.test(key)) {
      if (/mnt_0[67]|lr_mnt_05_x2/.test(key)) return pick('mod_bed_attach');
      if (/offr_mnt_0[2-5]$/.test(key)) return pick('wing_lf');
      return 'chassis';
    }
    if (/mirror/.test(key) && this.rest.has('handlebars_mod_attach') && !/sprtbk/.test(key)) return 'handlebars_mod_attach';
    if (/snorkel/.test(key)) return pick('wing_rf');
    if (/curbfeeler.*x2_\d+_(l|r)f$/.test(key)) return pick(`wing_${sd}f`);
    if (/bullbar_light/.test(key)) return pick('bullbar_attach');
    if (/platemount_f|bumpf_\d+_platemount|plate_plinth_stock/.test(key)) return pick('bumper_f');
    if (/plate_reader.*rear_mount/.test(key)) return pick('boot');
    if (/headlightcase_lf/.test(key)) return pick('attach_spot_x2a_fs');
    if (/headlightcase_rf/.test(key)) return pick('attach_spot_x2b_fs');
    if (/_(bumr|bumper_r)_\d+$/.test(key)) return null; // plain rear bumpers: no bone explains the offset
    return 'chassis';
  }

  hidesFor(rule, key) {
    const side = sideOf(key);
    return {
      bumf: ['bumper_f'], bumr: ['bumper_r'], hood: [this.lid('front')?.name || 'bonnet'], spoiler: ['spoiler'], grille: ['grille', 'grill'],
      mirror: side ? [`mirror_${side}`] : [],
    }[rule] || [];
  }

  /** Target edges for a part of `size`: { x: [edge, value], y: [...], z: [...] }, edge = 'min'|'max'|'c'. */
  rule(rule, key, size) {
    const B = this.body, f = this.f, s = this.s, cx = this.cx;
    const zF = f < 0 ? 'min' : 'max', zB = f < 0 ? 'max' : 'min';         // part's front / back face
    const fwd = (z, d) => z + f * d;                                       // move forward by d metres
    const side = sideOf(key) || 'l';
    const out = side === 'l' ? s : -s;                                     // outward x sign for this side
    const xOut = out < 0 ? 'min' : 'max';
    const sideX = (y0, y1, z0, z1) => this.extreme(out < 0 ? 'minX' : 'maxX', { y0, y1, z0, z1 }) ?? (out < 0 ? B.min.x : B.max.x);
    const bf = this.boneBox('bumper_f'), br = this.boneBox('bumper_r');
    const frontZ = bf ? bf[zF].z : this.frontZ, rearZ = br ? br[zB].z : this.rearZ;
    const mid = (b, a) => (b.min[a] + b.max[a]) / 2;
    const wf = this.pos(`wheel_${side}f`), wr = this.pos(`wheel_${side}r`);
    const zMid = wf && wr ? (wf.z + wr.z) / 2 : (B.min.z + B.max.z) / 2;
    const span = wf && wr ? Math.abs(wf.z - wr.z) * 0.3 : 0.5;
    const roof = () => {
      const top = B.max.y;
      const zs = [this.extreme('minZ', { y0: top - 0.12, x0: cx - 0.35, x1: cx + 0.35 }), this.extreme('maxZ', { y0: top - 0.12, x0: cx - 0.35, x1: cx + 0.35 })];
      const front = f < 0 ? Math.min(...zs) : Math.max(...zs), back = f < 0 ? Math.max(...zs) : Math.min(...zs);
      return { front, back, topAt: (z0, z1) => this.extreme('maxY', { x0: cx - 0.4, x1: cx + 0.4, z0, z1 }) ?? top };
    };
    switch (rule) {
      case 'bumf': return { x: ['c', cx], y: ['min', bf ? bf.min.y : B.min.y + 0.12], z: [zF, frontZ] };
      case 'bumr': return { x: ['c', cx], y: ['min', br ? br.min.y : B.min.y + 0.12], z: [zB, rearZ] };
      case 'fender': {
        // trims and badges on the front wing (fender), above the front wheel
        if (!wf) return null;
        const sx = sideX(wf.y, wf.y + 0.5, wf.z - 0.6, wf.z + 0.6);
        return { x: [xOut, sx + out * 0.005], y: ['c', wf.y + 0.25], z: ['c', wf.z] };
      }
      case 'bar-f': return { x: ['c', cx], y: ['c', (bf ? mid(bf, 'y') : B.min.y + 0.4) - 0.03], z: [zF, fwd(frontZ, 0.08)] };
      case 'bar-r': return { x: ['c', cx], y: ['c', br ? mid(br, 'y') : B.min.y + 0.4], z: [zB, fwd(rearZ, -0.08)] };
      case 'bullbar': return { x: ['c', cx], y: ['min', (bf ? bf.min.y : B.min.y + 0.2) - 0.04], z: [zB, fwd(frontZ, 0.02)] };
      case 'skidplate': return { x: ['c', cx], y: ['max', (bf ? bf.min.y : B.min.y + 0.2) + 0.05], z: [zF, fwd(frontZ, 0.02)] };
      case 'splitter': return { x: ['c', cx], y: ['max', (bf ? bf.min.y : B.min.y + 0.15) + 0.04], z: [zF, fwd(frontZ, 0.02)] };
      case 'diffuser': return { x: ['c', cx], y: ['max', (br ? br.min.y : B.min.y + 0.2) + 0.08], z: [zB, fwd(rearZ, -0.02)] };
      case 'canard': {
        const b = bf || B;
        const edge = out < 0 ? b.min.x : b.max.x;
        return { x: [xOut, edge - out * 0.03], y: ['c', mid(b, 'y') + 0.02], z: ['c', fwd(frontZ, -0.14)] };
      }
      case 'flare-bumf': {
        const b = bf || B;
        return { x: [xOut, (out < 0 ? b.min.x : b.max.x) + out * 0.03], y: ['c', mid(b, 'y')], z: [zF, fwd(frontZ, -0.02)] };
      }
      case 'hood': {
        const b = this.lid('front')?.box;
        return b && { x: ['c', cx], y: ['min', b.min.y], z: ['c', mid(b, 'z')] };
      }
      case 'hood-lights': {
        // off-road lights bolted on the hood, at its windscreen end
        const b = this.lid('front')?.box;
        if (!b) return null;
        const zb = fwd(b[zB].z, 0.06), zf = fwd(zb, size.z);
        const top = this.extreme('maxY', { x0: cx - size.x / 2, x1: cx + size.x / 2, z0: Math.min(zb, zf), z1: Math.max(zb, zf), y1: b.max.y + 0.05 }) ?? b.max.y;
        return { x: ['c', cx], y: ['min', top - 0.01], z: [zB, zb] };
      }
      case 'deflector': {
        const b = this.lid('front')?.box;
        if (!b) return null;
        const zf = b[zF].z;
        const top = this.extreme('maxY', { x0: cx - 0.3, x1: cx + 0.3, z0: zf, z1: fwd(zf, -0.2) }) ?? b.max.y;
        return { x: ['c', cx], y: ['min', top - 0.04], z: [zF, fwd(zf, 0.02)] };
      }
      case 'spoiler': {
        const b = this.lid('rear')?.box;
        const back = b ? b[zB].z : rearZ;
        const zBack = fwd(back, 0.03), zFront = fwd(zBack, size.z);
        const top = this.extreme('maxY', { x0: cx - size.x / 2, x1: cx + size.x / 2, z0: zBack, z1: zFront, y0: B.min.y + 0.3 }) ?? (b ? b.max.y : B.max.y - 0.4);
        return { x: ['c', cx], y: ['min', top - 0.03], z: [zB, zBack] };
      }
      case 'roof-scoop': {
        const r = roof(); const zf = fwd(r.front, -0.12);
        return { x: ['c', cx], y: ['min', r.topAt(zf, fwd(zf, -size.z)) - 0.01], z: [zF, zf] };
      }
      case 'roof-vortex': {
        const r = roof(); const zb = fwd(r.back, 0.05);
        return { x: ['c', cx], y: ['min', r.topAt(zb, fwd(zb, size.z)) - 0.01], z: [zB, zb] };
      }
      case 'roof-spoiler': {
        const r = roof(); const zf = fwd(r.back, 0.15);
        return { x: ['c', cx], y: ['min', r.topAt(zf, fwd(zf, 0.25)) - 0.03], z: [zF, zf] };
      }
      case 'roof-rack': case 'roof-lights': {
        const r = roof(); const rb = this.pos('roof');
        const zc = rule === 'roof-lights' ? fwd(r.front, -size.z / 2 - 0.1) : rb ? rb.z : (r.front + r.back) / 2;
        return { x: ['c', cx], y: ['min', r.topAt(zc - size.z / 2, zc + size.z / 2) - 0.04], z: ['c', zc] };
      }
      case 'aerial': {
        const p = this.pos('mod_aerial_attach') || this.pos('aerial');
        return p && { x: ['c', p.x], y: ['min', p.y], z: ['c', p.z] };
      }
      case 'skirt': case 'skirt-split': case 'sidestep': {
        const low = B.min.y + 0.45, z0 = zMid - span, z1 = zMid + span;
        const sx = sideX(B.min.y, low, z0, z1);
        const bottom = this.extreme('minY', { z0, z1, ...(out < 0 ? { x1: sx + 0.25 } : { x0: sx - 0.25 }) }) ?? B.min.y + 0.15;
        if (rule === 'skirt') return { x: [xOut, sx + out * 0.01], y: ['min', bottom - 0.03], z: ['c', zMid] };
        if (rule === 'skirt-split') return { x: [xOut, sx + out * 0.03], y: ['max', bottom + 0.03], z: ['c', zMid] };
        return { x: [xOut, sx + out * 0.12], y: ['max', bottom + 0.02], z: ['c', zMid] };
      }
      case 'flare-f': case 'flare-r': {
        const w = rule === 'flare-f' ? wf : wr;
        if (!w) return null;
        const sx = sideX(w.y, w.y + 0.4, w.z - 0.5, w.z + 0.5);
        return { x: [xOut, sx + out * 0.05], y: ['c', w.y + 0.12], z: ['c', w.z] };
      }
      case 'exhaust': {
        const p = this.pos(`mod_attach_exhaust_${side}r`) || this.pos('mod_attach_exhaust_lr') || this.pos('exhaust') || this.pos('exhaust_2');
        if (!p) return null;
        const wide = size.x > 0.6;
        return { x: ['c', wide ? cx : p.x], y: ['c', p.y], z: [zB, fwd(p.z, -0.05)] };
      }
      case 'mirror': {
        const p = this.pos(`mirror_${side}`);
        return p && { x: ['c', p.x], y: ['c', p.y], z: ['c', p.z] };
      }
      case 'grille': {
        const b = this.boneBox('grille', 'grill');
        return b && { x: ['c', cx], y: ['c', mid(b, 'y')], z: ['c', mid(b, 'z')] };
      }
      case 'cage': {
        const seat = this.pos('seat_base_lf_mover') || this.pos('seat_dside_f');
        if (!seat) return null;
        const r = roof();
        return { x: ['c', cx], y: ['max', B.max.y - 0.06], z: ['c', (seat.z + r.back) / 2] };
      }
      case 'tow-f': { const p = this.pos('mod_towingf_attach'); return p && { x: ['c', p.x], y: ['c', p.y], z: ['c', p.z] }; }
      case 'tow-r': { const p = this.pos('mod_towingr_attach'); return p && { x: ['c', p.x], y: ['c', p.y], z: ['c', p.z] }; }
      case 'snorkel': {
        const b = this.lid('front')?.box;
        if (!b) return null;
        const zc = b[zB].z;
        const sxr = this.extreme(s < 0 ? 'maxX' : 'minX', { y0: b.min.y - 0.2, y1: b.max.y, z0: zc - 0.4, z1: zc + 0.4 }) ?? (s < 0 ? B.max.x : B.min.x);
        return { x: [s < 0 ? 'max' : 'min', sxr - s * 0.06], y: ['min', b.max.y - 0.35], z: ['c', zc] };
      }
      case 'wheeliebar': return { x: ['c', cx], y: ['min', B.min.y + 0.03], z: [zF, fwd(rearZ, 0.15)] };
      default: return null;
    }
  }

  /* ---------------- wheels ---------------- */
  fitWheels(entry, part, kind) {
    const stock = this.wheelMeshes.filter((w) => w.kind === kind);
    if (!stock.length) return 'nofit'; // this model's file doesn't name its stock wheels
    const proto = part.group;
    proto.updateMatrixWorld(true);
    const pb = new THREE.Box3().setFromObject(proto, true);
    const ps = pb.getSize(V3()), pc = pb.getCenter(V3());
    const axis = ps.x <= Math.min(ps.y, ps.z) ? 'x' : ps.z <= ps.y ? 'z' : 'y'; // the thin axis is the axle
    const byWheel = new Map();
    for (const w of stock) {
      const box = w.box;
      if (!box) continue;
      const b = byWheel.get(w.wheel) || new THREE.Box3();
      byWheel.set(w.wheel, b.union(box));
      this.hideMesh(entry, w.mesh);
    }
    for (const [wheel, box] of byWheel) {
      const size = box.getSize(V3()), c = box.getCenter(V3());
      const obj = proto.clone(true);
      // turn the part so its axle runs along the car's x axis
      const g = new THREE.Group();
      if (axis === 'z') obj.rotation.y = Math.PI / 2;
      if (axis === 'y') obj.rotation.z = Math.PI / 2;
      obj.position.copy(pc).negate().applyEuler(obj.rotation);
      g.add(obj);
      const dia = Math.max(size.y, size.z), width = size.x;
      const pdia = axis === 'x' ? Math.max(ps.y, ps.z) : axis === 'z' ? Math.max(ps.x, ps.y) : Math.max(ps.x, ps.z);
      const pw = ps[axis];
      g.scale.set(width / pw, dia / pdia, dia / pdia);
      // the outer face points away from the car's centre line
      const outward = Math.sign(c.x - this.cx) || 1;
      if (outward > 0) g.rotation.y = Math.PI;
      g.position.copy(c);
      g.traverse((o) => { if (o.isMesh) { o.castShadow = true; } });
      this.car.add(g);
      entry.objs.push(g);
    }
    return 'replaced';
  }

  meshBox(mesh) {
    const pos = mesh.geometry.attributes.position;
    if (!pos) return null;
    const box = new THREE.Box3(), v = V3();
    if (mesh.isSkinnedMesh) mesh.skeleton.update();
    for (let i = 0; i < pos.count; i += 2) {
      v.fromBufferAttribute(pos, i);
      if (mesh.isSkinnedMesh) mesh.applyBoneTransform(i, v);
      v.applyMatrix4(mesh.matrixWorld).applyMatrix4(this.inv);
      box.expandByPoint(v);
    }
    return box.isEmpty() ? null : box;
  }
}

/**
 * Turn a part file into plain static meshes at rest pose. Wheel parts (and some body parts) are skinned
 * to a small skeleton of their own; cloning those leaves them bound to bones outside the scene.
 * rootOffset: the offset of a non-mesh root node, i.e. where the vehicle origin sat (exact placement).
 */
function bake(gltf) {
  const scene = gltf.scene;
  scene.updateMatrixWorld(true);
  const root = scene.children.find((c) => !c.isMesh && c.children.length && c.position.lengthSq() > 1e-6);
  const group = new THREE.Group();
  const v = V3(), w = V3(), n = V3();
  scene.traverse((m) => {
    if (!m.isMesh) return;
    const src = m.geometry;
    const pos = src.attributes.position, nor = src.attributes.normal;
    const g = new THREE.BufferGeometry();
    const P = new Float32Array(pos.count * 3), N = nor ? new Float32Array(pos.count * 3) : null;
    if (m.isSkinnedMesh) m.skeleton.update();
    const xf = (vec, i) => { if (m.isSkinnedMesh) m.applyBoneTransform(i, vec); return vec.applyMatrix4(m.matrixWorld); };
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i);
      if (N) { n.fromBufferAttribute(nor, i); w.copy(v).addScaledVector(n, 0.01); }
      xf(v, i);
      P[i * 3] = v.x; P[i * 3 + 1] = v.y; P[i * 3 + 2] = v.z;
      if (N) { xf(w, i).sub(v).normalize(); N[i * 3] = w.x; N[i * 3 + 1] = w.y; N[i * 3 + 2] = w.z; }
    }
    g.setAttribute('position', new THREE.BufferAttribute(P, 3));
    if (N) g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
    for (const [name, a] of Object.entries(src.attributes)) if (/^(uv|uv1|uv2|color|tangent)$/.test(name)) g.setAttribute(name, a);
    if (src.index) g.setIndex(src.index);
    for (const gr of src.groups) g.addGroup(gr.start, gr.count, gr.materialIndex);
    const mesh = new THREE.Mesh(g, m.material);
    mesh.name = m.name;
    group.add(mesh);
  });
  // a root at (0,0,0), give or take quantisation noise, says nothing about where the part sat
  return { group, rootOffset: root && root.position.lengthSq() > 1e-4 ? root.position.clone() : null };
}
