// audit_connectivity.js —— 几何连通性审计：找出每个网络"哪里断了"
// 节点：焊盘 / 线段 / 过孔；连边：同网 + 层兼容 + 几何相接（端点吸附 6mil 内）
const TOL = 1.5;          // 线-线 端点容差 mil
const PAD_TOL = 8;        // 线端到焊盘中心的容差（严格）
const lines = (await eda.pcb_PrimitiveLine.getAll() || []).map(l => ({ id: l.primitiveId, net: l.net, layer: l.layer, x1: l.startX, y1: l.startY, x2: l.endX, y2: l.endY, w: l.lineWidth }));
const vias = (await eda.pcb_PrimitiveVia.getAll() || []).map(v => ({ net: v.net, x: v.x, y: v.y }));
const pads = (await eda.pcb_PrimitivePad.getAll() || []).filter(p => p.net).map(p => ({ net: p.net, x: p.x, y: p.y, layer: p.layer, num: p.number, pid: String(p.primitiveId).split('|')[0] }));
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const desOf = pid => (comps.find(c => String(c.primitiveId) === pid) || {}).designator || '?';
const segD = (px, py, l) => {
  const dx = l.x2 - l.x1, dy = l.y2 - l.y1, L2 = dx * dx + dy * dy;
  let t = L2 ? ((px - l.x1) * dx + (py - l.y1) * dy) / L2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (l.x1 + t * dx), py - (l.y1 + t * dy));
};
const nets = [...new Set([...lines.map(l => l.net), ...vias.map(v => v.net), ...pads.map(p => p.net)])];
const out = [];
for (const net of nets) {
  const L = lines.filter(l => l.net === net), V = vias.filter(v => v.net === net), P = pads.filter(p => p.net === net);
  if (!P.length) continue;
  // 节点表：pad / line / via
  const nodes = [];
  P.forEach((p, i) => nodes.push({ k: 'P' + i, kind: 'pad', x: p.x, y: p.y, layer: p.layer, ref: desOf(p.pid) + '.' + p.num }));
  L.forEach((l, i) => nodes.push({ k: 'L' + i, kind: 'line', l, layer: l.layer }));
  V.forEach((v, i) => nodes.push({ k: 'V' + i, kind: 'via', x: v.x, y: v.y, layer: 'ALL' }));
  const adj = new Map(nodes.map(n => [n.k, []]));
  const dist = (a, b) => {
    if (a.kind === 'line' && b.kind === 'line') {
      return Math.min(segD(b.l.x1, b.l.y1, a.l), segD(b.l.x2, b.l.y2, a.l), segD(a.l.x1, a.l.y1, b.l), segD(a.l.x2, a.l.y2, b.l));
    }
    if (a.kind === 'line') return segD(b.x, b.y, a.l);
    if (b.kind === 'line') return segD(a.x, a.y, b.l);
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const layerOK = (a, b) => a.layer === 'ALL' || b.layer === 'ALL' || a.layer === b.layer || a.layer === 12 || b.layer === 12;
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
    const a = nodes[i], b = nodes[j];
    if (!layerOK(a, b)) continue;
    const d = dist(a, b);
    const lim = (a.kind === 'pad' || b.kind === 'pad') && !(a.kind === 'line' || b.kind === 'line') ? PAD_TOL : (a.kind === 'line' && b.kind === 'line' ? TOL : Math.max(TOL, PAD_TOL));
    if (d <= lim) { adj.get(a.k).push(b.k); adj.get(b.k).push(a.k); }
  }
  // 连通分量
  const seen = new Set(); const groups = [];
  for (const n of nodes) {
    if (seen.has(n.k)) continue;
    const q = [n.k], g = []; seen.add(n.k);
    while (q.length) { const k = q.pop(); g.push(k); for (const t of adj.get(k)) if (!seen.has(t)) { seen.add(t); q.push(t); } }
    groups.push(g);
  }
  const padGroups = groups.map(g => g.filter(k => k[0] === 'P')).filter(g => g.length);
  if (padGroups.length > 1) {
    out.push({
      net, pads: P.length, groups: padGroups.length,
      detail: padGroups.map(g => g.map(k => nodes.find(n => n.k === k).ref)),
      // 各分量的代表坐标，便于补线
      at: padGroups.map(g => { const n = nodes.find(v => v.k === g[0]); return { x: n.x, y: n.y }; })
    });
  }
}
return { disconnected: out.length, nets: out };