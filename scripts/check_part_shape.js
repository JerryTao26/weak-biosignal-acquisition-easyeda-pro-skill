// check_part_shape.js —— 布局前"看清器件实物"的通用工具
// 用法：改 DES 为要核对的位号；可选 SET 传 {x,y,rot} 直接落位再回读。
// 原理：封装名只给本体长宽，不给"插口在哪一侧"。所以读焊盘相对坐标：
//   ① 一排等间距小焊盘 = 信号脚（靠本体后端）；
//   ② 少数大焊盘 + layer 12（通孔）= 固定脚，位于本体两侧；
//   ③ 信号脚所在方向的"反面" = 插口/连接面，必须朝向板外。
const DES = 'J1';
const SET = { x: 195, y: 878, rot: 270 };

const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const c0 = comps.find(c => String(c.designator || '').toUpperCase() === DES.toUpperCase());
if (!c0) return { err: 'no component ' + DES };
if (SET) await eda.pcb_PrimitiveComponent.modify(c0.primitiveId, { x: SET.x, y: SET.y, rotation: SET.rot });

const c = (await eda.pcb_PrimitiveComponent.getAll() || []).find(x => x.primitiveId === c0.primitiveId);
const pads = (await eda.pcb_PrimitivePad.getAll() || []).filter(p => String(p.primitiveId).startsWith(c.primitiveId));
const rel = pads.map(p => ({ n: p.number, x: +(p.x - c.x).toFixed(1), y: +(p.y - c.y).toFixed(1), layer: p.layer, tht: p.layer === 12 }));

const smd = rel.filter(p => !p.tht), tht = rel.filter(p => p.tht);
const avg = arr => arr.reduce((s, v) => s + v, 0) / (arr.length || 1);
// 信号脚排布方向：主轴（x 或 y）跨度大的一侧
// 判定插口方向：信号脚重心相对"全部焊盘外接框中心"的偏移，取其反方向。
// （信号脚永远在本体后端，插口在相反一侧）
const cx = (Math.min(...rel.map(p => p.x)) + Math.max(...rel.map(p => p.x))) / 2;
const cy = (Math.min(...rel.map(p => p.y)) + Math.max(...rel.map(p => p.y))) / 2;
const dx = avg(smd.map(p => p.x)) - cx, dy = avg(smd.map(p => p.y)) - cy;
const sigAxis = Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y';
const mouth = sigAxis === 'x' ? (dx > 0 ? '-x' : '+x') : (dy > 0 ? '-y' : '+y');

const xs = pads.map(p => p.x), ys = pads.map(p => p.y);
const BOX = { x1: 60, x2: 2380, y1: 100, y2: 1500 };
const body = { x1: Math.min(...xs) - 40, x2: Math.max(...xs) + 40, y1: Math.min(...ys) - 40, y2: Math.max(...ys) + 40 };
const over = {
  left: +(BOX.x1 - body.x1).toFixed(1), right: +(body.x2 - BOX.x2).toFixed(1),
  bottom: +(BOX.y1 - body.y1).toFixed(1), top: +(body.y2 - BOX.y2).toFixed(1)
};
return {
  des: DES, fp: c.footprint && c.footprint.name, pos: { x: c.x, y: c.y, rot: c.rotation || 0 },
  padCount: pads.length, smd: smd.length, tht: tht.length,
  signalAxis: sigAxis, mouthFacing: mouth,
  boardOverhang: over, // >0 表示该侧伸出板外
  bodyBox: body,
  fixedPads: tht.map(p => ({ n: p.n, x: p.x, y: p.y })),
  signalPads: smd.map(p => ({ n: p.n, x: p.x, y: p.y })),
  hint: '插口朝向由 mouthFacing 给出：连接器应让插口侧贴板边（boardOverhang 该侧 ≈ 0~+100mil），固定脚必须全在板内。'
};