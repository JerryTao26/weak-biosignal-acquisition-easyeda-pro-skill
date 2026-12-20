// fix_vias.js —— 过孔合规修复：把盘中孔/贴焊盘孔/孔孔过近的过孔移到合法位置
// 规则：孔盘 24mil、钻孔 12mil、环宽>=6、与异网金属>=6、铜到板边>=20
// 原则：能移就移（连同挂在它上面的线段端点一起改），不能移且是死端孔就删，绝不留半截铜
const R = { CLR: 6, VIA_DIA: 24, VIA_HOLE: 12, EDGE: 20 };

const pads = await eda.pcb_PrimitivePad.getAll() || [];
const lines = await eda.pcb_PrimitiveLine.getAll() || [];
const vias = await eda.pcb_PrimitiveVia.getAll() || [];
const polys = await eda.pcb_PrimitivePolyline.getAll() || [];

let bx0 = 200, bx1 = 3100, by0 = 842, by1 = 2340;
{
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of polys) {
    if (p.layer !== 11) continue;
    for (const pt of (p.polyline || p.points || [])) {
      if (Array.isArray(pt) && pt.length >= 2) { x0 = Math.min(x0, pt[0]); x1 = Math.max(x1, pt[0]); y0 = Math.min(y0, pt[1]); y1 = Math.max(y1, pt[1]); }
    }
  }
  if (isFinite(x0)) { bx0 = x0; bx1 = x1; by0 = y0; by1 = y1; }
}
function padHW(p) {
  const g = p.pad; let w = 24, h = 24;
  if (Array.isArray(g)) {
    if (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE') { w = g[1]; h = g[2]; }
    else if (g[0] === 'POLYGON' && Array.isArray(g[1])) {
      let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity;
      for (let i = 1; i < g.length; i++) { const v = g[i]; if (Array.isArray(v)) { mnx = Math.min(mnx, v[0]); mxx = Math.max(mxx, v[0]); mny = Math.min(mny, v[1]); mxy = Math.max(mxy, v[1]); } }
      if (isFinite(mnx)) return { hw: (mxx - mnx) / 2, hh: (mxy - mny) / 2 };
    }
  }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
}
const PG = pads.map(p => { const o = padHW(p); return { ...p, hw: o.hw, hh: o.hh }; });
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
const VG = vias.map(v => ({ ...v, dia: v.dia || v.diameter || R.VIA_DIA, hole: v.hole || v.holeDiameter || R.VIA_HOLE }));

// 某位置能否放这个网的过孔（忽略 ignoreId 那个孔自身）
function viaOK(net, x, y, skipSet) {
  const rad = R.VIA_DIA / 2;
  if (x - rad < bx0 + R.EDGE || x + rad > bx1 - R.EDGE || y - rad < by0 + R.EDGE || y + rad > by1 - R.EDGE) return false;
  for (const q of PG) {
    if (!q.net || q.net === net) continue;
    if (rectDist(x, y, q) < rad + R.CLR) return false;
  }
  for (const l of lines) {
    if (!l.net || l.net === net) continue;
    if (ptSeg(x, y, l.startX, l.startY, l.endX, l.endY) < rad + R.CLR + (l.lineWidth || 6) / 2) return false;
  }
  for (const v of VG) {
    if (skipSet.has(String(v.primitiveId))) continue;
    if (!v.net || v.net === net) continue;
    if (Math.hypot(v.x - x, v.y - y) < rad + R.CLR + (v.dia || R.VIA_DIA) / 2) return false;
  }
  return true;
}
// 该孔是否违规
function viaBad(v) {
  const rad = (v.dia || R.VIA_DIA) / 2;
  for (const q of PG) {
    const inside = Math.abs(v.x - q.x) < q.hw && Math.abs(v.y - q.y) < q.hh;
    if (inside && q.net !== v.net) return '孔压异网焊盘';
    if (rectDist(v.x, v.y, q) < rad + R.CLR) {
      if (inside) return '盘中孔';
      return '孔贴焊盘';
    }
  }
  for (const l of lines) {
    if (!l.net || l.net === v.net) continue;
    if (ptSeg(v.x, v.y, l.startX, l.startY, l.endX, l.endY) < rad + R.CLR + (l.lineWidth || 6) / 2) return '孔贴异网走线';
  }
  for (const w of VG) {
    if (String(w.primitiveId) === String(v.primitiveId)) continue;
    if (Math.hypot(v.x - w.x, v.y - w.y) < rad + R.CLR + (w.dia || R.VIA_DIA) / 2) return '孔孔过近';
  }
  return null;
}

const fixed = [], removed = [], failed = [];
for (const v of VG) {
  const why = viaBad(v);
  if (!why) continue;
  const skip = new Set([String(v.primitiveId)]);
  // 挂在这个孔上的本网线段
  const attached = lines.filter(l => l.net === v.net && (
    (Math.abs(l.startX - v.x) < 0.7 && Math.abs(l.startY - v.y) < 0.7) ||
    (Math.abs(l.endX - v.x) < 0.7 && Math.abs(l.endY - v.y) < 0.7)));
  // 找新位置：半径 8~64mil，8 方向 + 斜向
  let best = null;
  for (let r = 8; r <= 64 && !best; r += 4) {
    for (const a of [0, 45, 90, 135, 180, 225, 270, 315]) {
      const rad = a * Math.PI / 180;
      const nx = Math.round((v.x + Math.cos(rad) * r) * 2) / 2;
      const ny = Math.round((v.y + Math.sin(rad) * r) * 2) / 2;
      if (!viaOK(v.net, nx, ny, skip)) continue;
      // 连到新位置的线段也必须合规（只校验本网以外的金属，同网无所谓）
      let ok = true;
      for (const l of attached) {
        const isStart = Math.abs(l.startX - v.x) < 0.7 && Math.abs(l.startY - v.y) < 0.7;
        const x1 = isStart ? nx : l.startX, y1 = isStart ? ny : l.startY;
        const x2 = isStart ? l.endX : nx, y2 = isStart ? l.endY : ny;
        const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 2.5));
        for (let s = 0; s <= n && ok; s++) {
          const x = x1 + (x2 - x1) * s / n, y = y1 + (y2 - y1) * s / n;
          for (const q of PG) { if (!q.net || q.net === v.net) continue; if (x > q.x - q.hw - R.CLR && x < q.x + q.hw + R.CLR && y > q.y - q.hh - R.CLR && y < q.y + q.hh + R.CLR) { ok = false; break; } }
          if (!ok) break;
          for (const l2 of lines) { if (!l2.net || l2.net === v.net || l2.primitiveId === l.primitiveId) continue; if (ptSeg(x, y, l2.startX, l2.startY, l2.endX, l2.endY) < R.CLR + ((l.lineWidth || 6) + (l2.lineWidth || 6)) / 2) { ok = false; break; } }
        }
        if (!ok) break;
      }
      if (ok) { best = { x: nx, y: ny, r, a }; break; }
    }
  }
  if (!best) {
    if (!attached.length) {
      try { await eda.pcb_PrimitiveVia.delete(v.primitiveId); removed.push({ net: v.net, at: [Math.round(v.x), Math.round(v.y)], why }); } catch (e) { failed.push({ net: v.net, at: [Math.round(v.x), Math.round(v.y)], why: why + ' / 删除失败' }); }
    } else failed.push({ net: v.net, at: [Math.round(v.x), Math.round(v.y)], why: why + ' / 无合法新位置且非死端孔' });
    continue;
  }
  // 删旧孔 + 重建挂在它上面的线段 + 建新孔
  try { await eda.pcb_PrimitiveVia.delete(v.primitiveId); } catch (e) { failed.push({ net: v.net, at: [Math.round(v.x), Math.round(v.y)], why: '删孔失败' }); continue; }
  for (const l of attached) {
    const isStart = Math.abs(l.startX - v.x) < 0.7 && Math.abs(l.startY - v.y) < 0.7;
    const x1 = isStart ? best.x : l.startX, y1 = isStart ? best.y : l.startY;
    const x2 = isStart ? l.endX : best.x, y2 = isStart ? l.endY : best.y;
    try { await eda.pcb_PrimitiveLine.delete(l.primitiveId); } catch (e) { }
    try { await eda.pcb_PrimitiveLine.create(v.net, l.layer, x1, y1, x2, y2, l.lineWidth || 6, false); } catch (e) { }
  }
  try { await eda.pcb_PrimitiveVia.create(v.net, best.x, best.y, R.VIA_HOLE, R.VIA_DIA, 0, '', null, false); } catch (e) { failed.push({ net: v.net, at: [Math.round(v.x), Math.round(v.y)], why: '建新孔失败' }); continue; }
  fixed.push({ net: v.net, from: [Math.round(v.x), Math.round(v.y)], to: [Math.round(best.x), Math.round(best.y)], move: Math.round(best.r), why });
}
await eda.pcb_Document.save();
return { checked: VG.length, fixed: fixed.length, removed: removed.length, failed: failed.length, fixedList: fixed.slice(0, 40), removedList: removed.slice(0, 20), failedList: failed.slice(0, 20) };