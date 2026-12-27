// Three.js turntable: dark garage, neon strips, orbit controls, optional auto-spin.
// By default it shows a stylised low-poly stand-in built from Three.js primitives: the body
// shape follows the vehicle class (sedan, coupe, muscle, sports, super, SUV, pickup, off-road,
// dirt bike, sports bike, chopper, scooter, ATV) and the paint, finish, rims, tyres, underglow
// and spoiler follow the build. No game models or images are used.
// Optional, for local use only: with "local_models": true in data/models.json the viewer first
// tries GLB files in /models (GLTFLoader and the part rig are then loaded on demand).
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const PINK = 0xff3d8b, CYAN = 0x29e0ff, SUN = 0xffb547;

/** Encode each path segment (names contain spaces and apostrophes). */
function urlFor(path) {
  return path.split('/').map((s) => encodeURIComponent(s)).join('/');
}

const reduceMotion = () => !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

export class Viewer {
  constructor(canvas, { localModels = false } = {}) {
    this.canvas = canvas;
    this.localModels = localModels;
    this.autoSpin = !reduceMotion();
    this.loadToken = 0;
    this.cache = new Map();
    this.rigs = new Map();   // model path -> PartRig (measured once per model)
    this.rig = null;
    this.current = null;     // { vehicle, look, procedural }
    this.dirty = true;
    this.onScreen = true;
    this.running = false;

    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.1;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07040d);
    scene.fog = new THREE.Fog(0x07040d, 14, 34);
    const pmrem = new THREE.PMREMGenerator(r);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.7;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.05, 200);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: !reduceMotion(), dampingFactor: 0.08, enablePan: false, minDistance: 2.2, maxDistance: 18, maxPolarAngle: Math.PI * 0.495 });
    this.controls.addEventListener('start', () => { this.userInteracting = true; });
    this.controls.addEventListener('end', () => { this.userInteracting = false; });
    this.controls.addEventListener('change', () => { this.dirty = true; });

    this.buildGarage();
    this.turntable = new THREE.Group();
    scene.add(this.turntable);

    this.clock = new THREE.Clock();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    // Pause rendering while the tab is hidden or the canvas is scrolled out of view.
    document.addEventListener('visibilitychange', () => this.updateLoop());
    if ('IntersectionObserver' in window) {
      new IntersectionObserver((entries) => {
        this.onScreen = entries[entries.length - 1].isIntersecting;
        this.updateLoop();
      }).observe(canvas);
    }
    this.updateLoop();
  }

  updateLoop() {
    const want = !document.hidden && this.onScreen;
    if (want === this.running) return;
    this.running = want;
    if (want) { this.clock.getDelta(); this.dirty = true; this.renderer.setAnimationLoop(() => this.tick()); }
    else this.renderer.setAnimationLoop(null);
  }

  buildGarage() {
    const s = this.scene;
    // floor: glossy dark disc + neon grid
    const floor = new THREE.Mesh(
      new THREE.CircleGeometry(16, 96),
      new THREE.MeshStandardMaterial({ color: 0x0d0917, roughness: 0.32, metalness: 0.6 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    s.add(floor);
    const grid = new THREE.GridHelper(32, 32, PINK, 0x3a1f5e);
    grid.material.transparent = true; grid.material.opacity = 0.35; grid.position.y = 0.002;
    s.add(grid);
    // turntable ring
    const ring = new THREE.Mesh(new THREE.RingGeometry(3.05, 3.15, 128),
      new THREE.MeshBasicMaterial({ color: CYAN, transparent: true, opacity: 0.9 }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.004;
    s.add(ring);
    const plate = new THREE.Mesh(new THREE.CircleGeometry(3.05, 96),
      new THREE.MeshStandardMaterial({ color: 0x150c24, roughness: 0.5, metalness: 0.4 }));
    plate.rotation.x = -Math.PI / 2; plate.position.y = 0.003; plate.receiveShadow = true;
    s.add(plate);

    // neon strip lights on the back wall arc
    const stripMat = (c) => new THREE.MeshBasicMaterial({ color: c });
    const strips = [[-6.5, 2.6, -7, PINK], [0, 3.4, -8, CYAN], [6.5, 2.6, -7, SUN]];
    for (const [x, y, z, c] of strips) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.08, 0.08), stripMat(c));
      m.position.set(x, y, z); m.lookAt(0, y, 0);
      s.add(m);
      const pl = new THREE.PointLight(c, 18, 16, 1.6);
      pl.position.set(x * 0.8, y, z * 0.6);
      s.add(pl);
    }
    s.add(new THREE.HemisphereLight(0xb7a8ff, 0x12081d, 0.8));
    const key = new THREE.DirectionalLight(0xffffff, 2.0);
    key.position.set(4, 8, 5); key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    key.shadow.bias = -0.0005;
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 20 });
    s.add(key);
    const fill = new THREE.DirectionalLight(0xcfe8ff, 0.6);
    fill.position.set(-5, 4, 6);
    s.add(fill);
    const rim = new THREE.DirectionalLight(PINK, 1.2);
    rim.position.set(-6, 3, -4);
    s.add(rim);
  }

  resize() {
    const el = this.canvas.parentElement;
    const w = el.clientWidth, h = el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.dirty = true;
  }

  tick() {
    const dt = Math.min(this.clock.getDelta(), 0.1);
    if (this.autoSpin && !this.userInteracting) { this.turntable.rotation.y += dt * 0.35; this.dirty = true; }
    if (this.controls.update()) this.dirty = true;
    if (!this.dirty) return; // nothing moved: skip the frame
    this.dirty = false;
    this.renderer.render(this.scene, this.camera);
  }

  setAutoSpin(on) { this.autoSpin = on; this.dirty = true; }

  resetView() {
    const d = this.frameDist || 7;
    this.camera.position.set(d * 0.78, d * 0.32, d * 0.78);
    this.controls.target.set(0, this.frameY || 0.6, 0);
    this.controls.update();
    this.dirty = true;
  }

  clear() {
    this.rig?.clearAll();
    this.rig = null;
    for (const c of [...this.turntable.children]) {
      this.turntable.remove(c);
      if (c.userData.procedural) disposeTree(c);
    }
    this.dirty = true;
  }

  /** Show a mod part on the current car (item = { keys, rule, folder }) or remove it (item = null). */
  async setPart(slot, item) {
    if (!this.rig) return { placed: null, noModel: true };
    return this.rig.set(slot, item);
  }

  clearParts() { this.rig?.clearAll(); this.dirty = true; }

  /**
   * Centre an object on the turntable, rest it on the floor and frame the camera.
   * Skinned GLB vehicles need current world matrices and recomputed bounds before measuring.
   */
  place(obj, keepView = false) {
    obj.position.set(0, 0, 0);
    obj.updateMatrixWorld(true);
    obj.traverse((o) => { if (o.isSkinnedMesh) { o.skeleton.update(); o.boundingBox = null; } });
    const box = new THREE.Box3().setFromObject(obj, true);
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1));
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    obj.position.x -= centre.x; obj.position.z -= centre.z; obj.position.y -= box.min.y;
    obj.traverse((o) => {
      if (!o.isMesh) return;
      if (!o.userData.noShadow) o.castShadow = true;
      o.receiveShadow = !o.userData.noShadow;
      o.frustumCulled = !o.isSkinnedMesh;
    });
    this.turntable.add(obj);
    const radius = Math.max(size.x, size.z, size.y) * 0.5;
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    this.frameDist = Math.max(3, (radius / Math.sin(fov / 2)) * 1.05);
    this.frameY = size.y * 0.42;
    this.controls.maxDistance = this.frameDist * 2.5;
    if (!keepView) this.resetView();
    this.dirty = true;
  }

  async ensureLoader() {
    if (this.loader) return this.loader;
    const [{ GLTFLoader }, { MeshoptDecoder }, { PartRig }] = await Promise.all([
      import('three/addons/loaders/GLTFLoader.js'),
      import('three/addons/libs/meshopt_decoder.module.js'),
      import('./parts.js'),
    ]);
    this.PartRig = PartRig;
    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);
    return this.loader;
  }

  /**
   * Show a vehicle. With local models on, tries vehicle.model.file, then .alt.
   * Resolves to { ok: true, path } (GLB shown) or { ok: false, procedural: true } (stand-in shown).
   */
  async show(vehicle, look = {}) {
    const token = ++this.loadToken;
    if (this.localModels) {
      const paths = [...new Set([vehicle.model?.file, vehicle.model?.alt].filter(Boolean))];
      for (const p of paths) {
        try {
          const loader = await this.ensureLoader();
          // Use the loaded scene itself: a plain clone() breaks skinned meshes.
          const gltf = this.cache.get(p) || await loader.loadAsync(urlFor(p));
          this.cache.set(p, gltf);
          if (token !== this.loadToken) return { stale: true };
          this.clear();
          this.place(gltf.scene);
          this.rig = this.rigs.get(p) || new this.PartRig(gltf.scene, loader, urlFor);
          this.rigs.set(p, this.rig);
          this.current = { vehicle, look, procedural: false };
          return { ok: true, path: p };
        } catch { /* missing file or unreadable GLB: try the next path */ }
      }
      if (token !== this.loadToken) return { stale: true };
    }
    this.clear();
    const { group, info } = buildStandIn(vehicle, look);
    this.place(group);
    this.current = { vehicle, look, procedural: true, info, lookKey: lookKey(look) };
    return { ok: false, procedural: true, info };
  }

  /** Update paint / wheels / extras on the stand-in without moving the camera. */
  setLook(look) {
    const cur = this.current;
    if (!cur?.procedural) return;
    const key = lookKey(look);
    if (key === cur.lookKey) {
      // only the colour changed: recolour in place
      if (look.paint !== cur.look.paint) {
        this.turntable.traverse((o) => { if (o.userData.paint) o.material.color.set(look.paint); if (o.userData.rimPaint) o.material.color.set(look.paint); });
        cur.look = look;
        this.dirty = true;
      }
      return;
    }
    const spin = this.turntable.rotation.y;
    this.clear();
    const { group, info } = buildStandIn(cur.vehicle, look);
    this.place(group, true);
    this.turntable.rotation.y = spin;
    Object.assign(cur, { look, info, lookKey: key });
  }
}

