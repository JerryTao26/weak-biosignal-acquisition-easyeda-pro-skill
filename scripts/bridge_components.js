// 跨层桥接：同网络分裂块之间用「过孔 + 另一层直线 + 过孔」连通（含间距/过孔可行性校验）
const G = 2, CLR = 6, VIA_D = 24, VIA_H = 12;
const DRY = false;
const ONLY = ['GND', '+5V', '+3V3'];

const lines = await eda.pcb_PrimitiveLine.getAll() || [];
const vias = await eda.pcb_PrimitiveVia.getAll() || [];
const pads = await eda.pcb_PrimitivePad.getAll() || [];

const padWH = p => {
  let g = p.pad;
  if (typeof g === 'string') { try { g = JSON.parse(g); } catch (e) { g = null; } }
  if (!Array.isArray(g)) return [8, 8];
  if (g[0] === 'CIRCLE') return [g[1] * 2, g[1] * 2];
  return [g[1] || 8, g[2] || 8];
};
const widthOfNet = n => ({ '+5V': 16, '+3V3': 16, 'GND': 14 }[n] || 8);
const key = (ly, cx, cy) => ly + ':' + cx + ':' + cy;
const items = [];
let uid = 0;
const mark = (s, ly, x, y) => s.add(key(ly, Math.round(x / G), Math.round(y / G)));
for (const l of lines) {
  const s = new Set();
  const n = Math.max(1, Math.ceil(Math.hypot(l.endX - l.startX, l.endY - l.startY) / (G * 0.5)));
  for (let k = 0; k <= n; k++) { const t = k / n; mark(s, l.layer, l.startX + (l.endX - l.startX) * t, l.startY + (l.endY - l.startY) * t); }
  items.push({ id: uid++, net: l.net, cells: s, kind: 'line', layer: l.layer, pts: [[l.startX, l.startY], [l.endX, l.endY]] });
}
for (const v of vias) { const s = new Set(); for (const ly of [1, 2]) mark(s, ly, v.x, v.y); items.push({ id: uid++, net: v.net, cells: s, kind: 'via', layer: 0, pts: [[v.x, v.y]] }); }
for (const p of pads) {
  const [w, h] = padWH(p);
  const lays = (p.layer === 12 || p.layer === 0 || p.hole > 0) ? [1, 2] : [p.layer];
  const s = new Set();
  for (const ly of lays) for (let dx = -w / 2; dx <= w / 2 + 0.01; dx += G) for (let dy = -h / 2; dy <= h / 2 + 0.01; dy += G) mark(s, ly, p.x + dx, p.y + dy);
  items.push({ id: uid++, net: p.net, cells: s, kind: 'pad', layer: (lays.length > 1 ? 0 : p.layer), pts: [[p.x, p.y]], name: p.padNumber });
}
const parent = new Map(), find = a => { while (parent.get(a) !== a) { parent.set(a, parent.get(parent.get(a))); a = parent.get(a); } return a; };
const union = (a, b) => { a = find(a); b = find(b); if (a !== b) parent.set(a, b); };
for (const it of items) parent.set(it.id, it.id);
const owner = new Map();
for (const it of items) for (const c of it.cells) { if (owner.has(c)) union(it.id, owner.get(c)); else owner.set(c, it.id); }
const byNet = new Map();
for (const it of items) { if (!it.net) continue; if (!byNet.has(it.net)) byNet.set(it.net, new Map()); const m = byNet.get(it.net); const r = find(it.id); if (!m.has(r)) m.set(r, []); m.get(r).push(it); }

