// targeted_fix.js —— 定向收口：I2C_SDA / GND 的焊盘用最短直线接上同网铜（只避让异网焊盘中心）
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const lines = (await eda.pcb_PrimitiveLine.getAll() || []).filter(l => l.net);
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const desOf = (p) => { const c = comps.find(c => String(p.primitiveId).startsWith(String(c.primitiveId))); return c ? c.designator : '?'; };
const W = 14, NET = ['I2C_SDA', 'GND'];
const acts = [];
const d = (a, b, c, e) => Math.hypot(a - c, b - e);

// 判定：焊盘是否已经与同网线连通（焊盘中心到任一同网线段的距离 < 3mil 或端点 < 3mil）
function connected(p) {
  for (const l of lines) {
    if (l.net !== p.net) continue;
    const x1 = Math.min(l.startX, l.endX), x2 = Math.max(l.startX, l.endX);
    const y1 = Math.min(l.startY, l.endY), y2 = Math.max(l.startY, l.endY);
    const hw = (p.width || 10) / 2 + 1, hh = (p.height || 10) / 2 + 1;
    if (p.x >= x1 - hw - 3 && p.x <= x2 + hw + 3 && p.y >= y1 - hh - 3 && p.y <= y2 + hh + 3) return true;
    if (d(p.x, p.y, l.startX, l.startY) < 4 || d(p.x, p.y, l.endX, l.endY) < 4) return true;
  }
  return false;
}
function padBlocked(net, x1, y1, x2, y2) {
  const n = Math.max(2, Math.ceil(d(x1, y1, x2, y2) / 1.5));
  for (let i = 1; i < n; i++) {
    const t = i / n, px = x1 + (x2 - x1) * t, py = y1 + (y2 - y1) * t;
    for (const q of pads) {
      if (q.net === net) continue;
      if (Math.abs(px - q.x) < (q.width || 10) / 2 + 2 && Math.abs(py - q.y) < (q.height || 10) / 2 + 2) return true;
    }
  }
  return false;
}
for (const net of NET) {
  const targets = pads.filter(p => p.net === net && !connected(p));
  for (const p of targets) {
    // 找最近同网线端点
    let best = null;
    for (const l of lines) {
      if (l.net !== net) continue;
      for (const e of [{ x: l.startX, y: l.startY }, { x: l.endX, y: l.endY }]) {
        const dd = d(p.x, p.y, e.x, e.y);
        if (dd < 45 && dd > 0.5 && (!best || dd < best.d)) best = { d: dd, x: e.x, y: e.y, layer: l.layer };
      }
    }
    if (!best) { acts.push({ net, des: desOf(p), num: p.padNumber, err: 'no line within 45mil' }); continue; }
    const lay = best.layer || p.layer || 1;
    if (padBlocked(net, p.x, p.y, best.x, best.y)) { acts.push({ net, des: desOf(p), num: p.padNumber, err: 'blocked', dist: Math.round(best.d) }); continue; }
    try {
      await eda.pcb_PrimitiveLine.create(net, lay, p.x, p.y, best.x, best.y, W, false);
      acts.push({ net, des: desOf(p), num: p.padNumber, ok: true, dist: Math.round(best.d) });
    } catch (e) { acts.push({ net, des: desOf(p), num: p.padNumber, err: String(e && e.message || e) }); }
  }
}
await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
await eda.pcb_Document.save();
await new Promise(r => setTimeout(r, 1200));
return acts;