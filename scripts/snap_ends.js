// snap_ends2.js —— 带碰撞检查的收口（避免补线压到其它网络的铜）
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const CLR = 7, VIA_R = 12;
const getLines = async () => (await eda.pcb_PrimitiveLine.getAll() || []).filter(l => l.net && l.net !== '');
const getVias = async () => (await eda.pcb_PrimitiveVia.getAll() || []).filter(v => v.net);
const wOf = l => l.lineWidth || l.width || 6;
const dist = (x1, y1, x2, y2) => Math.hypot(x1 - x2, y1 - y2);

// 点是否贴近某条异网线（正交线段，按矩形判断）
function nearLine(px, py, l, gap) {
  const x1 = Math.min(l.startX, l.endX) - (wOf(l) / 2 + gap), x2 = Math.max(l.startX, l.endX) + (wOf(l) / 2 + gap);
  const y1 = Math.min(l.startY, l.endY) - (wOf(l) / 2 + gap), y2 = Math.max(l.startY, l.endY) + (wOf(l) / 2 + gap);
  return px >= x1 && px <= x2 && py >= y1 && py <= y2;
}
function nearPad(px, py, p, gap) {
  const hw = (p.width || 10) / 2 + gap, hh = (p.height || 10) / 2 + gap;
  return Math.abs(px - p.x) <= hw && Math.abs(py - p.y) <= hh;
}
async function segOK(net, layer, x1, y1, x2, y2, myW) {
  const lines = await getLines(), vias = await getVias();
  const len = Math.hypot(x2 - x1, y2 - y1);
  const n = Math.max(2, Math.ceil(len / 2));
  for (let i = 0; i <= n; i++) {
    const t = i / n, px = x1 + (x2 - x1) * t, py = y1 + (y2 - y1) * t;
    for (const l of lines) {
      if (l.net === net) continue;
      if (nearLine(px, py, l, CLR + myW / 2)) return false;
    }
    for (const v of vias) {
      if (v.net === net) continue;
      if (dist(px, py, v.x, v.y) < VIA_R + CLR + myW / 2) return false;
    }
    for (const p of pads) {
      if (p.net === net) continue;
      if (nearPad(px, py, p, CLR + myW / 2)) return false;
    }
  }
  return true;
}

const acts = { toPad: 0, toLine: 0, created: 0, skipped: 0 };
const SNAP = 14;
for (let pass = 0; pass < 2; pass++) {
  const lines = await getLines();
  for (const l of lines) {
    for (const end of [{ x: l.startX, y: l.startY }, { x: l.endX, y: l.endY, s: 1 }]) {
      let best = null;
      for (const p of pads) {
        if (p.net !== l.net) continue;
        const d = dist(end.x, end.y, p.x, p.y);
        if (d < SNAP && d > 0.2 && (!best || d < best.d)) best = { d, x: p.x, y: p.y, kind: 'pad' };
      }
      for (const o of lines) {
        if (o.net !== l.net || o.primitiveId === l.primitiveId) continue;
        for (const q of [{ x: o.startX, y: o.startY }, { x: o.endX, y: o.endY }]) {
          const d = dist(end.x, end.y, q.x, q.y);
          if (d < SNAP && d > 0.5 && (!best || d < best.d)) best = { d, x: q.x, y: q.y, kind: 'line' };
        }
      }
      if (!best) continue;
      const isStart = end.s !== 1;
      const nx1 = isStart ? best.x : l.startX, ny1 = isStart ? best.y : l.startY;
      const nx2 = isStart ? l.endX : best.x, ny2 = isStart ? l.endY : best.y;
      if (dist(nx1, ny1, nx2, ny2) < 0.6) continue;
      if (!(await segOK(l.net, l.layer, nx1, ny1, nx2, ny2, wOf(l)))) { acts.skipped++; continue; }
      try {
        await eda.pcb_PrimitiveLine.delete(l.primitiveId);
        await eda.pcb_PrimitiveLine.create(l.net, l.layer, nx1, ny1, nx2, ny2, wOf(l), false);
        acts[best.kind === 'pad' ? 'toPad' : 'toLine']++;
        break;
      } catch (e) { }
    }
  }
  // 同网两条线端点之间补短段（正交才补，且过碰撞检查）
  const ls = await getLines();
  const groups = {};
  for (const l of ls) (groups[l.net] = groups[l.net] || []).push(l);
  for (const net of Object.keys(groups)) {
    const arr = groups[net];
    for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) {
      const a = arr[i], b = arr[j];
      for (const p of [{ x: a.startX, y: a.startY }, { x: a.endX, y: a.endY }])
        for (const q of [{ x: b.startX, y: b.startY }, { x: b.endX, y: b.endY }]) {
          const d = dist(p.x, p.y, q.x, q.y);
          if (d < 1 || d > 24) continue;
          const ortho = Math.abs(p.x - q.x) < 0.6 || Math.abs(p.y - q.y) < 0.6;
          if (!ortho) continue;
          if (!(await segOK(net, a.layer, p.x, p.y, q.x, q.y, Math.min(wOf(a), wOf(b))))) { continue; }
          try { await eda.pcb_PrimitiveLine.create(net, a.layer, p.x, p.y, q.x, q.y, Math.min(wOf(a), wOf(b)), false); acts.created++; } catch (e) { }
        }
    }
  }
}
await eda.pcb_Document.save();
return acts;