function disposeTree(obj) {
  obj.traverse((o) => {
    o.geometry?.dispose();
    const m = o.material;
    if (Array.isArray(m)) m.forEach((x) => x.dispose()); else m?.dispose?.();
  });
}

/** Everything that changes geometry; the paint colour alone is handled by recolouring. */
const lookKey = (l) => JSON.stringify({ ...l, paint: FINISH[l.finish]?.tint ? l.paint : undefined });

/* =====================================================================================
   Procedural stand-ins. Stylised on purpose: a low-poly body for the class, not the car.
   Cars are built along +x (front) with y up; bikes the same.
   ===================================================================================== */

// Side profiles per body style (metres). hood/ws/rw/deck are lengths along the car from the
// nose: hood, windscreen rake, roof (the rest), rear window, rear deck.
const BODY = {
  sedan:   { L: 4.85, W: 1.86, r: 0.34, clr: 0.17, nose: 0.66, belt: 0.95, tail: 0.9, hood: 1.25, ws: 0.65, rw: 0.55, deck: 0.95, roof: 1.45, fo: 0.2, ro: 0.21 },
  coupe:   { L: 4.55, W: 1.84, r: 0.34, clr: 0.16, nose: 0.62, belt: 0.9, tail: 0.86, hood: 1.3, ws: 0.72, rw: 0.78, deck: 0.7, roof: 1.34, fo: 0.19, ro: 0.2 },
  muscle:  { L: 4.95, W: 1.9, r: 0.35, clr: 0.18, nose: 0.76, belt: 0.92, tail: 0.88, hood: 1.6, ws: 0.6, rw: 0.62, deck: 1.0, roof: 1.33, fo: 0.19, ro: 0.2, scoop: true },
  sports:  { L: 4.4, W: 1.88, r: 0.33, clr: 0.13, nose: 0.52, belt: 0.82, tail: 0.84, hood: 1.4, ws: 0.78, rw: 0.85, deck: 0.5, roof: 1.22, fo: 0.19, ro: 0.2 },
  super:   { L: 4.5, W: 1.98, r: 0.33, clr: 0.11, nose: 0.46, belt: 0.76, tail: 0.82, hood: 1.15, ws: 0.92, rw: 1.25, deck: 0.45, roof: 1.12, fo: 0.2, ro: 0.2, intake: true },
  suv:     { L: 4.8, W: 1.95, r: 0.42, clr: 0.3, nose: 0.98, belt: 1.24, tail: 1.18, hood: 1.05, ws: 0.55, rw: 0.15, deck: 0.12, roof: 1.86, fo: 0.18, ro: 0.2, rails: true },
  pickup:  { L: 5.4, W: 1.98, r: 0.42, clr: 0.33, nose: 1.02, belt: 1.24, tail: 1.2, hood: 1.3, ws: 0.5, rw: 0.12, deck: 2.0, roof: 1.88, fo: 0.17, ro: 0.22, bed: 0.96 },
  offroad: { L: 4.3, W: 1.92, r: 0.47, clr: 0.42, nose: 1.08, belt: 1.28, tail: 1.22, hood: 1.0, ws: 0.32, rw: 0.08, deck: 0.1, roof: 1.98, fo: 0.15, ro: 0.17, rack: true, spare: true },
};

