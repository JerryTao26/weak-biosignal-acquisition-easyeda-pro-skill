// patch2_viainpad.js —— 对仍未连上的焊盘：焊盘中心打孔换层，再在另一层走 L 形
const CLR = 5, VD = 24, VH = 12;
const rawPads = await eda.pcb_PrimitivePad.getAll() || [];
const toL = l => ({ id: l.primitiveId, net: l.net, layer: l.layer, x1: l.startX, y1: l.startY, x2: l.endX, y2: l.endY, w: l.lineWidth });
const pads = rawPads.map(p => {
  let w = 24, h = 24; if (Array.isArray(p.pad)) { w = p.pad[1] || 24; h = p.pad[2] || 24; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return { net: p.net, x: p.x, y: p.y, layer: p.layer, hw: (Math.abs(rot - 90) < 1 ? h : w) / 2, hh: (Math.abs(rot - 90) < 1 ? w : h) / 2, lays: p.layer === 12 ? [1, 2] : [p.layer] };
});
const segDist = (a, b) => {
  const d2 = (px, py, x1, y1, x2, y2) => { const dx = x2 - x1, dy = y2 - y1; const L2 = dx * dx + dy * dy; let t = L2 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); };
  return Math.min(d2(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2), d2(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2), d2(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2), d2(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2));
};
let L = (await eda.pcb_PrimitiveLine.getAll() || []).map(toL);
const W = ({ '+5V': 16, '+3V3': 16, 'GND': 14, 'VREF': 10, 'VREF_BUF': 10 })[p => p] || null;
const widthOf = n => ({ '+5V': 16, '+3V3': 16, 'GND': 14, 'VREF': 10, 'VREF_BUF': 10 })[n] || 6;

const touched = (p, lines) => lines.some(l => l.net === p.net && p.lays.includes(l.layer) && segDist(l, { x1: p.x, y1: p.y, x2: p.x, y2: p.y }) <= Math.max(p.hw, p.hh) + l.w / 2);
const bad = pads.filter(p => p.net && !p.net.startsWith('NC_') && !touched(p, L));
const done = [], fail = [];
for (const p of bad) {
  const other = p.lays.includes(1) ? 2 : 1;
  const w = widthOf(p.net);
  // 另一层最近的同网络铜
  let best = null, bd = 1e9;
  for (const l of L) {
    if (l.net !== p.net || l.layer !== other) continue;
    for (const [x, y] of [[l.x1, l.y1], [l.x2, l.y2]]) { const d = Math.hypot(x - p.x, y - p.y); if (d < bd) { bd = d; best = { x, y }; } }
  }
  if (!best || bd > 600) { fail.push({ net: p.net, x: Math.round(p.x), y: Math.round(p.y), why: 'other-layer copper too far' }); continue; }
  // 两段 L 形路线，逐段校验
  const cands = [
    [{ x1: p.x, y1: p.y, x2: best.x, y2: p.y }, { x1: best.x, y1: p.y, x2: best.x, y2: best.y }],
    [{ x1: p.x, y1: p.y, x2: p.x, y2: best.y }, { x1: p.x, y1: best.y, x2: best.x, y2: best.y }]
  ];
  let ok = null;
  for (const cand of cands) {
    let good = true;
    for (const s of cand) {
      if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 0.1) continue;
      for (const l of L) { if (l.layer !== other || l.net === p.net) continue; if (segDist(s, l) < CLR + w / 2 + l.w / 2 - 0.01) { good = false; break; } }
      if (!good) break;
      for (const q of pads) { if (q.net === p.net || !q.lays.includes(other)) continue; if (Math.hypot(q.x - p.x, q.y - p.y) > 700) continue; if (segDist(s, { x1: q.x, y1: q.y, x2: q.x, y2: q.y }) < CLR + w / 2 + Math.max(q.hw, q.hh)) { good = false; break; } }
      if (!good) break;
    }
    if (good) { ok = cand; break; }
  }
  if (!ok) { fail.push({ net: p.net, x: Math.round(p.x), y: Math.round(p.y), why: 'no clear path on either layer' }); continue; }
  try { await eda.pcb_PrimitiveVia.create(p.net, p.x, p.y, VH, VD, 0, '', null, false); } catch (e) { }
  for (const s of ok) { if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 0.1) continue; try { await eda.pcb_PrimitiveLine.create(p.net, other, s.x1, s.y1, s.x2, s.y2, w, false); } catch (e) { } }
  done.push({ net: p.net, x: Math.round(p.x), y: Math.round(p.y), layer: other, to: [Math.round(best.x), Math.round(best.y)] });
}
await eda.pcb_Document.save();
L = (await eda.pcb_PrimitiveLine.getAll() || []).map(toL);
const still = pads.filter(p => p.net && !p.net.startsWith('NC_') && !touched(p, L)).map(p => ({ net: p.net, x: Math.round(p.x), y: Math.round(p.y) }));
let v = 0; const vs = [];
for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
  const a = L[i], b = L[j]; if (a.layer !== b.layer || a.net === b.net) continue;
  const need = CLR + a.w / 2 + b.w / 2; const d = segDist(a, b);
  if (d < need - 0.01) { v++; if (vs.length < 6) vs.push({ d: +d.toFixed(1), need, n1: a.net, n2: b.net, at: [Math.round(a.x1), Math.round(a.y1)] }); }
}
return { patched: done, failed: fail, unconnectedLeft: still, spacingViolations: v, samples: vs, lines: L.length, vias: (await eda.pcb_PrimitiveVia.getAll() || []).length };