// audit_layout_via.js —— 布线前/布线后的规则体检（过孔 + 布局 + 可制造性）
// 规则口径：嘉立创 1-2 层免费打样（10x10cm 内，6/6mil，孔>=0.3mm/盘>=0.6mm）
// 输出：分级问题清单（错误=必须改，警告=建议改），带坐标与建议
const R = {
  CLR: 6,            // 线/焊盘/孔之间最小间距 mil
  VIA_DIA: 24,       // 过孔盘最小直径 mil (0.6mm)
  VIA_HOLE: 12,      // 过孔最小钻孔 mil (0.3mm)
  RING: 6,           // 最小环宽 mil
  EDGE: 20,          // 铜到板边最小距离 mil
  BODY_EDGE: 15,     // 器件本体到板边
  PAD_GAP: 8,        // 不同网络焊盘之间的最小可焊接间距
  ESCAPE: 30         // 细间距封装引脚出线通道最小宽度
};

const pads = await eda.pcb_PrimitivePad.getAll() || [];
const lines = await eda.pcb_PrimitiveLine.getAll() || [];
const vias = await eda.pcb_PrimitiveVia.getAll() || [];
const polys = await eda.pcb_PrimitivePolyline.getAll() || [];
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];

// ---- 板框 ----
let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
for (const p of polys) {
  if (p.layer !== 11) continue;
  for (const pt of (p.polyline || p.points || [])) {
    if (Array.isArray(pt) && pt.length >= 2) { bx0 = Math.min(bx0, pt[0]); bx1 = Math.max(bx1, pt[0]); by0 = Math.min(by0, pt[1]); by1 = Math.max(by1, pt[1]); }
  }
}
if (!isFinite(bx0)) { bx0 = 200; bx1 = 3100; by0 = 842; by1 = 2340; }