const CLASS_STYLE = {
  'Sedans': 'sedan', 'Coupes': 'coupe', 'Muscle Cars': 'muscle', 'Sports Cars': 'sports', 'Supercars': 'super',
  'SUVs': 'suv', 'Pickups': 'pickup', 'Off-Road Vehicles': 'offroad',
};
const BIKE_STYLE = { 'Dirt bike': 'dirt', 'Sports bike': 'sport', 'Chopper': 'chopper', 'Scooter': 'scooter', 'ATV': 'atv' };

export function styleFor(v) {
  if (v.type === 'atv') return 'atv';
  if (v.type === 'motorcycle') return BIKE_STYLE[v.bike_style] || 'sport';
  return CLASS_STYLE[v.class] || 'sedan';
}
export const STYLE_LABEL = {
  sedan: 'sedan', coupe: 'coupe', muscle: 'muscle car', sports: 'sports car', super: 'supercar', suv: 'SUV',
  pickup: 'pickup', offroad: 'off-roader', dirt: 'dirt bike', sport: 'sports bike', chopper: 'chopper', scooter: 'scooter', atv: 'ATV',
};

// Paint finishes (Respray > Paint Type) as material settings.
const FINISH = {
  stock: { metal: 0.35, rough: 0.32, coat: 0.7 },
  gloss: { metal: 0.05, rough: 0.28, coat: 1 },
  'smooth-gloss': { metal: 0.05, rough: 0.14, coat: 1 },
  'solid-matte': { metal: 0, rough: 0.9, coat: 0 },
  'solid-satin': { metal: 0.05, rough: 0.55, coat: 0.25 },
  'solid-metallic': { metal: 0.6, rough: 0.34, coat: 0.5 },
  'premium-metallic': { metal: 0.7, rough: 0.24, coat: 1 },
  'matte-metallic': { metal: 0.65, rough: 0.72, coat: 0 },
  'satin-metallic': { metal: 0.65, rough: 0.5, coat: 0.25 },
  pearlescent: { metal: 0.35, rough: 0.22, coat: 1, irid: 0.55 },
  'fine-flake-glitter': { metal: 0.8, rough: 0.3, coat: 1, sparkle: 0.3 },
  'medium-flake-glitter': { metal: 0.85, rough: 0.34, coat: 1, sparkle: 0.5 },
  'large-flake-glitter': { metal: 0.9, rough: 0.38, coat: 1, sparkle: 0.75 },
  flip: { metal: 0.6, rough: 0.22, coat: 1, irid: 1 },
  'fine-flake-glitter-flip': { metal: 0.8, rough: 0.28, coat: 1, irid: 1, sparkle: 0.3 },
  'medium-flake-glitter-flip': { metal: 0.85, rough: 0.32, coat: 1, irid: 1, sparkle: 0.5 },
  'large-flake-glitter-flip': { metal: 0.9, rough: 0.36, coat: 1, irid: 1, sparkle: 0.75 },
  'brushed-metal': { metal: 1, rough: 0.42, coat: 0, tint: 0.55 },
  chrome: { metal: 1, rough: 0.04, coat: 0, tint: 0.75 },
};

let sparkleTex = null;
function sparkleTexture() {
  // tiny random-noise roughness map so glitter finishes catch light unevenly
  if (sparkleTex) return sparkleTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'); const img = x.createImageData(64, 64);
  for (let i = 0; i < img.data.length; i += 4) { const n = 90 + Math.random() * 165; img.data[i] = img.data[i + 1] = img.data[i + 2] = n; img.data[i + 3] = 255; }
  x.putImageData(img, 0, 0);
  sparkleTex = new THREE.CanvasTexture(c);
  sparkleTex.wrapS = sparkleTex.wrapT = THREE.RepeatWrapping; sparkleTex.repeat.set(6, 6);
  return sparkleTex;
}

function paintMat(hex, finish) {
  const f = FINISH[finish] || FINISH.stock;
  const color = new THREE.Color(hex);
  if (f.tint) color.lerp(new THREE.Color(0xd8dbe2), f.tint);
  const m = new THREE.MeshPhysicalMaterial({
    color, metalness: f.metal, roughness: f.rough, clearcoat: f.coat, clearcoatRoughness: 0.06,
    iridescence: f.irid || 0, iridescenceIOR: 1.6, flatShading: false,
  });
  if (f.sparkle) { m.roughnessMap = sparkleTexture(); m.roughness = Math.min(1, f.rough + f.sparkle * 0.4); }
  return m;
}

