// ============================================================
// patch_connections.js —— 收尾修补
// 1) 删掉参与间距冲突的短线段（长度 < 40 mil 的收口段）
// 2) 对仍未连上的焊盘，用"两段 L 形"补线（逐条做间距/交叉校验）
// 3) 复检并返回结果
// ============================================================
const CLR = 6;
const rawPads = await eda.pcb_PrimitivePad.getAll() || [];
const rawLines = () => eda.pcb_PrimitiveLine.getAll();
const toL = l => ({ id: l.primitiveId, net: l.net, layer: l.layer, x1: l.startX, y1: l.startY, x2: l.endX, y2: l.endY, w: l.lineWidth });
const pads = rawPads.map(p => {
  let w = 24, h = 24; if (Array.isArray(p.pad)) { w = p.pad[1] || 24; h = p.pad[2] || 24; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  const hw = Math.abs(rot - 90) < 1 ? h / 2 : w / 2, hh = Math.abs(rot - 90) < 1 ? w / 2 : h / 2;
  return { net: p.net, x: p.x, y: p.y, layer: p.layer, hw, hh, lays: p.layer === 12 ? [1, 2] : [p.layer] };
});

const segDist = (a, b) => {
  const d2 = (px, py, x1, y1, x2, y2) => { const dx = x2 - x1, dy = y2 - y1; const L2 = dx * dx + dy * dy; let t = L2 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); };
  return Math.min(d2(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2), d2(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2), d2(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2), d2(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2));
};

// 1) 删短冲突段
let L = (await rawLines()).map(toL);
const viol = [];
for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
  const a = L[i], b = L[j];
  if (a.layer !== b.layer || a.net === b.net) continue;
  const need = CLR + a.w / 2 + b.w / 2;
  if (!(Math.abs(a.x1 - b.x2) < 4000)) continue;
  if (segDist(a, b) < need - 0.01) viol.push([a, b]);
}
const kill = new Set();
for (const [a, b] of viol) {
  const la = Math.hypot(a.x2 - a.x1, a.y2 - a.y1), lb = Math.hypot(b.x2 - b.x1, b.y2 - b.y1);
  const t = la <= lb ? a : b;
  if (Math.min(la, lb) < 40) kill.add(t.id);
}
let removed = 0;
for (const id of kill) { try { await eda.pcb_PrimitiveLine.delete(id); removed++; } catch (e) { } }
if (removed) await eda.pcb_Document.save();

// 2) 补未连上的焊盘
const padTouched = (p, lines) => {
  for (const l of lines) {
    if (l.net !== p.net || !p.lays.includes(l.layer)) continue;
    if (segDist(l, { x1: p.x, y1: p.y, x2: p.x, y2: p.y }) <= Math.max(p.hw, p.hh) + l.w / 2) return true;
  }
  return false;
};
const created = [], failed = [];
for (let round = 0; round < 2; round++) {
  L = (await rawLines()).map(toL);
  const bad = pads.filter(p => p.net && !p.net.startsWith('NC_') && !padTouched(p, L));
  if (!bad.length) break;
  for (const p of bad) {
    // 找同网络最近的线端点
    let best = null, bd = 1e9;
    for (const l of L) {
      if (l.net !== p.net || !p.lays.includes(l.layer)) continue;
      for (const [x, y] of [[l.x1, l.y1], [l.x2, l.y2]]) {
        const d = Math.hypot(x - p.x, y - p.y);
        if (d < bd) { bd = d; best = { x, y, layer: l.layer, net: l.net }; }
      }
    }
    if (!best || bd > 500) { failed.push({ net: p.net, x: Math.round(p.x), y: Math.round(p.y), why: 'no near same-net copper' }); continue; }
    const w = ({ '+5V': 20, '+3V3': 20, 'GND': 16, 'VREF': 12, 'VREF_BUF': 12 })[p.net] || 10;
    const cands = [
      [{ x1: p.x, y1: p.y, x2: best.x, y2: p.y }, { x1: best.x, y1: p.y, x2: best.x, y2: best.y }],
      [{ x1: p.x, y1: p.y, x2: p.x, y2: best.y }, { x1: p.x, y1: best.y, x2: best.x, y2: best.y }]
    ];
    let done = false;
    for (const cand of cands) {
      let ok = true;
      for (const s of cand) {
        if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 0.1) continue;
        for (const l of L) {
          if (l.layer !== best.layer || l.net === p.net) continue;
          if (segDist(s, l) < CLR + w / 2 + l.w / 2 - 0.01) { ok = false; break; }
        }
        if (!ok) break;
        for (const q of pads) {
          if (q.net === p.net || !q.lays.includes(best.layer)) continue;
          if (Math.abs(q.x - p.x) > 600) continue;
          if (segDist(s, { x1: q.x, y1: q.y, x2: q.x, y2: q.y }) < CLR + w / 2 + Math.max(q.hw, q.hh)) { ok = false; break; }
        }
        if (!ok) break;
      }
      if (!ok) continue;
      for (const s of cand) {
        if (Math.hypot(s.x2 - s.x1, s.y2 - s.y1) < 0.1) continue;
        try { await eda.pcb_PrimitiveLine.create(p.net, best.layer, s.x1, s.y1, s.x2, s.y2, w, false); created.push({ net: p.net, ...s }); } catch (e) { }
      }
      done = true; break;
    }
    if (!done) failed.push({ net: p.net, x: Math.round(p.x), y: Math.round(p.y), why: 'no clear L path' });
  }
  await eda.pcb_Document.save();
  await new Promise(r => setTimeout(r, 300));
}

// 3) 复检
L = (await rawLines()).map(toL);
let v2 = 0;
for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
  const a = L[i], b = L[j];
  if (a.layer !== b.layer || a.net === b.net) continue;
  if (segDist(a, b) < CLR + a.w / 2 + b.w / 2 - 0.01) v2++;
}
const still = pads.filter(p => p.net && !p.net.startsWith('NC_') && !padTouched(p, L)).map(p => ({ net: p.net, x: Math.round(p.x), y: Math.round(p.y) }));
return { removedShortSegs: removed, addedSegs: created.length, spacingViolations: v2, unconnectedPads: still.length, stillUnconnected: still.slice(0, 10), failed };