// ---- 几何工具 ----
function padHW(p) {
  const g = p.pad; let w = 24, h = 24;
  if (Array.isArray(g)) {
    if (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE') { w = g[1]; h = g[2]; }
    else if (g[0] === 'POLYGON' && Array.isArray(g[1])) {
      let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity;
      for (let i = 1; i < g.length; i++) {
        const v = g[i];
        if (Array.isArray(v)) { mnx = Math.min(mnx, v[0]); mxx = Math.max(mxx, v[0]); mny = Math.min(mny, v[1]); mxy = Math.max(mxy, v[1]); }
      }
      if (isFinite(mnx)) return { hw: (mxx - mnx) / 2, hh: (mxy - mny) / 2, poly: true };
    }
  }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
}
const PG = pads.map(p => { const o = padHW(p); return { ...p, hw: o.hw, hh: o.hh, poly: !!o.poly, tht: !!(p.hole && p.hole.length) }; });
function ptSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0; t = t < 0 ? 0 : (t > 1 ? 1 : t);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function rectDist(px, py, q) {
  const dx = Math.max(q.x - q.hw - px, 0, px - (q.x + q.hw));
  const dy = Math.max(q.y - q.hh - py, 0, py - (q.y + q.hh));
  return Math.hypot(dx, dy);
}
const issues = [];
const err = (kind, msg, at, hint) => issues.push({ lv: '错误', kind, msg, at, hint });
const warn = (kind, msg, at, hint) => issues.push({ lv: '警告', kind, msg, at, hint });

// ================= 一、过孔规则 =================
const VG = vias.map(v => ({ ...v, dia: v.dia || v.diameter || 0, hole: v.hole || v.holeDiameter || 0 }));
for (const v of VG) {
  const at = [Math.round(v.x), Math.round(v.y)];
  if (!v.dia || v.dia < R.VIA_DIA - 0.01) err('过孔盘径', `过孔盘径 ${v.dia}mil < ${R.VIA_DIA}mil（0.6mm 下限）`, at, '改盘径到 24mil');
  if (!v.hole || v.hole < R.VIA_HOLE - 0.01) err('过孔孔径', `钻孔 ${v.hole}mil < ${R.VIA_HOLE}mil（0.3mm 下限）`, at, '改孔径到 12mil');
  if (v.dia && v.hole && (v.dia - v.hole) / 2 < R.RING - 0.01) err('过孔环宽', `环宽 ${((v.dia - v.hole) / 2).toFixed(1)}mil < ${R.RING}mil`, at, '加大盘径或减小孔径');
  // 板边
  const dEdge = Math.min(v.x - bx0, bx1 - v.x, v.y - by0, by1 - v.y) - v.dia / 2;
  if (dEdge < R.EDGE) warn('过孔近板边', `过孔边缘到板框 ${dEdge.toFixed(1)}mil < ${R.EDGE}mil`, at, '向内移或删孔');
  // via in pad / 贴焊盘
  for (const q of PG) {
    const d = rectDist(v.x, v.y, q);
    const inside = Math.abs(v.x - q.x) < q.hw && Math.abs(v.y - q.y) < q.hh;
    if (inside) {
      if (q.net === v.net) err('盘中孔', `过孔落在本网焊盘 ${q.padNumber} 内部（${q.net}）→ 免费工艺不接受盘中孔（漏锡）`, at, '移到焊盘外侧 20mil 以上');
      else err('孔压焊盘', `过孔落在异网焊盘 ${q.padNumber}（${q.net}）内部`, at, '移走该过孔');
    } else if (d < R.CLR) err('孔焊盘间距', `过孔到异网焊盘 ${q.padNumber}（${q.net}）仅 ${d.toFixed(1)}mil < ${R.CLR}mil`, at, '移走或改走线');
  }
  // 异网走线
  for (const l of lines) {
    if (!l.net || l.net === v.net) continue;
    const d = ptSeg(v.x, v.y, l.startX, l.startY, l.endX, l.endY) - (l.lineWidth || 6) / 2 - v.dia / 2;
    if (d < R.CLR) err('孔线间距', `过孔到异网走线 ${(l.net)} 仅 ${d.toFixed(1)}mil < ${R.CLR}mil`, at, '重布该段');
  }
  // 孔孔距离
  for (const w of VG) {
    if (w === v || String(w.primitiveId) <= String(v.primitiveId)) continue;
    const d = Math.hypot(v.x - w.x, v.y - w.y) - v.dia / 2 - w.dia / 2;
    if (d < R.CLR) err('孔孔间距', `两过孔间距 ${d.toFixed(1)}mil < ${R.CLR}mil（${v.net}/${w.net}）`, at, '删重复孔或移开');
  }
}

// ================= 二、布局规则 =================
function bodyOf(fp) {
  const n = String(fp || '');
  if (/C0603|R0603|L0603|LED0603/.test(n)) return { w: 63, h: 32 };
  if (/SOT-23/.test(n)) return { w: 118, h: 110 };
  if (/SOIC-8/.test(n)) return { w: 193, h: 236 };
  if (/MSOP-10/.test(n)) return { w: 118, h: 197 };
  if (/USB/.test(n)) return { w: 352, h: 384 };
  if (/HDR-TH_6P/.test(n)) return { w: 600, h: 100 };
  if (/CONN-TH_3P/.test(n)) return { w: 315, h: 197 };
  return { w: 60, h: 60 };
}
const CG = comps.map(c => {
  const b = bodyOf(c.footprint && c.footprint.name);
  const swap = Math.abs(((c.rotation || 0) % 180 + 180) % 180 - 90) < 1;
  return { d: c.designator, x: c.x, y: c.y, rot: c.rotation || 0, fp: (c.footprint && c.footprint.name) || '', hw: (swap ? b.h : b.w) / 2, hh: (swap ? b.w : b.h) / 2 };
});
// 本体不重叠
for (let i = 0; i < CG.length; i++) for (let j = i + 1; j < CG.length; j++) {
  const a = CG[i], b = CG[j];
  const dx = Math.abs(a.x - b.x) - (a.hw + b.hw), dy = Math.abs(a.y - b.y) - (a.hh + b.hh);
  if (dx < 0 && dy < 0) err('器件叠压', `${a.d} 与 ${b.d} 本体相交`, [Math.round((a.x + b.x) / 2), Math.round((a.y + b.y) / 2)], '挪开至少 20mil');
  else if (dx < 10 && dy < 10) warn('器件过近', `${a.d} 与 ${b.d} 本体间隙 <10mil`, [Math.round((a.x + b.x) / 2), Math.round((a.y + b.y) / 2)], '留 20mil 便于返修');
}
// 本体出框 / 贴边
for (const c of CG) {
  const m = Math.min(c.x - c.hw - bx0, bx1 - (c.x + c.hw), c.y - c.hh - by0, by1 - (c.y + c.hh));
  const isConn = /^(J1|J2|J3)$/.test(c.d);
  if (m < 0) err('出板框', `${c.d} 本体越出板框 ${(-m).toFixed(1)}mil`, [Math.round(c.x), Math.round(c.y)], '内移或扩板框');
  else if (m < R.BODY_EDGE && !isConn) warn('本体贴边', `${c.d} 本体距板边 ${m.toFixed(1)}mil < ${R.BODY_EDGE}mil`, [Math.round(c.x), Math.round(c.y)], '内移');
}
// 铜到板边
for (const q of PG) {
  const m = Math.min(q.x - q.hw - bx0, bx1 - (q.x + q.hw), q.y - q.hh - by0, by1 - (q.y + q.hh));
  if (m < R.EDGE) warn('焊盘近板边', `${q.padNumber}（${q.net}）焊盘边缘距板框 ${m.toFixed(1)}mil < ${R.EDGE}mil`, [Math.round(q.x), Math.round(q.y)], '器件内移');
}
// 异网焊盘可焊间距
for (let i = 0; i < PG.length; i++) for (let j = i + 1; j < PG.length; j++) {
  const a = PG[i], b = PG[j];
  if (!a.net || !b.net || a.net === b.net) continue;
  const dx = Math.max(Math.abs(a.x - b.x) - a.hw - b.hw, 0);
  const dy = Math.max(Math.abs(a.y - b.y) - a.hh - b.hh, 0);
  const gap = Math.hypot(dx, dy);
  if (gap < R.PAD_GAP) warn('焊盘过近', `${a.padNumber}(${a.net}) 与 ${b.padNumber}(${b.net}) 间隙 ${gap.toFixed(1)}mil < ${R.PAD_GAP}mil`, [Math.round((a.x + b.x) / 2), Math.round((a.y + b.y) / 2)], '属密间距封装自带，可接受但桥连风险高');
}

// ================= 三、细间距封装出线通道 =================
const fine = CG.filter(c => /MSOP|QFN|USB/.test(c.fp));
for (const c of fine) {
  const own = PG.filter(q => Math.abs(q.x - c.x) < c.hw + 80 && Math.abs(q.y - c.y) < c.hh + 80);
  if (!own.length) continue;
  let blocked = 0, worst = null;
  for (const p of own) {
    // 沿 ±Y / ±X 各探 30mil，看有没有异网金属挡路
    const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0]];
    let okAny = false;
    for (const [dx, dy] of dirs) {
      let free = 0;
      for (let t = 5; t <= 60; t += 5) {
        const x = p.x + dx * t, y = p.y + dy * t;
        let hit = false;
        for (const q of PG) {
          if (!q.net || q.net === p.net) continue;
          if (rectDist(x, y, q) < R.CLR + 3) { hit = true; break; }
        }
        if (hit) break;
        free = t;
      }
      if (free >= R.ESCAPE) { okAny = true; break; }
      if (!worst || free < worst.free) worst = { pad: p.padNumber, free, dir: [dx, dy] };
    }
    if (!okAny) {
      blocked++;
      err('出线通道不足', `${c.d} 焊盘 ${p.padNumber}(${p.net}) 四向最长空走廊仅 ${worst ? worst.free : 0}mil < ${R.ESCAPE}mil`, [Math.round(p.x), Math.round(p.y)], '该脚无法扇出：需挪器件/改封装/加层');
    }
  }
}

