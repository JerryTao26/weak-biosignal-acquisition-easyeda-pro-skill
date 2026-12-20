// force_join.js —— 对指定网络：在每个焊盘所在层，从焊盘中心无条件补一小段到同层同网线的最近点
const NET = 'I2C_SDA';
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const lines = (await eda.pcb_PrimitiveLine.getAll() || []).filter(l => l.net === NET);
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const desOf = p => { const c = comps.find(c => String(p.primitiveId).startsWith(String(c.primitiveId))); return c ? c.designator : '?'; };
const dist = (a, b, c, d) => Math.hypot(a - c, b - d);
function nearestOnSeg(px, py, l) {
  const x1 = l.startX, y1 = l.startY, x2 = l.endX, y2 = l.endY;
  const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
  if (L < 1e-6) return { x: x1, y: y1, d: dist(px, py, x1, y1) };
  let t = ((px - x1) * dx + (py - y1) * dy) / L; t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx, cy = y1 + t * dy;
  return { x: cx, y: cy, d: dist(px, py, cx, cy), layer: l.layer };
}
const acts = [];
for (const p of pads.filter(q => q.net === NET)) {
  const play = [1,2].includes(p.layer) ? p.layer : 1;   // 通孔焊盘按顶层处理
  let best = null;
  for (const l of lines) {
    if ((l.layer || 1) !== play) continue;
    const r = nearestOnSeg(p.x, p.y, l);
    if (r.d < 60 && (!best || r.d < best.d)) best = r;
  }
  if (!best) { acts.push({ des: desOf(p), num: p.padNumber, note: 'no same-layer line' }); continue; }
  if (best.d < 0.8) { acts.push({ des: desOf(p), num: p.padNumber, note: 'already touching', d: best.d }); continue; }
  try {
    await eda.pcb_PrimitiveLine.create(NET, play, p.x, p.y, best.x, best.y, 14, false);
    acts.push({ des: desOf(p), num: p.padNumber, ok: true, d: Math.round(best.d * 10) / 10 });
  } catch (e) { acts.push({ des: desOf(p), num: p.padNumber, err: String(e && e.message || e) }); }
}
await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
await eda.pcb_Document.save();
await new Promise(r => setTimeout(r, 1200));
return acts;