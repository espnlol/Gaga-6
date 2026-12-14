// Places every part that has ground truth with the site's own PartRig and reports the error.
// usage: node audit.cjs <auditdir> <truth.json> [gm,gm...]
const fs = require('fs');
const { chromium } = require('playwright');
const [dir, truthFile, only, shardArg, outName] = process.argv.slice(2);
const shard = (shardArg || '0/1').split('/').map(Number);
const plan = JSON.parse(fs.readFileSync(dir + '/plan.json', 'utf8'));
const truth = JSON.parse(fs.readFileSync(truthFile, 'utf8'));
const byGm = {};
for (const it of plan.items) if (truth[it.key] && (!only || only === 'all' || only.split(',').includes(it.gm))) (byGm[it.gm] ||= []).push(it);
for (const [i, gm] of Object.keys(byGm).entries()) if (i % shard[1] !== shard[0]) delete byGm[gm];
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('http://localhost:8771/#v=elegy');
  await p.waitForFunction(() => window.__modSelector?.viewer?.loader, null, { timeout: 60000 });
  await p.evaluate(() => window.__modSelector.viewer.setAutoSpin(false));
  const rows = [];
  let n = 0;
  for (const [gm, items] of Object.entries(byGm)) {
    const res = await p.evaluate(async ({ gm, items, truth }) => {
      const THREE = await import('three');
      const { PartRig } = await import('./js/parts.js');
      const v = window.__modSelector.viewer;
      if (!window.__noTex) {
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
        const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
        const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder);
        l.register(() => ({ name: 'skip_textures', loadTexture: () => Promise.resolve(null) }));
        window.__noTex = l;
      }
      const g = await window.__noTex.loadAsync(`models/${gm}.glb`);
      const rig = new PartRig(g.scene, window.__noTex, (u) => u);
      const out = [];
      for (const it of items) {
        const t = truth[it.key];
        for (const mode of ['site', 'rule']) {
          rig.noExact = mode === 'rule';
          const r = await rig.set('a', { keys: [it.key], rule: it.rule, folder: gm });
          const e = rig.slots.get('a');
          const obj = e?.objs.find((o) => o.isObject3D);
          let c = null, s = null;
          if (obj) { g.scene.updateMatrixWorld(true); const bx = new THREE.Box3().setFromObject(obj, true); c = bx.getCenter(new THREE.Vector3()).toArray(); s = bx.getSize(new THREE.Vector3()).toArray(); }
          rig.remove('a');
          const ch = rig.pos('chassis'); const tc = [ch.x + t.rel[0], ch.y + t.rel[1], ch.z + t.rel[2]];
          out.push({ ...it, mode, placed: r?.placed, c, s, tc, ts: t.size });
          if (mode === 'site' && r?.placed !== 'exact') { out[out.length - 1].sameAsRule = true; }
        }
      }
      g.scene.traverse((o) => { if (o.isMesh) o.geometry.dispose(); });
      return out;
    }, { gm, items, truth: Object.fromEntries(items.map((i) => [i.key, truth[i.key]])) });
    rows.push(...res);
    process.stdout.write(`\r${++n}/${Object.keys(byGm).length} vehicles`);
  }
  fs.writeFileSync(dir + '/' + (outName || 'audit.json'), JSON.stringify(rows));
  await b.close(); console.log();
})();
