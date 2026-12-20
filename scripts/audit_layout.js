// audit_layout.js —— 用真实焊盘几何检查器件叠压 / 出框 / 间距过小
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 600));
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const polys = await eda.pcb_PrimitivePolyline.getAll() || [];
let B = null;
for (const pl of polys) {
  const g = Array.isArray(pl.polygon) ? pl.polygon : (pl.polygon && pl.polygon.polygon);
  if (g && g[0] === 'R' && pl.layer === 11) { const [, x, y, w, h] = g; B = { x0: x, x1: x + w, y0: y - h, y1: y }; break; }
}
const box = c => {
  const own = pads.filter(p => String(p.primitiveId).startsWith(String(c.primitiveId)));
  if (!own.length) return null;
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  for (const p of own) {
    let w = 31.5, h = 35.4;
    if (Array.isArray(p.pad)) { w = p.pad[1]; h = p.pad[2]; }
    const rot = ((p.rotation || 0) % 180 + 180) % 180;
    const hw = Math.abs(rot - 90) < 1 ? h / 2 : w / 2, hh = Math.abs(rot - 90) < 1 ? w / 2 : h / 2;
    x0 = Math.min(x0, p.x - hw); x1 = Math.max(x1, p.x + hw);
    y0 = Math.min(y0, p.y - hh); y1 = Math.max(y1, p.y + hh);
  }
  return { name: (c.footprint && c.footprint.name) || c.name || c.primitiveId.slice(0, 6), x0, x1, y0, y1, cx: c.x, cy: c.y, rot: c.rotation };
};
const boxes = comps.map(box).filter(Boolean);
const overlaps = [];
for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
  const a = boxes[i], b = boxes[j];
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (ox > 0 && oy > 0) overlaps.push({ a: a.name, b: b.name, ox: +ox.toFixed(1), oy: +oy.toFixed(1), area: +(ox * oy).toFixed(0) });
}
const tight = [];
for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
  const a = boxes[i], b = boxes[j];
  const gx = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1);
  const gy = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
  const g = Math.max(gx, gy);
  if (g >= 0 && g < 12) tight.push({ a: a.name, b: b.name, gap: +g.toFixed(1) });
}
const outside = B ? boxes.filter(b => b.x0 < B.x0 || b.x1 > B.x1 || b.y0 < B.y0 || b.y1 > B.y1)
  .map(b => ({ name: b.name, box: [Math.round(b.x0), Math.round(b.y0), Math.round(b.x1), Math.round(b.y1)] })) : [];
return {
  board: B ? [B.x0, B.y0, B.x1, B.y1] : null,
  compCount: boxes.length,
  overlaps, tightCount: tight.length, tight: tight.slice(0, 20), outside,
  list: boxes.map(b => ({ n: b.name, box: [Math.round(b.x0), Math.round(b.y0), Math.round(b.x1), Math.round(b.y1)] }))
};