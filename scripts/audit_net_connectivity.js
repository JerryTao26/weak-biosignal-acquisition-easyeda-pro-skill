// 连通性并查集：把所有同网络铜（线段/过孔/焊盘）按 5mil 栅格占位合并，输出每个网络的连通块数
const G = 5;
const lines = await eda.pcb_PrimitiveLine.getAll() || [];
const vias = await eda.pcb_PrimitiveVia.getAll() || [];
const pads = await eda.pcb_PrimitivePad.getAll() || [];

const padWH = p => {
  let g = p.pad;
  if (typeof g === 'string') { try { g = JSON.parse(g); } catch (e) { g = null; } }
  if (!Array.isArray(g)) return [8, 8];
  if (g[0] === 'CIRCLE') return [g[1] * 2, g[1] * 2];
  return [g[1] || 8, g[2] || 8];
};
const key = (ly, cx, cy) => ly + ':' + cx + ':' + cy;

const items = []; // {id, net, cells:Set, isPad, name}
let uid = 0;
const mark = (set, ly, x, y) => { set.add(key(ly, Math.round(x / G), Math.round(y / G))); };

for (const l of lines) {
  const s = new Set();
  const n = Math.max(1, Math.ceil(Math.hypot(l.endX - l.startX, l.endY - l.startY) / (G * 0.5)));
  for (let k = 0; k <= n; k++) {
    const t = k / n;
    mark(s, l.layer, l.startX + (l.endX - l.startX) * t, l.startY + (l.endY - l.startY) * t);
  }
  items.push({ id: 'L' + (uid++), net: l.net, cells: s, kind: 'line', ref: l.primitiveId, layer: l.layer });
}
for (const v of vias) {
  const s = new Set();
  for (const ly of [1, 2]) { mark(s, ly, v.x, v.y); }
  items.push({ id: 'V' + (uid++), net: v.net, cells: s, kind: 'via', x: v.x, y: v.y });
}
for (const p of pads) {
  const [w, h] = padWH(p);
  const lays = (p.layer === 12 || p.layer === 0 || p.hole > 0) ? [1, 2] : [p.layer];
  const s = new Set();
  for (const ly of lays) {
    for (let dx = -w / 2; dx <= w / 2 + 0.01; dx += G / 2) for (let dy = -h / 2; dy <= h / 2 + 0.01; dy += G / 2) mark(s, ly, p.x + dx, p.y + dy);
  }
  items.push({ id: 'P' + p.padNumber + '_' + (uid++), net: p.net, cells: s, kind: 'pad', name: p.padNumber, x: p.x, y: p.y });
}

// 并查集
const parent = new Map();
const find = a => { while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a); } return a; };
const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent.set(a, b); };
for (const it of items) parent.set(it.id, it.id);

const owner = new Map();
for (const it of items) for (const c of it.cells) {
  if (owner.has(c)) union(it.id, owner.get(c)); else owner.set(c, it.id);
}

const byNet = new Map();
for (const it of items) {
  if (!it.net) continue;
  const rt = find(it.id);
  if (!byNet.has(it.net)) byNet.set(it.net, new Map());
  const m = byNet.get(it.net);
  if (!m.has(rt)) m.set(rt, []);
  m.get(rt).push(it);
}

const report = [];
for (const [net, comps] of byNet) {
  const list = [...comps.values()].sort((a, b) => b.length - a.length);
  const padsAll = list.flat().filter(i => i.kind === 'pad').length;
  if (list.length > 1) {
    report.push({
      net, parts: list.length, pads: padsAll,
      small: list.slice(1).map(g => g.filter(i => i.kind === 'pad').map(i => i.name).join('/') || (g.length + '件'))
    });
  }
}
report.sort((a, b) => b.parts - a.parts);
return { nets: byNet.size, bad: report.length, report };