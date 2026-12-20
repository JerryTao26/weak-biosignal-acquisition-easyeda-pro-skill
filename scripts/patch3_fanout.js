// patch3_fanout.js —— 细间距/被围焊盘的最后一公里
// 对每个未连上的焊盘：沿 4 个方向试探出去 → 打孔换层 → 在另一层 3mil 间距下走 L 形接回同网络
// 同时把 pcb_PrimitivePour.create 的签名返回出来（下一步做铺铜要用）
const CLR = 3, VD = 20, VH = 10;
const rawPads = await eda.pcb_PrimitivePad.getAll() || [];
const toL = l => ({ id: l.primitiveId, net: l.net, layer: l.layer, x1: l.startX, y1: l.startY, x2: l.endX, y2: l.endY, w: l.lineWidth });
const viasRaw = await eda.pcb_PrimitiveVia.getAll() || [];
const segDist = (a, b) => {
  const d2 = (px, py, x1, y1, x2, y2) => { const dx = x2 - x1, dy = y2 - y1; const L2 = dx * dx + dy * dy; let t = L2 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); };
  return Math.min(d2(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2), d2(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2), d2(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2), d2(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2));
};
const padHalf = p => { let w = 24, h = 24; if (Array.isArray(p.pad)) { w = p.pad[1] || 24; h = p.pad[2] || 24; } const r = ((p.rotation || 0) % 180 + 180) % 180; return { hw: (Math.abs(r - 90) < 1 ? h : w) / 2, hh: (Math.abs(r - 90) < 1 ? w : h) / 2 }; };
const pads = rawPads.map(p => { const { hw, hh } = padHalf(p); return { net: p.net, x: p.x, y: p.y, layer: p.layer, hw, hh, lays: p.layer === 12 ? [1, 2] : [p.layer] }; });
const widthOf = n => ({ '+5V': 16, '+3V3': 16, 'GND': 14, 'VREF': 10, 'VREF_BUF': 10 })[n] || 6;
let L = (await eda.pcb_PrimitiveLine.getAll() || []).map(toL);
const touched = (p, lines) => lines.some(l => l.net === p.net && p.lays.includes(l.layer) && segDist(l, { x1: p.x, y1: p.y, x2: p.x, y2: p.y }) <= Math.max(p.hw, p.hh) + l.w / 2)
  || viasRaw.some(v => v.net === p.net && Math.hypot(v.x - p.x, v.y - p.y) < 20);

const clearOf = (s, layer, net, w) => {
  for (const l of L) { if (l.layer !== layer || l.net === net) continue; if (segDist(s, l) < CLR + w / 2 + l.w / 2) return false; }
  // 焊盘按"矩形"算距离（用外接圆会过度保守，长条形焊盘旁边明明有空隙却判死）
  const steps = Math.max(2, Math.ceil(Math.hypot(s.x2 - s.x1, s.y2 - s.y1) / 2));
  for (const q of pads) {
    if (q.net === net || !q.lays.includes(layer)) continue;
    if (Math.abs(q.x - s.x1) > 700 && Math.abs(q.x - s.x2) > 700) continue;
    for (let k = 0; k <= steps; k++) {
      const px = s.x1 + (s.x2 - s.x1) * k / steps, py = s.y1 + (s.y2 - s.y1) * k / steps;
      const dx = Math.max(Math.abs(px - q.x) - q.hw, 0), dy = Math.max(Math.abs(py - q.y) - q.hh, 0);
      if (Math.hypot(dx, dy) < CLR + w / 2) return false;
    }
  }
  return true;
};

const bad = pads.filter(p => p.net && !p.net.startsWith('NC_') && !touched(p, L));
const done = [], fail = [];
for (const p of bad) {
  const w = widthOf(p.net);
  const homeL = p.lays[0], otherL = homeL === 1 ? 2 : 1;
  let solved = false;
  for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    if (solved) break;
    for (const dist of [0, 30, 45, 60, 80, 110, 150]) {
      const tx = p.x + dx * dist, ty = p.y + dy * dist;
      const stub = { x1: p.x, y1: p.y, x2: tx, y2: ty };
      if (dist > 0 && !clearOf(stub, homeL, p.net, w)) continue;
      // 目标点换层后找最近同网络铜
      let best = null, bd = 1e9;
      for (const l of L) {
        if (l.net !== p.net || l.layer !== otherL) continue;
        for (const [x, y] of [[l.x1, l.y1], [l.x2, l.y2]]) { const d = Math.hypot(x - tx, y - ty); if (d < bd) { bd = d; best = { x, y }; } }
      }
      if (!best || bd > 900) continue;
      const routes = [
        [{ x1: tx, y1: ty, x2: best.x, y2: ty }, { x1: best.x, y1: ty, x2: best.x, y2: best.y }],
        [{ x1: tx, y1: ty, x2: tx, y2: best.y }, { x1: tx, y1: best.y, x2: best.x, y2: best.y }]
      ];
      let good = null;
      for (const r of routes) { if (r.every(s => Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 0.1 || clearOf(s, otherL, p.net, w))) { good = r; break; } }
      if (!good) continue;
      try { await eda.pcb_PrimitiveLine.create(p.net, homeL, p.x, p.y, tx, ty, w, false); } catch (e) { continue; }
      try { await eda.pcb_PrimitiveVia.create(p.net, tx, ty, VH, VD, 0, '', null, false); } catch (e) { }
      for (const s of good) { if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 0.1) continue; try { await eda.pcb_PrimitiveLine.create(p.net, otherL, s.x1, s.y1, s.x2, s.y2, w, false); } catch (e) { } }
      done.push({ net: p.net, from: [Math.round(p.x), Math.round(p.y)], via: [Math.round(tx), Math.round(ty)], to: [Math.round(best.x), Math.round(best.y)] });
      solved = true; break;
    }
  }
  if (!solved) fail.push({ net: p.net, x: Math.round(p.x), y: Math.round(p.y) });
}
await eda.pcb_Document.save();
await new Promise(r => setTimeout(r, 500));
L = (await eda.pcb_PrimitiveLine.getAll() || []).map(toL);
let v = 0;
for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) { const a = L[i], b = L[j]; if (a.layer !== b.layer || a.net === b.net) continue; if (segDist(a, b) < CLR + a.w / 2 + b.w / 2 - 0.01) v++; }
const still = pads.filter(p => p.net && !p.net.startsWith('NC_') && !touched(p, L));
return { fixed: done, failed: fail, left: still.map(p => ({ net: p.net, x: Math.round(p.x), y: Math.round(p.y) })), spacing: v, pourSig: String(eda.pcb_PrimitivePour.create).slice(0, 500) };