// ============================================================
// layout_by_footprint.js —— 先读封装实物尺寸，再做功能分区布局（v2）
// 规则：
//   1) footprint 名里带 L/W/P（毫米）→ 换算出真实 body 尺寸 + courtyard
//   2) 连接器贴边、模拟前端居中靠输入、电源靠输入口、ADC 靠输出排针
//   3) 被动件围绕"它服务的 IC"环形扇出，半径考虑双方实际尺寸，避免叠件
//   4) 旋转 90° 时按交换后的宽高算占位（否则会假越界/假重叠）
// 用法：DRY_RUN=true 出报告；false 落位并保存
// ============================================================
const CFG = { DRY_RUN: false, GAP: 45, EDGE: 40, MM: 39.3701, TOL: 2 };
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const polys = await eda.pcb_PrimitivePolyline.getAll() || [];
let B = null;
for (const pl of polys) {
  const g = Array.isArray(pl.polygon) ? pl.polygon : (pl.polygon && pl.polygon.polygon);
  if (g && g[0] === 'R') { const [, x, y, w, h] = g; B = { x0: x, x1: x + w, y0: y - h, y1: y }; break; }
}
if (!B) { const xs = pads.map(p => p.x), ys = pads.map(p => p.y); B = { x0: Math.min(...xs) - 100, x1: Math.max(...xs) + 100, y0: Math.min(...ys) - 100, y1: Math.max(...ys) + 100 }; }

function bodySize(n0) {
  const n = String(n0 || '');
  const L = n.match(/L([\d.]+)/), W = n.match(/W([\d.]+)/);
  if (L && W) return { w: parseFloat(L[1]) * CFG.MM, h: parseFloat(W[1]) * CFG.MM, src: 'L/W' };
  if (/^[CR]0603/i.test(n) || /^LED0603/i.test(n)) return { w: 63, h: 32, src: '0603 1.6×0.8' };
  if (/USB-C/i.test(n)) return { w: 354, h: 291, src: 'USB-C 16P 9.0×7.4' };
  if (/CONN-TH_3P-P2\.00/i.test(n)) return { w: 244, h: 177, src: 'HX2.0-3P 6.2×4.5' };
  if (/HDR-TH_6P-P2\.54/i.test(n)) return { w: 598, h: 98, src: '2.54×6 15.2×2.5' };
  return { w: 80, h: 60, src: 'default' };
}
const items = comps.map(c => {
  const bs = bodySize(c.footprint && c.footprint.name);
  const des = c.designator;
  const cw = /^J\d/.test(des) ? 40 : /^U\d/.test(des) ? 25 : 18;
  const own = pads.filter(p => String(p.primitiveId).startsWith(String(c.primitiveId)));
  return { id: c.primitiveId, des, fp: c.footprint && c.footprint.name, x: c.x, y: c.y, rot: c.rotation || 0, w: bs.w, h: bs.h, cw, src: bs.src, nets: [...new Set(own.map(p => p.net).filter(Boolean))] };
});
const byDes = d => items.find(i => i.des === d);
const dims = (it, rot) => (Math.abs((rot || 0) % 180) === 90 ? { w: it.h, h: it.w } : { w: it.w, h: it.h });
const rect = (it, x, y, rot, grow = 0) => { const d = dims(it, rot); return { x0: x - d.w / 2 - it.cw - grow, x1: x + d.w / 2 + it.cw + grow, y0: y - d.h / 2 - it.cw - grow, y1: y + d.h / 2 + it.cw + grow, des: it.des }; };
const clash = (a, b, gap) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;

const ANCHOR = {
  // J1：USB-C 母座必须"开口朝板外、本体与板边齐平"。焊盘实测：信号脚一排在后端、4 个固定脚在两侧，
  // 插口在前端（-y 方向）；rot=90 后插口朝 -x，故贴左板边摆放，固定脚留在板内。
  J1: [250, 1350, 270], J2: [420, 430, 0], J3: [2620, 900, 90],
  U2: [1050, 1720, 0], U3: [1300, 830, 0], U4: [1600, 1720, 0],
  U6: [600, 830, 0], U5: [2150, 1720, 0], U1: [520, 1720, 0], D1: [1960, 830, 0]
};
const MANUAL = {
  R1: 'U2', R2: 'U2', R3: 'U2', C1: 'U2', C2: 'U2', C3: 'U2',
  R6: 'U3', C7: 'U3', R7: 'U3', C8: 'U3', C9: 'U3', C15: 'U3',
  R8: 'U4', R9: 'U4', R10: 'U4', C10: 'U4',
  R4: 'U6', R5: 'U6', C4: 'U6',
  R12: 'U5', R13: 'U5', R14: 'U5', C11: 'U5', C13: 'U5', C14: 'U5',
  C12: 'U1', C5: 'U1', C6: 'U1', R15: 'J1', R16: 'J1', R17: 'D1'
};
const anchorOf = it => ANCHOR[it.des] ? it.des : (MANUAL[it.des] || (() => {
  let best = 'U3', bestN = -1;
  for (const a of Object.keys(ANCHOR)) { const ai = byDes(a); if (!ai) continue; const n = it.nets.filter(x => ai.nets.includes(x)).length; if (n > bestN) { bestN = n; best = a; } }
  return best;
})());

