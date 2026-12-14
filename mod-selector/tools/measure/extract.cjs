// Measures where each mod part sits in the game's stock-configuration GLBs (ground truth for placement).
// usage: node extract.cjs <scandir> [limit] [--local]
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const dir = process.argv[2], limit = Number(process.argv[3]) || 1e9, local = process.argv.includes('--local');
const plan = JSON.parse(fs.readFileSync(path.join(dir, 'plan.json'), 'utf8'));
const scan = JSON.parse(fs.readFileSync(path.join(dir, 'scan.json'), 'utf8'));
const want = new Set(Object.keys(plan.cov));
const outFile = path.join(dir, process.argv.find((a) => a.startsWith('--out='))?.slice(6) || 'truth.json');
const truth = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : { _done: [] };
const shard = (process.argv.find((a) => a.startsWith('--shard=')) || '--shard=0/1').slice(8).split('/').map(Number);
const list = local ? [{ model: 'elegy', n: 18 }] : plan.chosen.filter((c, i) => i % shard[1] === shard[0] && !truth._done.includes(`${c.model}/${c.n}`)).slice(0, limit);
async function dl(url, file) {
  for (let i = 1; i <= 4; i++) {
    try { const r = await fetch(url); if (!r.ok) throw new Error('HTTP ' + r.status); fs.writeFileSync(file, Buffer.from(await r.arrayBuffer())); return; }
    catch (e) { if (i === 4) throw e; await new Promise((r) => setTimeout(r, 2000 * i)); }
  }
}
(async () => {
  const b = await chromium.launch(); const p = await b.newPage();
  await p.goto('http://localhost:8771/#v=elegy');
  await p.waitForFunction(() => window.__modSelector?.viewer?.loader, null, { timeout: 60000 });
  await p.evaluate(() => window.__modSelector.viewer.setAutoSpin(false));
  let next = list.length && !local ? dl(list[0].url, path.join(dir, 'tmp', `${list[0].model}_${list[0].n}.glb`)) : Promise.resolve();
  for (let i = 0; i < list.length; i++) {
    const c = list[i], id = `${c.model}/${c.n}`, file = `${c.model}_${c.n}.glb`;
    try { await next; } catch (e) { console.log('download failed', id, e.message); next = Promise.resolve(); continue; }
    next = i + 1 < list.length && !local ? dl(list[i + 1].url, path.join(dir, 'tmp', `${list[i + 1].model}_${list[i + 1].n}.glb`)) : Promise.resolve();
    const keys = scan[id].filter((k) => want.has(k));
    const res = await p.evaluate(async ({ file, keys }) => {
      const THREE = await import('three');
      if (!window.__noTex) {
        const { GLTFLoader } = await import('three/addons/loaders/GLTFLoader.js');
        const { MeshoptDecoder } = await import('three/addons/libs/meshopt_decoder.module.js');
        const l = new GLTFLoader(); l.setMeshoptDecoder(MeshoptDecoder);
        l.register(() => ({ name: 'skip_textures', loadTexture: () => Promise.resolve(null) }));
        window.__noTex = l;
      }
      const g = await window.__noTex.loadAsync('cfgtmp/' + file);
      const sc = g.scene; sc.updateMatrixWorld(true);
      sc.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.update(); });
      sc.updateMatrixWorld(true);
      const boxes = {}; const sorted = [...keys].sort((a, b) => b.length - a.length);
      sc.traverse((m) => {
        if (!m.isMesh) return;
        const k = sorted.find((k) => m.name.startsWith(k + '_hi'));
        if (!k) return;
        (boxes[k] ||= new THREE.Box3()).expandByObject(m, true);
      });
      const ch = sc.getObjectByName('chassis');
      const out = {};
      for (const [k, bx] of Object.entries(boxes)) out[k] = { c: bx.getCenter(new THREE.Vector3()).toArray().map((n) => +n.toFixed(4)), s: bx.getSize(new THREE.Vector3()).toArray().map((n) => +n.toFixed(4)) };
      sc.traverse((o) => { if (o.isMesh) { o.geometry.dispose(); } });
      return { out, chassis: ch ? ch.getWorldPosition(new THREE.Vector3()).toArray().map((n) => +n.toFixed(4)) : null };
    }, { file, keys });
    for (const [k, v] of Object.entries(res.out)) if (!truth[k]) truth[k] = { cfg: id, ...v, chassis: res.chassis };
    if (!local) { truth._done.push(id); fs.rmSync(path.join(dir, 'tmp', file), { force: true }); }
    if (local) console.log(JSON.stringify(res, null, 0).slice(0, 1500));
    if (i % 10 === 9 || i === list.length - 1) { fs.writeFileSync(outFile, JSON.stringify(truth)); process.stdout.write(`\r${i + 1}/${list.length} configs, ${Object.keys(truth).length - 1} parts measured   `); }
  }
  if (!local) fs.writeFileSync(outFile, JSON.stringify(truth));
  await b.close(); console.log();
})();