const segD = (px, py, ax, ay, bx, by) => {
  const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy;
  let t = L2 ? ((px - ax) * dx + (py - ay) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};
const segOK = (net, layer, x1, y1, x2, y2, w) => {
  const need = w / 2 + CLR;
  for (const l of lines) { if (l.net === net || l.layer !== layer) continue; const d = segD(l.startX, l.startY, x1, y1, x2, y2); if (d < need + l.lineWidth / 2) return false; const d2 = segD(l.endX, l.endY, x1, y1, x2, y2); if (d2 < need + l.lineWidth / 2) return false; }
  for (const v of vias) { if (v.net === net) continue; if (segD(v.x, v.y, x1, y1, x2, y2) < need + VIA_D / 2 + CLR) return false; }
  for (const p of pads) { if (p.net === net) continue; const [w2, h2] = padWH(p); if (segD(p.x, p.y, x1, y1, x2, y2) < need + Math.max(w2, h2) / 2) return false; }
  return true;
};
const viaOK = (net, x, y) => {
  const need = VIA_D / 2 + CLR;
  for (const p of pads) { if (p.net === net) continue; const [w2, h2] = padWH(p); const d = Math.max(Math.abs(p.x - x) - w2 / 2, Math.abs(p.y - y) - h2 / 2, 0); if (d < 0) return false; if (Math.hypot(Math.max(Math.abs(p.x - x) - w2 / 2, 0), Math.max(Math.abs(p.y - y) - h2 / 2, 0)) < need) return false; }
  for (const v of vias) { if (v.net === net) continue; if (Math.hypot(v.x - x, v.y - y) < VIA_D + CLR) return false; }
  for (const l of lines) { if (l.net === net) continue; if (segD(x, y, l.startX, l.startY, l.endX, l.endY) < need + l.lineWidth / 2) return false; }
  return true;
};

const plan = []; const skipped = [];
for (const [net, comps] of byNet) {
  if (ONLY.length && !ONLY.includes(net)) continue;
  if (comps.size < 2) continue;
  const w = widthOfNet(net);
  const padCount = g => g.filter(i => i.kind === 'pad').length;
  const list = [...comps.values()].sort((a, b) => padCount(b) - padCount(a));
  const main = list[0];
  for (let k = 1; k < list.length; k++) {
    const comp = list[k];
    let done = false;
    // 1) 同层直连
    let best = null;
    for (const a of comp) for (const pa of a.pts) for (const b of main) {
      if (!a.layer || !b.layer || a.layer !== b.layer) continue;
      for (const pb of b.pts) {
        const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
        if (d < 0.3 || (best && d >= best.d)) continue;
        best = { d, pa, pb, lay: a.layer };
      }
    }
    if (best && segOK(net, best.lay, best.pa[0], best.pa[1], best.pb[0], best.pb[1], w)) {
      plan.push({ net, kind: 'line', layer: best.lay, x1: best.pa[0], y1: best.pa[1], x2: best.pb[0], y2: best.pb[1], w, len: best.d });
      done = true;
    }
    if (done) continue;
    // 2) 跨层：a 处过孔 → 另一层直线 → b 处过孔
    let best2 = null;
    for (const a of comp) for (const pa of a.pts) for (const b of main) for (const pb of b.pts) {
      const d = Math.hypot(pa[0] - pb[0], pa[1] - pb[1]);
      if (d < 1 || (best2 && d >= best2.d)) continue;
      best2 = { d, pa, pb };
    }
    if (!best2) { skipped.push(`${net}: 无可桥接点`); continue; }
    const { pa, pb } = best2;
    if (!viaOK(net, pa[0], pa[1])) { skipped.push(`${net}: 起点无法放过孔 ${best2.d.toFixed(0)}mil`); continue; }
    if (!viaOK(net, pb[0], pb[1])) { skipped.push(`${net}: 终点无法放过孔 ${best2.d.toFixed(0)}mil`); continue; }
    let lay = 2, okSeg = segOK(net, 2, pa[0], pa[1], pb[0], pb[1], w);
    if (!okSeg) { lay = 1; okSeg = segOK(net, 1, pa[0], pa[1], pb[0], pb[1], w); }
    if (!okSeg) { skipped.push(`${net}: 跨层直线被阻挡 ${best2.d.toFixed(0)}mil`); continue; }
    plan.push({ net, kind: 'via', x: pa[0], y: pa[1] });
    plan.push({ net, kind: 'via', x: pb[0], y: pb[1] });
    plan.push({ net, kind: 'line', layer: lay, x1: pa[0], y1: pa[1], x2: pb[0], y2: pb[1], w, len: best2.d });
  }
}

let ok = 0, fail = 0;
if (!DRY) {
  for (const p of plan) {
    try {
      if (p.kind === 'line') await eda.pcb_PrimitiveLine.create(p.net, p.layer, p.x1, p.y1, p.x2, p.y2, p.w, false);
      else await eda.pcb_PrimitiveVia.create(p.net, p.x, p.y, VIA_H, VIA_D, 0, '', null, false);
      ok++;
    } catch (e) { fail++; }
  }
  await eda.pcb_Document.save();
}
return { plan: plan.length, ok, fail, detail: plan.map(p => p.kind === 'line' ? `${p.net} L${p.layer} 线 ${p.len.toFixed(0)}mil` : `${p.net} 过孔@${p.x.toFixed(0)},${p.y.toFixed(0)}`), skipped };