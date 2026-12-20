// fix_crossings.js —— 同层异网交叉消除器 v2
// 对每处交叉，沿两条线各自的走向寻找两个过孔位，把中间一小段挪到另一层绕过交叉
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 500));
const P = await eda.pcb_PrimitivePad.getAll() || [];
const halfOf = p => {
  let w = 31.5, h = 35.4;
  if (Array.isArray(p.pad)) { w = p.pad[1]; h = p.pad[2]; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
};
let L = await eda.pcb_PrimitiveLine.getAll() || [];
let V = await eda.pcb_PrimitiveVia.getAll() || [];
const R = 12, CLR = 6.5;

function segInt(a, b) {
  const x1 = a.startX, y1 = a.startY, x2 = a.endX, y2 = a.endY;
  const x3 = b.startX, y3 = b.startY, x4 = b.endX, y4 = b.endY;
  const d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3);
  if (Math.abs(d) < 1e-9) return null;
  const t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d;
  const u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d;
  if (t < 0.01 || t > 0.99 || u < 0.01 || u > 0.99) return null;
  return { x: x1 + t * (x2 - x1), y: y1 + t * (y2 - y1), t, u };
}
const pDist = (px, py, x1, y1, x2, y2) => {
  const dx = x2 - x1, dy = y2 - y1, LL = dx * dx + dy * dy;
  let t = LL ? ((px - x1) * dx + (py - y1) * dy) / LL : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
};
function okVia(x, y, net, skip) {
  for (const l of L) {
    if (l.net === net || skip.has(l.primitiveId) || !l.net) continue;
    if (pDist(x, y, l.startX, l.startY, l.endX, l.endY) < l.lineWidth / 2 + R + CLR) return false;
  }
  for (const p of P) {
    if (p.net === net) continue;
    const { hw, hh } = halfOf(p);
    const dx = Math.max(0, Math.abs(x - p.x) - hw), dy = Math.max(0, Math.abs(y - p.y) - hh);
    if (Math.hypot(dx, dy) < R + CLR) return false;
  }
  for (const v of V) {
    if (v.net === net) continue;
    if (Math.hypot(x - v.x, y - v.y) < R + (v.diameter || 24) / 2 + CLR) return false;
  }
  return true;
}
function okSeg(x1, y1, x2, y2, net, layer, skip) {
  const t = { startX: x1, startY: y1, endX: x2, endY: y2 };
  for (const l of L) {
    if (l.net === net || l.layer !== layer || skip.has(l.primitiveId) || !l.net) continue;
    if (segInt(t, l)) return false;
  }
  return true;
}
function planFor(mv, pt) {
  const dx = mv.endX - mv.startX, dy = mv.endY - mv.startY, len = Math.hypot(dx, dy);
  const ux = dx / len, uy = dy / len;
  const skip = new Set([mv.primitiveId]);
  const other = 3 - mv.layer;
  for (const d1 of [18, 22, 26, 30, 35, 40, 46, 52, 60, 70, 80, 92, 105]) {
    const p1 = { x: Math.round(pt.x - ux * d1), y: Math.round(pt.y - uy * d1) };
    if (Math.hypot(p1.x - mv.startX, p1.y - mv.startY) < 6 || Math.hypot(p1.x - mv.endX, p1.y - mv.endY) < 6) continue;
    if (!okVia(p1.x, p1.y, mv.net, skip)) continue;
    if (!okSeg(mv.startX, mv.startY, p1.x, p1.y, mv.net, mv.layer, skip)) continue;
    for (const d2 of [18, 22, 26, 30, 35, 40, 46, 52, 60, 70, 80, 92, 105]) {
      const p2 = { x: Math.round(pt.x + ux * d2), y: Math.round(pt.y + uy * d2) };
      if (Math.hypot(p2.x - mv.startX, p2.y - mv.startY) < 6 || Math.hypot(p2.x - mv.endX, p2.y - mv.endY) < 6) continue;
      if (!okVia(p2.x, p2.y, mv.net, skip)) continue;
      if (!okSeg(p2.x, p2.y, mv.endX, mv.endY, mv.net, mv.layer, skip)) continue;
      if (!okSeg(p1.x, p1.y, p2.x, p2.y, mv.net, other, skip)) continue;
      return { p1, p2, other };
    }
  }
  return null;
}

const hits = [];
for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
  const a = L[i], b = L[j];
  if (a.net === b.net || a.layer !== b.layer || !a.net || !b.net) continue;
  const pt = segInt(a, b);
  if (pt) hits.push({ a, b, pt });
}
const log = [];
let fixed = 0;
const done = new Set();
for (const h of hits) {
  if (done.has(h.a.primitiveId) || done.has(h.b.primitiveId)) continue;
  let mv = null, plan = null, keep = null;
  for (const [m, k] of [[h.a, h.b], [h.b, h.a]]) {
    const p = planFor(m, h.pt);
    if (p) { mv = m; plan = p; keep = k; break; }
  }
  if (!plan) { log.push({ net: h.a.net + ' x ' + h.b.net, at: [Math.round(h.pt.x), Math.round(h.pt.y)], fail: 'no plan' }); continue; }
  const w = mv.lineWidth;
  await eda.pcb_PrimitiveLine.delete(mv.primitiveId);
  await eda.pcb_PrimitiveLine.create(mv.net, mv.layer, mv.startX, mv.startY, plan.p1.x, plan.p1.y, w, false);
  await eda.pcb_PrimitiveVia.create(mv.net, plan.p1.x, plan.p1.y, 12, 24, 0, '', null, false);
  await eda.pcb_PrimitiveLine.create(mv.net, plan.other, plan.p1.x, plan.p1.y, plan.p2.x, plan.p2.y, w, false);
  await eda.pcb_PrimitiveVia.create(mv.net, plan.p2.x, plan.p2.y, 12, 24, 0, '', null, false);
  await eda.pcb_PrimitiveLine.create(mv.net, mv.layer, plan.p2.x, plan.p2.y, mv.endX, mv.endY, w, false);
  done.add(mv.primitiveId); done.add(keep.primitiveId);
  fixed++;
  log.push({ net: mv.net + ' x ' + keep.net, at: [Math.round(h.pt.x), Math.round(h.pt.y)], p1: [plan.p1.x, plan.p1.y], p2: [plan.p2.x, plan.p2.y], via: 'L' + mv.layer + '->L' + plan.other });
  L = await eda.pcb_PrimitiveLine.getAll(); V = await eda.pcb_PrimitiveVia.getAll();
}
await eda.pcb_Document.save();
L = await eda.pcb_PrimitiveLine.getAll();
let left = 0;
for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
  const a = L[i], b = L[j];
  if (a.net === b.net || a.layer !== b.layer || !a.net || !b.net) continue;
  if (segInt(a, b)) left++;
}
return { found: hits.length, fixed, left, log };