const M = {
  glass: () => new THREE.MeshPhysicalMaterial({ color: 0x0c1622, metalness: 0.3, roughness: 0.06, clearcoat: 1, envMapIntensity: 1.4 }),
  trim: () => new THREE.MeshStandardMaterial({ color: 0x15131a, metalness: 0.2, roughness: 0.7 }),
  chrome: () => new THREE.MeshStandardMaterial({ color: 0xe6e6ee, metalness: 1, roughness: 0.08 }),
  steel: () => new THREE.MeshStandardMaterial({ color: 0x8d8f99, metalness: 0.9, roughness: 0.35 }),
  tyre: () => new THREE.MeshStandardMaterial({ color: 0x111114, metalness: 0, roughness: 0.92, side: THREE.DoubleSide }),
  seat: () => new THREE.MeshStandardMaterial({ color: 0x1b1720, metalness: 0, roughness: 0.8 }),
  head: () => new THREE.MeshStandardMaterial({ color: 0xfff6e0, emissive: 0xfff1cc, emissiveIntensity: 1.6, roughness: 0.2 }),
  tail: () => new THREE.MeshStandardMaterial({ color: 0x7a0010, emissive: 0xff1a33, emissiveIntensity: 1.2, roughness: 0.3 }),
  caliper: () => new THREE.MeshStandardMaterial({ color: 0xe0182d, metalness: 0.3, roughness: 0.4 }),
  white: () => new THREE.MeshStandardMaterial({ color: 0xf1efe8, roughness: 0.7 }),
};

function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}
const box = (w, h, d, mat, x, y, z) => mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z);

/** A cylinder from point a to point b (bike tubes, posts, forks). */
function tube(a, b, radius, mat, seg = 10) {
  const A = new THREE.Vector3(...a), Bv = new THREE.Vector3(...b);
  const len = A.distanceTo(Bv);
  const m = new THREE.Mesh(new THREE.CylinderGeometry(radius, radius, len, seg), mat);
  m.position.copy(A).add(Bv).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), Bv.clone().sub(A).normalize());
  return m;
}

/** Extrude a side profile (x, y points) across the width, centred on z = 0. */
function extrudeSide(points, width, mat, bevel = 0.06) {
  const shape = new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y)));
  const depth = Math.max(0.01, width - bevel * 2);
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: bevel > 0, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 2, curveSegments: 6 });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, mat);
}

/** Bottom-edge notch for a wheel arch, traversed from the front (x+) to the rear (x−). */
function arch(cx, cy, ra, clr, n = 9) {
  const t0 = Math.asin(Math.max(-1, Math.min(1, (clr - cy) / ra)));
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const t = t0 + ((Math.PI - 2 * t0) * i) / n;
    pts.push([cx + ra * Math.cos(t), cy + ra * Math.sin(t)]);
  }
  return pts;
}

/* ---------------- wheels ---------------- */
// Rim families (Wheels > Rim Style) as spoke layouts. Purely visual.
const RIMS = {
  stock: { n: 5, w: 0.16 }, 'rim-alloy': { n: 5, w: 0.2 }, 'rim-disc': { disc: true },
  'rim-spoked': { n: 18, w: 0.025, wire: true }, 'rim-multispoke': { n: 10, w: 0.08 }, 'rim-2-piece': { n: 5, w: 0.14, lip: true },
  'rim-forged': { n: 6, w: 0.1, split: true }, 'rim-snowflake': { n: 5, w: 0.3 }, 'rim-turbofan': { disc: true, blades: 14 },
  'rim-stamped': { disc: true, holes: 6 }, 'rim-classic': { disc: true, cap: true }, 'rim-mag': { n: 8, w: 0.16 },
  'rim-billet': { n: 12, w: 0.06 }, 'rim-plain-spinner': { disc: true, cap: true, wings: 0 }, 'rim-2-wing-spinner': { n: 6, w: 0.08, wings: 2 },
  'rim-3-wing-spinner': { n: 6, w: 0.08, wings: 3 }, 'rim-heavy-duty': { disc: true, holes: 8 }, 'rim-beadlock': { n: 6, w: 0.14, bolts: true },
  'rim-gravel': { n: 6, w: 0.22 }, 'rim-custom': { n: 7, w: 0.12 },
};

/**
 * A wheel lying in the x-y plane (axle along z): tyre plus rim, facing +z (outer side).
 * opts: { r, w, rimFrac, rim, tyre, rimMat, caliper, bike }
 */
