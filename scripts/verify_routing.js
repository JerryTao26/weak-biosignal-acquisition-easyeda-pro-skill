// ============================================================
// verify_routing.js —— 布线自检（几何层，不依赖 DRC 提示）
// 1) 同层不同网络的走线最小间距是否 < CLEARANCE
// 2) 每个焊盘是否有同网络走线/过孔真正接触（连通性）
// 3) 走线是否越出板框
// 返回统计与样本，便于定位问题
// ============================================================
const CLEARANCE = 6;
const raw = await eda.pcb_PrimitiveLine.getAll() || [];
const lines = raw.map(l => ({ net: l.net, layer: l.layer, x1: l.startX, y1: l.startY, x2: l.endX, y2: l.endY, w: l.lineWidth }));
const vias = await eda.pcb_PrimitiveVia.getAll() || [];
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const polys = await eda.pcb_PrimitivePolyline.getAll() || [];

const segDist = (a, b) => { // 线段间最短距离
  const d2 = (px, py, x1, y1, x2, y2) => { const dx = x2 - x1, dy = y2 - y1; const L = dx * dx + dy * dy; let t = L ? ((px - x1) * dx + (py - y1) * dy) / L : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); };
  const cross = (p1, p2, p3, p4) => { const o = (x, y, z) => (y.x - x.x) * (z.y - x.y) - (y.y - x.y) * (z.x - x.x); const d1 = o(p3, p4, p1), d2 = o(p3, p4, p2), d3 = o(p1, p2, p3), d4 = o(p1, p2, p4); return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0)); };
  const P = (x, y) => ({ x, y });
  const A = P(a.x1, a.y1), B = P(a.x2, a.y2), C = P(b.x1, b.y1), D = P(b.x2, b.y2);
  if (cross(A, B, C, D)) return 0;
  return Math.min(d2(A.x, A.y, C.x, C.y, D.x, D.y), d2(B.x, B.y, C.x, C.y, D.x, D.y), d2(C.x, C.y, A.x, A.y, B.x, B.y), d2(D.x, D.y, A.x, A.y, B.x, B.y));
};

// 1) 间距
const tight = [];
for (let i = 0; i < lines.length; i++) {
  const a = lines[i];
  for (let j = i + 1; j < lines.length; j++) {
    const b = lines[j];
    if (a.layer !== b.layer || a.net === b.net) continue;
    const need = CLEARANCE + (a.w || 0) / 2 + (b.w || 0) / 2;
    if (Math.abs(a.x1 - b.x2) > 4000) continue;
    const dd = segDist(a, b);
    if (dd < need - 0.01) tight.push({ d: +dd.toFixed(1), need: +need.toFixed(1), n1: a.net, n2: b.net, layer: a.layer, at: [Math.round(a.x1), Math.round(a.y1)] });
  }
}

// 2) 连通性：焊盘中心到同网络线段/过孔的距离
const padBox = p => {
  const g = p.pad; let w = 24, h = 24;
  if (Array.isArray(g)) { if (g[0] === 'POLYGON') { const xs = [], ys = []; for (let i = 1; i + 1 < g.length; i += 2) { const x = g[i], y = g[i + 1]; if (typeof x === 'number' && typeof y === 'number') { xs.push(x); ys.push(y); } } w = Math.max(...xs) - Math.min(...xs); h = Math.max(...ys) - Math.min(...ys); } else { w = g[1] || 24; h = g[2] || 24; } }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
};
const unconn = [];
for (const p of pads) {
  if (!p.net || p.net.startsWith('NC_')) continue;
  const { hw, hh } = padBox(p);
  const padLays = p.layer === 12 ? [1, 2] : [p.layer];
  let ok = false;
  for (const l of lines) {
    if (l.net !== p.net || !padLays.includes(l.layer)) continue;
    if (segDist({ x1: l.x1, y1: l.y1, x2: l.x2, y2: l.y2 }, { x1: p.x, y1: p.y, x2: p.x, y2: p.y }) <= Math.min(hw, hh) + (l.w || 0) / 2) { ok = true; break; }
  }
  if (!ok) for (const v of vias) { if (v.net === p.net && Math.hypot(v.x - p.x, v.y - p.y) <= Math.max(hw, hh) + 4) { ok = true; break; } }
  if (!ok) unconn.push({ net: p.net, x: Math.round(p.x), y: Math.round(p.y), layer: p.layer });
}

// 3) 越界
let BR = null;
for (const pl of polys) { const g = Array.isArray(pl.polygon) ? pl.polygon : (pl.polygon && pl.polygon.polygon); if (g && g[0] === 'R') { const [, x, y, w, h] = g; const c1 = { x0: x, x1: x + w, y0: y - h, y1: y }, c2 = { x0: x, x1: x + w, y0: y, y1: y + h }; BR = BR || c1; if (pads.some(p => p.x > c2.x0 && p.x < c2.x1 && p.y > c2.y0 && p.y < c2.y1)) BR = c2; } }
const out = BR ? lines.filter(l => [l.x1, l.x2].some(x => x < BR.x0 || x > BR.x1) || [l.y1, l.y2].some(y => y < BR.y0 || y > BR.y1)).length : -1;

return {
  board: BR, lines: lines.length, vias: vias.length,
  spacingViolations: tight.length, spacingSamples: tight.slice(0, 8),
  unconnectedPads: unconn.length, unconnectedSamples: unconn.slice(0, 12),
  outOfBoard: out
};