// repair_conn.js —— 连通性修复器
// 用"焊盘/过孔/线端点"共点并查集找出每个网络的连通块，把最近的块用合法 L 形线接起来
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 500));
let P = await eda.pcb_PrimitivePad.getAll() || [];
let L = await eda.pcb_PrimitiveLine.getAll() || [];
let V = await eda.pcb_PrimitiveVia.getAll() || [];
const CLR = 6.5, R = 12;
const halfOf = p => {
  let w = 31.5, h = 35.4;
  if (Array.isArray(p.pad)) { w = p.pad[1]; h = p.pad[2]; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
};
const pd = (px, py, x1, y1, x2, y2) => {
  const dx = x2 - x1, dy = y2 - y1, LL = dx * dx + dy * dy;
  let t = LL ? ((px - x1) * dx + (py - y1) * dy) / LL : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
};
const TOL = 2.5;
function union(uf, a, b) { const ra = find(uf, a), rb = find(uf, b); if (ra !== rb) uf[ra] = rb; }
function find(uf, a) { while (uf[a] !== a) { uf[a] = uf[uf[a]]; a = uf[a]; } return a; }

const log = [];
let made = 0;
for (const net of [...new Set(P.filter(p => p.net && p.net !== 'GND').map(p => p.net))]) {
  const pads = P.filter(p => p.net === net);
  if (pads.length < 2) continue;
  const ls = L.filter(l => l.net === net), vs = V.filter(v => v.net === net);
  // 节点：pad / via / 线端点
  const nodes = [];
  pads.forEach((p, i) => nodes.push({ k: 'p' + i, x: p.x, y: p.y, lays: [p.layer || 1] }));
  vs.forEach((v, i) => nodes.push({ k: 'v' + i, x: v.x, y: v.y, lays: [1, 2] }));
  ls.forEach((l, i) => { nodes.push({ k: 'a' + i, x: l.startX, y: l.startY, lays: [l.layer] }); nodes.push({ k: 'b' + i, x: l.endX, y: l.endY, lays: [l.layer] }); });
  const uf = {}; nodes.forEach(n => uf[n.k] = n.k);
  // 线自身的两端连通
  ls.forEach((l, i) => union(uf, 'a' + i, 'b' + i));
  // 共点连通（同层或过孔跨层）
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    if (Math.hypot(nodes[i].x - nodes[j].x, nodes[i].y - nodes[j].y) > TOL) continue;
    if (!nodes[i].lays.some(a => nodes[j].lays.includes(a))) continue;
    union(uf, nodes[i].k, nodes[j].k);
  }
  // 统计连通块（只看 pad 所在块）
  const groups = new Map();
  for (const p of pads) {
    const n = nodes.find(nn => nn.k.startsWith('p') && Math.hypot(nn.x - p.x, nn.y - p.y) < 0.01);
    if (!n) continue;
    const r = find(uf, n.k);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r).push(p);
  }
  if (groups.size <= 1) continue;
  // 合并：把每个块接到最近的其它块
  const reps = [...groups.values()].map(g => g[0]);
  for (let i = 1; i < reps.length; i++) {
    const a = reps[0], b = reps[i];
    const w = 8;
    const cand = [
      [[a.x, a.y, b.x, a.y], [b.x, a.y, b.x, b.y]],
      [[a.x, a.y, a.x, b.y], [a.x, b.y, b.x, b.y]]
    ];
    const okSeg = (x1, y1, x2, y2) => {
      for (const l of L) {
        if (l.net === net || !l.net) continue;
        if (pd(l.startX, l.startY, x1, y1, x2, y2) < l.lineWidth / 2 + w / 2 + CLR - 1 && pd(l.endX, l.endY, x1, y1, x2, y2) < l.lineWidth / 2 + w / 2 + CLR - 1) {
          // 粗略判定：两端都太近视为冲突
          const mid = [(x1 + x2) / 2, (y1 + y2) / 2];
          if (pd(mid[0], mid[1], l.startX, l.startY, l.endX, l.endY) < l.lineWidth / 2 + w / 2 + CLR) return false;
        }
      }
      return true;
    };
    let done = false;
    for (const plan of cand) {
      if (plan.every(s => okSeg(...s))) {
        for (const s of plan) {
          if (Math.hypot(s[2] - s[0], s[3] - s[1]) < 1) continue;
          await eda.pcb_PrimitiveLine.create(net, 1, Math.round(s[0]), Math.round(s[1]), Math.round(s[2]), Math.round(s[3]), w, false);
        }
        done = true; break;
      }
    }
    if (done) { made++; log.push({ net, joined: [[Math.round(a.x), Math.round(a.y)], [Math.round(b.x), Math.round(b.y)]] }); }
    else log.push({ net, fail: 'no clear path', a: [Math.round(a.x), Math.round(a.y)], b: [Math.round(b.x), Math.round(b.y)] });
  }
}
await eda.pcb_Document.save();
return { made, log };