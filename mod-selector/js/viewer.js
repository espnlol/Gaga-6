// Three.js turntable: dark garage, neon strips, orbit controls, optional auto-spin.
// Loads LeonidaPedia GLBs (meshopt geometry, WebP textures) from /models; falls back to a placeholder.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { PartRig } from './parts.js';

const PINK = 0xff3d8b, CYAN = 0x29e0ff, SUN = 0xffb547;

/** Encode each path segment (names contain spaces and apostrophes). */
function urlFor(path) {
  return path.split('/').map((s) => encodeURIComponent(s)).join('/');
}

export class Viewer {
  constructor(canvas) {
    this.canvas = canvas;
    this.autoSpin = true;
    this.loadToken = 0;
    this.cache = new Map();
    this.rigs = new Map();   // model path -> PartRig (measured once per model)
    this.rig = null;

    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.ACESFilmicToneMapping;
    r.toneMappingExposure = 1.05;
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFSoftShadowMap;

    const scene = this.scene = new THREE.Scene();
    scene.background = new THREE.Color(0x07040d);
    scene.fog = new THREE.Fog(0x07040d, 14, 34);
    const pmrem = new THREE.PMREMGenerator(r);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environmentIntensity = 0.55;

    this.camera = new THREE.PerspectiveCamera(32, 16 / 9, 0.05, 200);
    this.controls = new OrbitControls(this.camera, canvas);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.08, enablePan: false, minDistance: 2.2, maxDistance: 18, maxPolarAngle: Math.PI * 0.495 });
    this.controls.addEventListener('start', () => { this.userInteracting = true; });
    this.controls.addEventListener('end', () => { this.userInteracting = false; });

    this.buildGarage();
    this.turntable = new THREE.Group();
    scene.add(this.turntable);

    this.loader = new GLTFLoader();
    this.loader.setMeshoptDecoder(MeshoptDecoder);

    this.clock = new THREE.Clock();
    this.resize();
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.clock.getDelta(); });
    r.setAnimationLoop(() => this.tick());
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
    s.add(new THREE.HemisphereLight(0x8a6cff, 0x12081d, 0.55));
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(4, 8, 5); key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    Object.assign(key.shadow.camera, { left: -5, right: 5, top: 5, bottom: -5, near: 1, far: 20 });
    s.add(key);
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
  }

  tick() {
    if (document.hidden) return;
    const dt = Math.min(this.clock.getDelta(), 0.1);
    if (this.autoSpin && !this.userInteracting) this.turntable.rotation.y += dt * 0.35;
    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  setAutoSpin(on) { this.autoSpin = on; }

  resetView() {
    const d = this.frameDist || 7;
    this.camera.position.set(d * 0.78, d * 0.32, d * 0.78);
    this.controls.target.set(0, this.frameY || 0.6, 0);
    this.controls.update();
  }

  clear() {
    this.rig?.clearAll();
    this.rig = null;
    for (const c of [...this.turntable.children]) this.turntable.remove(c);
  }

  /** Show a mod part on the current car (item = { keys, rule, folder }) or remove it (item = null). */
  async setPart(slot, item) {
    if (!this.rig) return { placed: null, noModel: true };
    return this.rig.set(slot, item);
  }

  clearParts() { this.rig?.clearAll(); }

  /**
   * Centre an object on the turntable, rest it on the floor and frame the camera.
   * LeonidaPedia vehicles are skinned (parts hang off bones), so world matrices must be
   * current and skinned bounds recomputed before measuring, or the model sinks or floats.
   */
  place(obj) {
    obj.position.set(0, 0, 0);
    obj.updateMatrixWorld(true);
    obj.traverse((o) => { if (o.isSkinnedMesh) { o.skeleton.update(); o.boundingBox = null; } });
    const box = new THREE.Box3().setFromObject(obj, true);
    if (box.isEmpty()) box.set(new THREE.Vector3(-1, 0, -1), new THREE.Vector3(1, 1, 1));
    const size = box.getSize(new THREE.Vector3());
    const centre = box.getCenter(new THREE.Vector3());
    obj.position.x -= centre.x; obj.position.z -= centre.z; obj.position.y -= box.min.y;
    obj.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; o.frustumCulled = !o.isSkinnedMesh; } });
    this.turntable.add(obj);
    const radius = Math.max(size.x, size.z, size.y) * 0.5;
    const fov = THREE.MathUtils.degToRad(this.camera.fov);
    this.frameDist = Math.max(3, (radius / Math.sin(fov / 2)) * 1.05);
    this.frameY = size.y * 0.42;
    this.controls.maxDistance = this.frameDist * 2.5;
    this.resetView();
  }

  /**
   * Load a vehicle. Tries vehicle.model.file, then .alt. Resolves to
   * { ok: true, path } or { ok: false, tried: [...] } (placeholder shown).
   */
  async show(vehicle) {
    const token = ++this.loadToken;
    const paths = [...new Set([vehicle.model?.file, vehicle.model?.alt].filter(Boolean))];
    for (const p of paths) {
      try {
        // Use the loaded scene itself: a plain clone() breaks skinned meshes (they keep
        // pointing at the original, never-updated bones). Only one model is shown at a time.
        const gltf = this.cache.get(p) || await this.loader.loadAsync(urlFor(p));
        this.cache.set(p, gltf);
        if (token !== this.loadToken) return { stale: true };
        this.clear();
        this.place(gltf.scene);
        this.rig = this.rigs.get(p) || new PartRig(gltf.scene, this.loader, urlFor);
        this.rigs.set(p, this.rig);
        return { ok: true, path: p };
      } catch (err) {
        // missing file or unreadable GLB: try the next path
      }
    }
    if (token !== this.loadToken) return { stale: true };
    this.clear();
    this.place(vehicle.type === 'car' ? placeholderCar(vehicle) : placeholderBike(vehicle));
    return { ok: false, tried: paths };
  }
}

