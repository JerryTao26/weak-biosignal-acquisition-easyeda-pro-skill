// fit_board_outline.js —— 板框跟着布局走（先摆件，再定板框）
// 原理：读全部器件+焊盘的真实坐标，算出"器件实际占位包围盒"，四边加边距后重建矩形板框（层 11）。
// 连接器贴边侧不给边距：插口要伸出/齐平板边，否则插不进去。
// 用法：DRY_RUN=true 先看数字，确认后改 false。
const DRY_RUN = false;
const MARGIN_SIDE = 60;      // 普通四边留白（mil）
const MARGIN_CONN = 0;       // 连接器插口侧留白：0 = 本体与板边齐平（可略凸）
const ROUND_TO = 10;
const CONNECTOR_SIDE = { J1: '-x' };  // 位号 → 插口朝向（来自 check_part_shape.js 的 mouthFacing）
const wait = ms => new Promise(r => setTimeout(r, ms));

const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const byPrim = {};
for (const p of pads) {
  const pid = String(p.primitiveId).split('|')[0];
  (byPrim[pid] = byPrim[pid] || []).push(p);
}
// 每个器件的实际占位 = 其焊盘外接框 + 本体余量（被动件 20、IC 40、连接器 60mil 近似）
const bodyPad = des => /^J/.test(des) ? 60 : (/^U|^D/.test(des) ? 40 : 20);
const boxes = [];
for (const c of comps) {
  const own = Object.entries(byPrim).filter(([pid]) => pid.startsWith(String(c.primitiveId))).flatMap(([, v]) => v);
  const use = own.length ? own : pads.filter(p => String(p.primitiveId).startsWith(String(c.primitiveId)));
  if (!use.length) continue;
  const bp = bodyPad(String(c.designator || ''));
  const xs = use.map(p => p.x), ys = use.map(p => p.y);
  boxes.push({
    des: c.designator,
    x1: Math.min(...xs) - bp, x2: Math.max(...xs) + bp,
    y1: Math.min(...ys) - bp, y2: Math.max(...ys) + bp
  });
}
if (!boxes.length) return { err: 'no boxes' };

const nx1 = Math.min(...boxes.map(b => b.x1)), nx2 = Math.max(...boxes.map(b => b.x2));
const ny1 = Math.min(...boxes.map(b => b.y1)), ny2 = Math.max(...boxes.map(b => b.y2));

// 连接器侧：若是 -x 朝外，则该侧边距用 MARGIN_CONN，且边界取该连接器本体的最外沿
let x0 = nx1 - MARGIN_SIDE, x1 = nx2 + MARGIN_SIDE, y0 = ny1 - MARGIN_SIDE, y1 = ny2 + MARGIN_SIDE;
for (const [des, side] of Object.entries(CONNECTOR_SIDE)) {
  const b = boxes.find(v => String(v.des).toUpperCase() === des);
  if (!b) continue;
  if (side === '-x') x0 = b.x1 - MARGIN_CONN;
  if (side === '+x') x1 = b.x2 + MARGIN_CONN;
  if (side === '-y') y0 = b.y1 - MARGIN_CONN;
  if (side === '+y') y1 = b.y2 + MARGIN_CONN;
}
const fl = v => Math.floor(v / ROUND_TO) * ROUND_TO, ce = v => Math.ceil(v / ROUND_TO) * ROUND_TO;
x0 = fl(x0); x1 = ce(x1); y0 = fl(y0); y1 = ce(y1);

const before = (await eda.pcb_PrimitivePolyline.getAll() || []).filter(p => p.layer === 11)
  .map(p => ({ id: p.primitiveId, poly: p.polygon }));
const target = { x0, x1, y0, y1, w: x1 - x0, h: y1 - y0, mm: [+((x1 - x0) * 0.0254).toFixed(1), +((y1 - y0) * 0.0254).toFixed(1)] };

if (!DRY_RUN) {
  for (const b of before) { try { await eda.pcb_PrimitivePolyline.delete(b.id); } catch (e) {} }
  await wait(600);
  const poly = eda.pcb_MathPolygon.createPolygon(['R', x0, y1, x1 - x0, y1 - y0, 0, 0]);
  await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);
  await wait(900);
  await eda.pcb_Document.save();
}
const after = (await eda.pcb_PrimitivePolyline.getAll() || []).filter(p => p.layer === 11).map(p => p.polygon);
const outside = boxes.filter(b => b.x1 < x0 - 0.5 || b.x2 > x1 + 0.5 || b.y1 < y0 - 0.5 || b.y2 > y1 + 0.5).map(b => b.des);
return { target, beforeCount: before.length, afterCount: after.length, after, compsOutside: outside, dryRun: DRY_RUN };