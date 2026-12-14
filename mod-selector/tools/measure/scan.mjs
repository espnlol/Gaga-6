// Reads only the glTF JSON header of each stock-configuration GLB and records which mesh parts it holds.
import fs from 'fs';
const dir = process.argv[2];
const list = JSON.parse(fs.readFileSync(dir + '/list.json', 'utf8'));
const outFile = dir + '/scan.json';
const out = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : {};
const todo = list.filter((c) => !out[`${c.model}/${c.n}`]);
let done = 0, fail = 0;
async function get(url, a, b) {
  for (let i = 1; i <= 4; i++) {
    try { const r = await fetch(url, { headers: { Range: `bytes=${a}-${b}` } }); if (r.status !== 206 && r.status !== 200) throw new Error('HTTP ' + r.status); return Buffer.from(await r.arrayBuffer()); }
    catch (e) { if (i === 4) throw e; await new Promise((r) => setTimeout(r, 1500 * i)); }
  }
}
async function worker() {
  for (let c; (c = todo.shift());) {
    try {
      let buf = await get(c.url, 0, 1048575);
      const len = buf.readUInt32LE(12);
      if (buf.length < 20 + len) buf = Buffer.concat([buf, await get(c.url, buf.length, 20 + len - 1)]);
      const j = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
      const keys = [...new Set(j.nodes.filter((n) => n.mesh !== undefined && n.name).map((n) => n.name.split('/')[0].replace(/_hi$/, '')))];
      out[`${c.model}/${c.n}`] = keys;
    } catch (e) { fail++; }
    if (++done % 50 === 0) { fs.writeFileSync(outFile, JSON.stringify(out)); process.stdout.write(`\r${done}/${done + todo.length} fail ${fail}   `); }
  }
}
await Promise.all(Array.from({ length: 6 }, worker));
fs.writeFileSync(outFile, JSON.stringify(out));
console.log(`\ndone ${Object.keys(out).length}, failed ${fail}`);