function makeWheel(o) {
  const g = new THREE.Group();
  const { r, w } = o;
  const tyreMat = M.tyre();
  // tyre: lathe profile so it reads as rounded rubber, not a can
  const rr = r * o.rimFrac;
  const sh = o.bike ? Math.min(w * 0.5, (r - rr) * 0.9) : Math.min(0.05, w * 0.2);
  const prof = [
    new THREE.Vector2(rr, -w / 2), new THREE.Vector2(r - sh, -w / 2), new THREE.Vector2(r - sh * 0.3, -w / 2 + sh * 0.5),
    new THREE.Vector2(r, -w / 2 + sh), new THREE.Vector2(r, w / 2 - sh), new THREE.Vector2(r - sh * 0.3, w / 2 - sh * 0.5),
    new THREE.Vector2(r - sh, w / 2), new THREE.Vector2(rr, w / 2),
  ];
  const tyre = new THREE.Mesh(new THREE.LatheGeometry(prof, o.bike ? 24 : 32), tyreMat);
  tyre.rotation.x = Math.PI / 2; // lathe axis y -> z
  g.add(tyre);
  if (o.tyre === 'tyre-off-road' || o.knobby) {
    const lugs = 22;
    for (let i = 0; i < lugs; i++) {
      const a = (i / lugs) * Math.PI * 2;
      const lug = box(0.06, 0.035, w * 0.85, tyreMat, Math.cos(a) * r, Math.sin(a) * r, 0);
      lug.rotation.z = a;
      g.add(lug);
    }
  }
  if (o.tyre === 'tyre-vintage' || o.tyre === 'tyre-lowrider') {
    const ww = new THREE.Mesh(new THREE.RingGeometry(rr + (r - rr) * 0.25, rr + (r - rr) * 0.6, 32), M.white());
    ww.position.z = w / 2 + 0.002; g.add(ww);
  }
  // rim
  const spec = RIMS[o.rim] || RIMS.stock;
  const mat = o.rimMat;
  const face = w / 2 - 0.02;
  const barrelMat = M.steel(); barrelMat.side = THREE.DoubleSide;
  const barrel = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr, w * 0.9, 28, 1, true), barrelMat);
  barrel.rotation.x = Math.PI / 2; g.add(barrel);
  const back = new THREE.Mesh(new THREE.CircleGeometry(rr, 24), M.trim());
  back.position.z = -w * 0.2; g.add(back);
  const lip = new THREE.Mesh(new THREE.TorusGeometry(rr * 0.98, spec.lip ? 0.028 : 0.014, 6, 32), spec.lip ? M.chrome() : mat);
  lip.position.z = face; g.add(lip);
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(rr * 0.2, rr * 0.22, 0.05, 12), mat);
  hub.rotation.x = Math.PI / 2; hub.position.z = face; g.add(hub);
  if (spec.disc) {
    const d = new THREE.Mesh(new THREE.CylinderGeometry(rr * 0.95, rr * 0.95, 0.025, 28), mat);
    d.rotation.x = Math.PI / 2; d.position.z = face - 0.02; g.add(d);
    if (spec.holes) {
      for (let i = 0; i < spec.holes; i++) {
        const a = (i / spec.holes) * Math.PI * 2;
        const h = new THREE.Mesh(new THREE.CircleGeometry(rr * 0.13, 10), M.trim());
        h.position.set(Math.cos(a) * rr * 0.58, Math.sin(a) * rr * 0.58, face - 0.006); g.add(h);
      }
    }
    if (spec.blades) {
      for (let i = 0; i < spec.blades; i++) {
        const a = (i / spec.blades) * Math.PI * 2;
        const b = box(rr * 0.6, 0.025, 0.03, M.trim(), Math.cos(a) * rr * 0.55, Math.sin(a) * rr * 0.55, face);
        b.rotation.z = a + 0.5; g.add(b);
      }
    }
    if (spec.cap) {
      const cap = new THREE.Mesh(new THREE.SphereGeometry(rr * 0.35, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2), M.chrome());
      cap.rotation.x = Math.PI / 2; cap.position.z = face; g.add(cap);
    }
  } else {
    const n = spec.n;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const len = rr * 0.8;
      const add = (ang, wd) => {
        const s = box(len, rr * wd, 0.035, mat, Math.cos(ang) * (rr * 0.2 + len / 2), Math.sin(ang) * (rr * 0.2 + len / 2), face - (spec.wire ? (i % 2) * 0.03 : 0));
        s.rotation.z = ang; g.add(s);
      };
      if (spec.split) { add(a - 0.09, spec.w * 0.6); add(a + 0.09, spec.w * 0.6); } else add(a, spec.w);
    }
  }
  if (spec.bolts) {
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      g.add(box(0.025, 0.025, 0.03, M.chrome(), Math.cos(a) * rr * 0.9, Math.sin(a) * rr * 0.9, face + 0.01));
    }
  }
  if (spec.wings != null) {
    for (let i = 0; i < spec.wings; i++) {
      const a = (i / Math.max(1, spec.wings)) * Math.PI * 2;
      const wing = box(rr * 0.85, rr * 0.16, 0.02, M.chrome(), Math.cos(a) * rr * 0.42, Math.sin(a) * rr * 0.42, face + 0.04);
      wing.rotation.z = a; g.add(wing);
    }
  }
  if (o.caliper) {
    const c = box(0.1, rr * 0.5, 0.06, M.caliper(), rr * 0.55, rr * 0.25, -0.02);
    c.rotation.z = 0.6; g.add(c);
  }
  return g;
}

function wheelOptions(v, look, base) {
  let r = base.r, w = base.w;
  const size = /^size-(\d+)$/.exec(look.rimSize || '')?.[1];
  let rimFrac = base.rimFrac + (size ? Number(size) * 0.007 : 0);
  if (look.wheelKit === 'wk-donk') { r *= 1.22; rimFrac = Math.max(rimFrac, 0.8); }
  if (look.tyre === 'tyre-lowrider') { rimFrac = Math.max(rimFrac, 0.7); w *= 0.9; }
  if (look.tyre === 'tyre-racing' || look.tyre === 'tyre-drift' || look.wheelKit === 'wk-track-racing') w *= 1.08;
  rimFrac = Math.min(0.86, rimFrac);
  const rimMat = look.rimColour === 'custom' ? paintMat(look.paint, 'gloss') : (look.rim === 'rim-stamped' || look.rim === 'rim-heavy-duty') ? M.steel() : M.chrome();
  rimMat.metalness = look.rimColour === 'custom' ? 0.4 : rimMat.metalness;
  if (look.rimColour === 'custom') rimMat.userData.isRimPaint = true;
  return { r, w, rimFrac, rim: look.rim || 'stock', tyre: look.tyre, rimMat, caliper: look.calipers === 'fitted', bike: base.bike, knobby: base.knobby };
}

function tagPaint(root, mat) {
  root.traverse((o) => {
    if (o.isMesh && o.material === mat) o.userData.paint = true;
    if (o.isMesh && o.material?.userData?.isRimPaint) o.userData.rimPaint = true;
  });
}