/* ---------- placeholders: clearly stylised, never mistaken for the real model ---------- */
function neonEdges(mesh, color) {
  const e = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry, 30), new THREE.LineBasicMaterial({ color }));
  e.position.copy(mesh.position); e.rotation.copy(mesh.rotation); e.scale.copy(mesh.scale);
  return e;
}

function wheel(r, w) {
  const g = new THREE.Group();
  const tyre = new THREE.Mesh(new THREE.CylinderGeometry(r, r, w, 28), new THREE.MeshStandardMaterial({ color: 0x0b0b0f, roughness: 0.9 }));
  tyre.rotation.z = Math.PI / 2;
  const rim = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.62, r * 0.62, w + 0.01, 20), new THREE.MeshStandardMaterial({ color: 0xc9c2d8, metalness: 1, roughness: 0.25 }));
  rim.rotation.z = Math.PI / 2;
  g.add(tyre, rim);
  return g;
}

function placeholderCar(v) {
  const g = new THREE.Group();
  const cls = v.class || '';
  const tall = /SUV|Pickup|Off-Road/.test(cls);
  const low = /Super|Sports/.test(cls);
  const L = 4.5, W = 1.9, H = tall ? 0.95 : low ? 0.55 : 0.7, clear = tall ? 0.45 : low ? 0.22 : 0.3;
  const paint = new THREE.MeshStandardMaterial({ color: 0x2a1745, metalness: 0.7, roughness: 0.28, emissive: 0x12051f });
  const body = new THREE.Mesh(new THREE.BoxGeometry(L, H, W), paint);
  body.position.y = clear + H / 2;
  const cabH = tall ? 0.75 : low ? 0.42 : 0.55;
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(L * (tall ? 0.62 : 0.48), cabH, W * 0.86),
    new THREE.MeshStandardMaterial({ color: 0x0a1a24, metalness: 0.9, roughness: 0.08, transparent: true, opacity: 0.85 }));
  cabin.position.set(tall ? -0.25 : -0.15, clear + H + cabH / 2, 0);
  g.add(body, cabin, neonEdges(body, PINK), neonEdges(cabin, CYAN));
  const wr = tall ? 0.46 : 0.36;
  for (const [x, z] of [[1.4, 0.95], [1.4, -0.95], [-1.4, 0.95], [-1.4, -0.95]]) {
    const w = wheel(wr, 0.28); w.position.set(x, wr, z); g.add(w);
  }
  g.rotation.y = Math.PI / 2;
  return g;
}

function placeholderBike(v) {
  const g = new THREE.Group();
  const atv = v.type === 'atv';
  if (atv) {
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.45, 1.0), new THREE.MeshStandardMaterial({ color: 0x2a1745, metalness: 0.5, roughness: 0.4 }));
    body.position.y = 0.7; g.add(body, neonEdges(body, PINK));
    for (const [x, z] of [[0.62, 0.55], [0.62, -0.55], [-0.62, 0.55], [-0.62, -0.55]]) { const w = wheel(0.32, 0.26); w.position.set(x, 0.32, z); g.add(w); }
  } else {
    const r = 0.34;
    for (const x of [0.72, -0.72]) {
      const t = new THREE.Mesh(new THREE.TorusGeometry(r, 0.09, 12, 36), new THREE.MeshStandardMaterial({ color: 0x0b0b0f, roughness: 0.9 }));
      t.position.set(x, r, 0); g.add(t);
    }
    const frame = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.32, 0.26), new THREE.MeshStandardMaterial({ color: 0x2a1745, metalness: 0.6, roughness: 0.3 }));
    frame.position.set(0, 0.72, 0); frame.rotation.z = -0.12;
    const tank = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.22, 0.3), new THREE.MeshStandardMaterial({ color: 0x3b1c5c, metalness: 0.7, roughness: 0.25 }));
    tank.position.set(0.2, 0.92, 0);
    g.add(frame, tank, neonEdges(frame, PINK), neonEdges(tank, CYAN));
  }
  g.rotation.y = Math.PI / 2;
  return g;
}