// ================= 四、电源去耦就近性 =================
const caps = CG.filter(c => /^C\d+$/.test(c.d));
const ics = CG.filter(c => /^U\d+$/.test(c.d));
for (const u of ics) {
  for (const net of ['+3V3', '+5V']) {
    const pins = PG.filter(q => q.net === net && Math.abs(q.x - u.x) < u.hw + 60 && Math.abs(q.y - u.y) < u.hh + 60);
    if (!pins.length) continue;
    const near = caps.filter(c => PG.some(q => q.net === net && Math.abs(q.x - c.x) < 60 && Math.abs(q.y - c.y) < 60));
    if (!near.length) warn('去耦缺失', `${u.d} 的 ${net} 引脚附近 60mil 内没有同网去耦电容`, [Math.round(u.x), Math.round(u.y)], '按 §13 加 0.1uF 贴脚');
  }
}

// ================= 输出 =================
const byKind = {};
for (const it of issues) byKind[it.kind] = (byKind[it.kind] || 0) + 1;
return {
  board: { x0: bx0, y0: by0, x1: bx1, y1: by1, w: bx1 - bx0, h: by1 - by0 },
  counts: { pads: PG.length, lines: lines.length, vias: VG.length, comps: CG.length },
  summary: byKind,
  errors: issues.filter(i => i.lv === '错误').slice(0, 60),
  warnings: issues.filter(i => i.lv === '警告').slice(0, 60)
};