/* ---------------- underglow ---------------- */
let glowTex = null;
function glowTexture() {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  glowTex = new THREE.CanvasTexture(c);
  return glowTex;
}
function glowPatch(w, d, x, z, color) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d),
    new THREE.MeshBasicMaterial({ color, map: glowTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  m.rotation.x = -Math.PI / 2; m.position.set(x, 0.012, z);
  m.userData.noShadow = true;
  return m;
}

/* ---------------- cars ---------------- */
function buildCar(v, look, style) {
  const P = { ...BODY[style] };
  const g = new THREE.Group();
  const paint = paintMat(look.paint, look.finish);
  if (look.wheelKit === 'wk-lowered' || look.tyre === 'tyre-lowrider') P.clr -= 0.05;
  const lift = look.wheelKit === 'wk-raised' ? 0.12 : look.wheelKit === 'wk-donk' ? 0.22 : 0;

  const { L, W, r, clr, nose, belt, tail, hood, ws, rw, deck, roof } = P;
  const xf = L / 2, xr = -L / 2;
  const wf = xf - P.fo * L, wr = xr + P.ro * L;
  // top edge from the tail forward; pickups get a low bed floor behind the cab
  const mid = [xf - Math.min(0.4, hood * 0.35), nose + (belt - nose) * 0.6];
  const top = P.bed
    ? [[xr, P.bed], [xr + deck - 0.02, P.bed], [xr + deck, belt], [xf - hood, belt], mid, [xf, nose]]
    : [[xr, tail], [xr + Math.min(0.25, deck * 0.4), Math.max(tail, belt - 0.03)], [xr + deck, belt], [xf - hood, belt], mid, [xf, nose]];
  const topAt = (x) => {
    for (let i = 0; i < top.length - 1; i++) {
      const [ax, ay] = top[i], [bx, by] = top[i + 1];
      if (bx - ax > 1e-6 && x >= ax && x <= bx) return ay + ((x - ax) / (bx - ax)) * (by - ay);
    }
    return belt;
  };
  // arch radius: clear the tyre, but never break through the hood or deck line
  const ra = (x) => Math.max(r + 0.015, Math.min(r + 0.07, topAt(x) - r - 0.05));
  const pts = [[xf, clr + 0.12], [xf - 0.2, clr], ...arch(wf, r, ra(wf), clr), ...arch(wr, r, ra(wr), clr), [xr + 0.15, clr], [xr, clr + 0.12], ...top];
  const body = extrudeSide(pts, W, paint, 0.07);
  g.add(body);

  // glasshouse (tinted) with a painted roof panel and pillars
  const gw = W * 0.8;
  const x1 = xf - hood, x2 = xf - hood - ws, x4 = xr + deck, x3 = x4 + rw;
  const dome = 0.035;
  const glass = extrudeSide([[x1, belt - 0.02], [x2, roof], [(x2 + x3) / 2, roof + dome], [x3, roof], [x4, belt - 0.02]], gw, M.glass(), 0.05);
  g.add(glass);
  const roofPanel = extrudeSide([[x2 - 0.04, roof - 0.03], [x2 - 0.02, roof + 0.02], [(x2 + x3) / 2, roof + dome + 0.025], [x3 + 0.02, roof + 0.02], [x3 + 0.04, roof - 0.03]], gw + 0.03, paint, 0.03);
  g.add(roofPanel);
  // A and C pillars (painted strips along the glass edges)
  for (const s of [-1, 1]) {
    const z = s * (gw / 2 + 0.005);
    const a = tube([x1, belt, z], [x2, roof, z], 0.035, paint, 6);
    const c = tube([x4, belt, z], [x3, roof, z], 0.045, paint, 6);
    g.add(a, c);
    if (ws + rw < (L - hood - deck) * 0.7) g.add(tube([(x2 + x3) / 2 + 0.1, belt, z], [(x2 + x3) / 2 + 0.1, roof, z], 0.035, paint, 6));
    // mirror
    g.add(box(0.12, 0.08, 0.14, paint, x1 - 0.05, belt + 0.06, s * (W / 2 + 0.04)));
  }

  // front: grille, lights, bumper strip; rear: lights, bumper strip
  const trim = M.trim();
  g.add(box(0.05, Math.max(0.08, nose - clr - 0.28), W * 0.5, trim, xf + 0.035, clr + 0.12 + (nose - clr - 0.2) / 2, 0));
  g.add(box(0.06, 0.08, W * 0.9, trim, xf + 0.03, clr + 0.08, 0));
  g.add(box(0.06, 0.08, W * 0.9, trim, xr - 0.03, clr + 0.08, 0));
  for (const s of [-1, 1]) {
    g.add(box(0.05, 0.07, W * 0.18, M.head(), xf + 0.03, nose - 0.08, s * W * 0.36));
    g.add(box(0.05, 0.07, W * 0.2, M.tail(), xr - 0.035, tail - 0.1, s * W * 0.36));
  }
  for (const o of g.children) if (o.material?.emissive && o.material.emissiveIntensity > 1) o.userData.noShadow = true;
  if (P.scoop) g.add(box(0.5, 0.07, 0.42, paint, xf - hood * 0.5, belt - 0.02 + (nose - belt) * 0.3 + 0.08, 0));
  if (P.intake) for (const s of [-1, 1]) g.add(box(0.45, 0.16, 0.04, trim, wr + 0.55, clr + 0.4, s * (W / 2 + 0.005)));
  if (P.rails) for (const s of [-1, 1]) g.add(box((x2 - x3) * 0.8, 0.04, 0.04, M.steel(), (x2 + x3) / 2, roof + 0.07, s * gw * 0.42));
  if (P.rack) {
    g.add(box((x2 - x3) * 0.75, 0.04, gw * 0.9, M.trim(), (x2 + x3) / 2, roof + 0.12, 0));
    for (const s of [-1, 1]) for (const t of [-0.3, 0.3]) g.add(box(0.04, 0.12, 0.04, trim, (x2 + x3) / 2 + t * (x2 - x3), roof + 0.06, s * gw * 0.42));
  }
  if (P.bed) {
    // bed walls and tailgate on top of the low bed floor
    for (const s of [-1, 1]) g.add(box(deck - 0.06, belt - P.bed, 0.07, paint, xr + deck / 2, P.bed + (belt - P.bed) / 2, s * (W / 2 - 0.07)));
    g.add(box(0.07, belt - P.bed, W - 0.1, paint, xr + 0.04, P.bed + (belt - P.bed) / 2, 0));
    g.add(box(deck - 0.1, 0.02, W - 0.24, trim, xr + deck / 2, P.bed + 0.01, 0));
  }
  if (P.spare) {
    const sp = makeWheel({ r: r * 0.9, w: 0.24, rimFrac: 0.55, rim: 'rim-gravel', rimMat: M.steel(), knobby: true });
    sp.rotation.y = -Math.PI / 2; sp.position.set(xr - 0.14, (belt + clr) / 2 + 0.15, 0); g.add(sp);
  }
  if (look.spoiler === 'fitted') {
    if (['suv', 'offroad', 'pickup'].includes(style)) {
      g.add(box(0.25, 0.04, gw, paint, x3 - 0.1, roof + 0.03, 0));
    } else {
      const wy = Math.max(belt, tail) + 0.25;
      g.add(box(0.32, 0.04, W * 0.92, paint, xr + 0.22, wy, 0));
      for (const s of [-1, 1]) g.add(box(0.06, wy - belt, 0.04, trim, xr + 0.25, belt + (wy - belt) / 2, s * W * 0.32));
    }
  }

  // wheels
  const wo = wheelOptions(v, look, { r, w: style === 'super' || style === 'muscle' ? 0.3 : 0.26, rimFrac: style === 'offroad' || style === 'pickup' ? 0.55 : 0.62 });
  for (const [x, rear] of [[wf, false], [wr, true]]) {
    for (const s of [-1, 1]) {
      const opts = { ...wo };
      if (rear && (look.tyre === 'tyre-drag' || look.wheelKit === 'wk-drag')) { opts.r = wo.r * 1.08; opts.w = wo.w * 1.5; }
      const wheel = makeWheel(opts);
      const wr2 = opts.r;
      wheel.position.set(x, wr2, s * (W / 2 - opts.w / 2 + 0.03));
      if (s < 0) wheel.rotation.y = Math.PI; // rim face outwards on both sides
      wheel.userData.wheel = true;
      g.add(wheel);
    }
  }
  // lift the body (not the wheels) for raised / donk kits; drag tyres raise the tail a bit
  if (lift) for (const o of g.children) if (!o.userData.wheel) o.position.y += lift;

  if (look.underglow === 'front') g.add(glowPatch(1.6, W * 1.3, xf - 0.5, 0, PINK));
  if (look.underglow === 'sides') for (const s of [-1, 1]) g.add(glowPatch(L * 0.85, 0.9, 0, s * W * 0.5, PINK));

  tagPaint(g, paint);
  return g;
}

/* ---------------- bikes ---------------- */
function buildBike(v, look, style) {
  const g = new THREE.Group();
  const paint = paintMat(look.paint, look.finish);
  const frameMat = style === 'chopper' ? M.chrome() : M.trim();
  const D = {
    dirt:    { wb: 1.48, rf: 0.41, rr: 0.39, wf: 0.09, wr: 0.12, rake: 0.47, seat: 0.95, head: 1.02 },
    sport:   { wb: 1.4, rf: 0.31, rr: 0.31, wf: 0.12, wr: 0.18, rake: 0.42, seat: 0.82, head: 0.92 },
    chopper: { wb: 1.78, rf: 0.36, rr: 0.34, wf: 0.09, wr: 0.2, rake: 0.72, seat: 0.66, head: 0.98 },
    scooter: { wb: 1.3, rf: 0.22, rr: 0.22, wf: 0.11, wr: 0.12, rake: 0.4, seat: 0.78, head: 0.95 },
  }[style];
  const xf = D.wb / 2, xr = -D.wb / 2;
  const wheelLook = { ...look, rimSize: null, wheelKit: null };
  const fW = makeWheel({ ...wheelOptions(v, wheelLook, { r: D.rf, w: D.wf, rimFrac: style === 'scooter' ? 0.6 : 0.72, bike: true, knobby: style === 'dirt' }), caliper: false });
  const rW = makeWheel({ ...wheelOptions(v, wheelLook, { r: D.rr, w: D.wr, rimFrac: style === 'scooter' ? 0.6 : 0.72, bike: true, knobby: style === 'dirt' }), caliper: false });
  fW.position.set(xf, D.rf, 0); rW.position.set(xr, D.rr, 0);
  g.add(fW, rW);

  // fork: from the front axle up and back to the steering head
  const headX = xf - Math.sin(D.rake) * (D.head - D.rf) / Math.cos(D.rake) * 0.9;
  const head = [headX, D.head, 0];
  for (const s of [-1, 1]) g.add(tube([xf, D.rf, s * 0.07], [headX, D.head, s * 0.07], 0.022, M.chrome(), 8));
  // handlebars
  const barY = D.head + (style === 'chopper' ? 0.38 : style === 'sport' ? 0.02 : 0.12);
  const barX = headX - (style === 'sport' ? 0.04 : 0.1);
  g.add(tube([barX, barY, -0.36], [barX, barY, 0.36], 0.016, M.trim(), 8));
  if (style === 'chopper') for (const s of [-1, 1]) g.add(tube([headX, D.head, s * 0.08], [barX, barY, s * 0.3], 0.016, M.chrome(), 8));
  // swingarm and frame
  const pivot = [xr + D.wb * 0.38, D.rr + 0.12, 0];
  for (const s of [-1, 1]) g.add(tube([xr, D.rr, s * 0.08], [pivot[0], pivot[1], s * 0.08], 0.03, M.steel(), 8));
  g.add(tube(head, pivot, 0.035, frameMat, 8));
  g.add(tube([headX - 0.05, D.head - 0.1, 0], [pivot[0] + 0.05, D.rr + 0.05, 0], 0.03, frameMat, 8));
  // engine block between the wheels
  if (style !== 'scooter') {
    const eng = box(style === 'chopper' ? 0.42 : 0.36, 0.3, 0.26, style === 'chopper' ? M.chrome() : M.steel(), (xf + xr) / 2 + 0.05, D.rr + 0.12, 0);
    g.add(eng);
    if (style === 'chopper') for (const t of [-0.12, 0.12]) { const cyl = tube([(xf + xr) / 2 + t, D.rr + 0.2, 0], [(xf + xr) / 2 + t * 2, D.rr + 0.45, 0], 0.07, M.chrome(), 10); g.add(cyl); }
    // exhaust
    g.add(tube([(xf + xr) / 2, D.rr + 0.05, 0.16], [xr - 0.05, D.rr + (style === 'dirt' ? 0.45 : 0.12), 0.16], 0.04, M.chrome(), 10));
  }
  const seatMat = M.seat();
  if (style === 'dirt') {
    g.add(extrudeSide([[headX - 0.05, D.head - 0.08], [headX - 0.45, D.head - 0.02], [xr + 0.25, D.seat], [xr - 0.05, D.seat + 0.08], [xr + 0.1, D.seat - 0.08], [headX - 0.4, D.head - 0.25]], 0.26, paint, 0.04));
    g.add(box(0.85, 0.06, 0.2, seatMat, (headX + xr) / 2 - 0.1, D.seat + 0.02, 0));
    g.add(extrudeSide([[xf + 0.3, D.rf + 0.34], [xf - 0.2, D.rf + 0.4], [xf - 0.25, D.rf + 0.34], [xf + 0.25, D.rf + 0.3]], 0.16, paint, 0.02)); // high front fender
    g.add(box(0.03, 0.2, 0.22, M.white(), headX + 0.1, D.head + 0.02, 0)); // number board
  } else if (style === 'sport') {
    // full fairing wrapping the front and tank, tail raked up
    g.add(extrudeSide([[xf - 0.12, D.rf + 0.18], [xf - 0.02, D.head - 0.05], [headX - 0.05, D.head + 0.12], [headX - 0.4, D.head + 0.02], [pivot[0] + 0.05, D.seat - 0.05], [pivot[0] + 0.15, D.rr + 0.15], [xf - 0.5, D.rf + 0.05]], 0.38, paint, 0.05));
    g.add(extrudeSide([[headX - 0.02, D.head + 0.1], [headX - 0.14, D.head + 0.27], [headX - 0.24, D.head + 0.06]], 0.22, M.glass(), 0.02));
    g.add(extrudeSide([[pivot[0] + 0.05, D.seat - 0.06], [xr + 0.05, D.seat + 0.12], [xr - 0.06, D.seat + 0.14], [xr + 0.1, D.seat - 0.04]], 0.24, paint, 0.03));
    g.add(box(0.42, 0.06, 0.24, seatMat, pivot[0] - 0.05, D.seat, 0));
  } else if (style === 'chopper') {
    const tank = new THREE.Mesh(new THREE.SphereGeometry(0.2, 18, 12), paint);
    tank.scale.set(1.5, 0.6, 0.7); tank.position.set(headX - 0.3, D.head - 0.04, 0); g.add(tank);
    g.add(box(0.45, 0.07, 0.3, seatMat, pivot[0] - 0.05, D.seat, 0));
    g.add(tube([pivot[0] - 0.3, D.seat + 0.05, 0], [pivot[0] - 0.36, D.seat + 0.45, 0], 0.018, M.chrome(), 8)); // sissy bar
    const fender = new THREE.Mesh(new THREE.TorusGeometry(D.rr + 0.05, 0.1, 6, 18, Math.PI * 0.75), paint);
    fender.position.set(xr, D.rr, 0); fender.rotation.z = Math.PI * 0.2; fender.scale.z = 1.3; g.add(fender);
  } else {
    // scooter: step-through body with leg shield, floor and rounded rear
    g.add(extrudeSide([[xf - 0.12, D.rf + 0.12], [headX, D.head], [headX - 0.12, D.head], [xf - 0.5, D.rf + 0.2], [xf - 0.55, D.rf + 0.02], [pivot[0] + 0.1, D.rf + 0.02], [pivot[0], D.seat - 0.12], [xr - 0.05, D.seat - 0.05], [xr - 0.12, D.rr + 0.15], [xr + 0.3, D.rr + 0.05], [xf - 0.3, D.rf - 0.05]], 0.4, paint, 0.06));
    g.add(box(0.55, 0.08, 0.28, seatMat, pivot[0] - 0.2, D.seat, 0));
    g.add(box(0.06, 0.08, 0.12, M.head(), headX + 0.04, D.head - 0.08, 0));
  }
  if (style !== 'scooter') g.add(box(0.05, 0.07, 0.1, M.head(), headX + 0.08, D.head - 0.05, 0));
  g.add(box(0.04, 0.05, 0.1, M.tail(), xr - 0.02, D.seat + (style === 'sport' ? 0.08 : -0.05), 0));
  if (look.underglow && look.underglow !== 'none') g.add(glowPatch(D.wb, 0.6, 0, 0, PINK));
  tagPaint(g, paint);
  return g;
}

function buildAtv(v, look) {
  const g = new THREE.Group();
  const paint = paintMat(look.paint, look.finish);
  const wb = 1.18, tr = 0.92, r = 0.3;
  const wo = wheelOptions(v, look, { r, w: 0.24, rimFrac: 0.55, knobby: true });
  for (const x of [wb / 2, -wb / 2]) for (const s of [-1, 1]) {
    const w = makeWheel({ ...wo, tyre: wo.tyre || 'tyre-off-road' });
    w.position.set(x, r, s * (tr / 2)); if (s < 0) w.rotation.y = Math.PI; g.add(w);
  }
  // chassis, fenders, seat, bars, racks
  g.add(box(wb * 0.9, 0.14, 0.42, M.trim(), 0, r + 0.08, 0));
  const fender = [[0.95, 0.62], [0.55, 0.78], [0.25, 0.7], [-0.25, 0.7], [-0.55, 0.78], [-0.95, 0.62], [-0.9, 0.52], [0.9, 0.52]];
  g.add(extrudeSide(fender, 1.08, paint, 0.05));
  g.add(extrudeSide([[0.3, 0.72], [0.2, 0.98], [0.0, 1.0], [-0.1, 0.76]], 0.34, paint, 0.04)); // tank
  g.add(box(0.6, 0.1, 0.34, M.seat(), -0.32, 0.82, 0));
  g.add(tube([0.25, 0.95, 0], [0.35, 1.08, 0], 0.025, M.trim(), 8));
  g.add(tube([0.36, 1.1, -0.36], [0.36, 1.1, 0.36], 0.018, M.trim(), 8));
  for (const x of [0.78, -0.8]) g.add(box(0.32, 0.03, 0.8, M.steel(), x, 0.86, 0));
  for (const s of [-1, 1]) g.add(box(0.04, 0.07, 0.12, M.head(), 0.96, 0.62, s * 0.22));
  if (look.underglow && look.underglow !== 'none') g.add(glowPatch(1.6, 1.2, 0, 0, PINK));
  tagPaint(g, paint);
  return g;
}

/** Build the stand-in group for a vehicle and its look. */
export function buildStandIn(v, look = {}) {
  const style = styleFor(v);
  const l = { paint: '#b0122e', ...look };
  if (!/^#[0-9a-f]{6}$/i.test(l.paint)) l.paint = '#b0122e';
  const group = style === 'atv' ? buildAtv(v, l) : v.type === 'motorcycle' ? buildBike(v, l, style) : buildCar(v, l, style);
  group.userData.procedural = true;
  return { group, info: { style, label: STYLE_LABEL[style] } };
}