const occ = []; const pos = {}; const plan = [];
const fits = (it, x, y, rot) => {
  const r = rect(it, x, y, rot, 0);
  if (r.x0 < B.x0 + CFG.EDGE || r.x1 > B.x1 - CFG.EDGE || r.y0 < B.y0 + CFG.EDGE || r.y1 > B.y1 - CFG.EDGE) return false;
  return !occ.some(o => clash(r, o.area, CFG.GAP));
};
const place = (it, x, y, rot, why) => {
  if (!fits(it, x, y, rot)) {
    let found = false;
    for (let ring = 1; ring <= 14 && !found; ring++) {
      for (let k = 0; k < 20 && !found; k++) {
        const ang = (k / 20) * Math.PI * 2 + ring * 0.3;
        const nx = Math.round(x + ring * 55 * Math.cos(ang)), ny = Math.round(y + ring * 55 * Math.sin(ang));
        if (fits(it, nx, ny, rot)) { x = nx; y = ny; found = true; }
      }
    }
    if (!found) { pos[it.des] = { x, y, rot, ok: false }; plan.push({ des: it.des, x, y, rot, why: why + '（无空位）' }); return; }
  }
  pos[it.des] = { x, y, rot, ok: true };
  occ.push({ des: it.des, area: rect(it, x, y, rot, 0) });
  plan.push({ des: it.des, x, y, rot, why });
};

// 1) 大件先落位（大件定骨架，小件填空）
const anchors = Object.entries(ANCHOR).sort((a, b) => (byDes(b[0]).w * byDes(b[0]).h) - (byDes(a[0]).w * byDes(a[0]).h));
for (const [des, [x, y, rot]] of anchors) { const it = byDes(des); if (it) place(it, x, y, rot, '锚点：功能分区'); }
// 2) 被动件围绕所属 IC 扇出：半径从"两颗器件尺寸之和"起步，避免压上去
const passives = items.filter(i => !ANCHOR[i.des]).sort((a, b) => (b.w * b.h) - (a.w * a.h));
for (const it of passives) {
  const ap = pos[anchorOf(it)] || { x: it.x, y: it.y, rot: 0 };
  const ai = byDes(anchorOf(it)) || it;
  const base = Math.max(75, (Math.max(ai.w, ai.h) + Math.max(it.w, it.h)) / 2 + 30);
  let done = false;
  for (let ring = 0; ring < 10 && !done; ring++) {
    const r = base + ring * 45;
    for (let k = 0; k < 20 && !done; k++) {
      const ang = (k / 20) * Math.PI * 2 + ring * 0.42;
      const x = Math.round(ap.x + r * Math.cos(ang)), y = Math.round(ap.y + r * Math.sin(ang));
      const rot = Math.abs(Math.cos(ang)) > Math.abs(Math.sin(ang)) ? 0 : 90;
      if (!fits(it, x, y, rot)) continue;
      place(it, x, y, rot, '随 ' + anchorOf(it) + '（' + Math.round(r) + 'mil）');
      done = true;
    }
  }
  if (!done) place(it, it.x, it.y, it.rot, '随 ' + anchorOf(it) + '（保持原位）');
}

let moved = 0; const failed = [];
if (!CFG.DRY_RUN) {
  for (const p of plan) {
    const it = byDes(p.des); if (!it || pos[p.des].ok === false) continue;
    if (Math.abs(it.x - p.x) < 1 && Math.abs(it.y - p.y) < 1 && (it.rot || 0) === p.rot) continue;
    try { await eda.pcb_PrimitiveComponent.modify(it.id, { x: p.x, y: p.y, rotation: p.rot }); moved++; }
    catch (e) { failed.push(p.des); }
  }
  await eda.pcb_Document.save();
  await new Promise(r => setTimeout(r, 800));
}

// 校验（DRY_RUN 时用计划坐标校验，落盘后用板上真实坐标校验）
const after = CFG.DRY_RUN
  ? plan.filter(p => pos[p.des] && pos[p.des].ok !== false).map(p => {
    const it = byDes(p.des);
    return { des: p.des, x: p.x, y: p.y, rot: p.rot, r: rect(it, p.x, p.y, p.rot, 0) };
  })
  : (await eda.pcb_PrimitiveComponent.getAll() || []).map(c => {
    const it = items.find(i => i.id === c.primitiveId) || { w: 80, h: 60, cw: 18 };
    return { des: c.designator, x: c.x, y: c.y, rot: c.rotation || 0, r: rect(it, c.x, c.y, c.rotation || 0, 0) };
  });
const over = []; let tight = 0;
for (let i = 0; i < after.length; i++) for (let j = i + 1; j < after.length; j++) {
  const a = after[i].r, b = after[j].r;
  if (a.x0 < b.x1 - CFG.TOL && b.x0 < a.x1 - CFG.TOL && a.y0 < b.y1 - CFG.TOL && b.y0 < a.y1 - CFG.TOL) over.push(after[i].des + '/' + after[j].des);
  else if (clash(a, b, 8)) tight++;
}
const outside = after.filter(a => a.r.x0 < B.x0 || a.r.x1 > B.x1 || a.r.y0 < B.y0 || a.r.y1 > B.y1).map(a => a.des);
return {
  board: B, dryRun: CFG.DRY_RUN, moved, failed,
  realSizes: items.filter(i => i.src !== 'default').length + '/' + items.length,
  overlap: over, tightGap8: tight, outside,
  plan: CFG.DRY_RUN ? plan : undefined
};