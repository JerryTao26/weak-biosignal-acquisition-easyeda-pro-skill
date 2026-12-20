// final_join.js —— 最后收口：把剩余孤立焊盘用最短直线接到同网线段最近点（不行就打过孔）
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const lines = (await eda.pcb_PrimitiveLine.getAll() || []).filter(l => l.net);
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const desOf = p => { const c = comps.find(c => String(p.primitiveId).startsWith(String(c.primitiveId))); return c ? c.designator : '?'; };
const W = 14, CLR = 6;
const dist = (a, b, c, d) => Math.hypot(a - c, b - d);
function blocked(net, x1, y1, x2, y2) {
  const n = Math.max(2, Math.ceil(dist(x1, y1, x2, y2) / 1.5));
  for (let i = 1; i < n; i++) {
    const t = i / n, px = x1 + (x2 - x1) * t, py = y1 + (y2 - y1) * t;
    for (const q of pads) {
      if (q.net === net) continue;
      if (Math.abs(px - q.x) < (q.width || 10) / 2 + CLR && Math.abs(py - q.y) < (q.height || 10) / 2 + CLR) return true;
    }
  }
  return false;
}
function nearestOnSeg(px, py, l) {
  const x1 = l.startX, y1 = l.startY, x2 = l.endX, y2 = l.endY;
  const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy;
  if (L < 1e-6) return { x: x1, y: y1, d: dist(px, py, x1, y1) };
  let t = ((px - x1) * dx + (py - y1) * dy) / L;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx, cy = y1 + t * dy;
  return { x: cx, y: cy, d: dist(px, py, cx, cy) };
}
const acts = [];
const targets = [];
for (const p of pads) {
  if (p.net !== 'GND' && p.net !== 'I2C_SDA') continue;
  let minD = 1e9;
  for (const l of lines) if (l.net === p.net) { const r = nearestOnSeg(p.x, p.y, l); if (r.d < minD) minD = r.d; }
  const hw = (p.width || 10) / 2, hh = (p.height || 10) / 2;
  if (minD > Math.max(hw, hh) + 1.5) targets.push(p);
}
for (const p of targets) {
  let best = null;
  for (const l of lines) {
    if (l.net !== p.net) continue;
    const r = nearestOnSeg(p.x, p.y, l);
    if (r.d > 0.5 && r.d < 70 && (!best || r.d < best.r.d)) best = { r, layer: l.layer };
  }
  if (best && !blocked(p.net, p.x, p.y, best.r.x, best.r.y)) {
    try {
      await eda.pcb_PrimitiveLine.create(p.net, best.layer || p.layer || 1, p.x, p.y, best.r.x, best.r.y, W, false);
      acts.push({ net: p.net, des: desOf(p), num: p.padNumber, ok: 'line', d: Math.round(best.r.d) });
      continue;
    } catch (e) { }
  }
  // 退路：打过孔（仅 GND，底层有铺铜）
  if (p.net === 'GND') {
    const VIA_R = 12;
    let done = false;
    for (const [dx, dy] of [[0, -1], [0, 1], [-1, 0], [1, 0], [0, -1.3], [0, 1.3]]) {
      for (const step of [30, 40, 50, 60, 70]) {
        const vx = Math.round(p.x + dx * step), vy = Math.round(p.y + dy * step);
        let free = true;
        for (const q of pads) {
          if (Math.abs(vx - q.x) <= (q.width || 10) / 2 + VIA_R + 8 && Math.abs(vy - q.y) <= (q.height || 10) / 2 + VIA_R + 8) { free = false; break; }
        }
        if (!free) continue;
        if (blocked('GND', p.x, p.y, vx, vy)) continue;
        try {
          await eda.pcb_PrimitiveLine.create('GND', p.layer || 1, p.x, p.y, vx, vy, W, false);
          await eda.pcb_PrimitiveVia.create('GND', vx, vy, 12, 24, 0, '', null, false);
          acts.push({ net: p.net, des: desOf(p), num: p.padNumber, ok: 'via', at: [vx, vy] });
          done = true; break;
        } catch (e) { }
      }
      if (done) break;
    }
    if (!done) acts.push({ net: p.net, des: desOf(p), num: p.padNumber, err: 'no path' });
  } else acts.push({ net: p.net, des: desOf(p), num: p.padNumber, err: best ? 'blocked' : 'no target' });
}
await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
await eda.pcb_Document.save();
await new Promise(r => setTimeout(r, 1200));
return acts;