// net_to_layer.js —— 把指定网络的走线整体迁到另一层（默认 L2）
// 每个焊盘旁找一个合法过孔位，再用 L/Z 形在目标层连通，交叉问题成批消失
const TARGET = { EEG_IN_F: 2, EEG_REF_F: 2 };
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 500));
let P = await eda.pcb_PrimitivePad.getAll() || [];
let L = await eda.pcb_PrimitiveLine.getAll() || [];
let V = await eda.pcb_PrimitiveVia.getAll() || [];
const R = 12, CLR = 6.5;
const halfOf = p => {
  let w = 31.5, h = 35.4;
  if (Array.isArray(p.pad)) { w = p.pad[1]; h = p.pad[2]; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
};
const pDist = (px, py, x1, y1, x2, y2) => {
  const dx = x2 - x1, dy = y2 - y1, LL = dx * dx + dy * dy;
  let t = LL ? ((px - x1) * dx + (py - y1) * dy) / LL : 0; t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
};
function segInt(a, b) {
  const x1 = a[0], y1 = a[1], x2 = a[2], y2 = a[3], x3 = b.startX, y3 = b.startY, x4 = b.endX, y4 = b.endY;
  const d = (x2 - x1) * (y4 - y3) - (y2 - y1) * (x4 - x3);
  if (Math.abs(d) < 1e-9) return false;
  const t = ((x3 - x1) * (y4 - y3) - (y3 - y1) * (x4 - x3)) / d;
  const u = ((x3 - x1) * (y2 - y1) - (y3 - y1) * (x2 - x1)) / d;
  return t > 0.01 && t < 0.99 && u > 0.01 && u < 0.99;
}
function okVia(x, y, net) {
  for (const l of L) {
    if (l.net === net || !l.net) continue;
    if (pDist(x, y, l.startX, l.startY, l.endX, l.endY) < l.lineWidth / 2 + R + CLR) return false;
  }
  for (const p of P) {
    if (p.net === net) continue;
    const { hw, hh } = halfOf(p);
    const dx = Math.max(0, Math.abs(x - p.x) - hw), dy = Math.max(0, Math.abs(y - p.y) - hh);
    if (Math.hypot(dx, dy) < R + CLR) return false;
  }
  for (const v of V) {
    if (v.net === net) continue;
    if (Math.hypot(x - v.x, y - v.y) < R + (v.diameter || 24) / 2 + CLR) return false;
  }
  return true;
}
function okSegL(x1, y1, x2, y2, net, layer, w) {
  const seg = [x1, y1, x2, y2];
  for (const l of L) {
    if (l.net === net || !l.net || l.layer !== layer) continue;
    if (segInt(seg, l)) return false;
    const d = Math.min(
      pDist(l.startX, l.startY, x1, y1, x2, y2), pDist(l.endX, l.endY, x1, y1, x2, y2),
      pDist(x1, y1, l.startX, l.startY, l.endX, l.endY), pDist(x2, y2, l.startX, l.startY, l.endX, l.endY));
    if (d < l.lineWidth / 2 + w / 2 + CLR - 1) return false;
  }
  for (const v of V) {
    if (v.net === net) continue;
    if (pDist(v.x, v.y, x1, y1, x2, y2) < (v.diameter || 24) / 2 + w / 2 + CLR) return false;
  }
  for (const p of P) {
    if (p.net === net) continue;
    const { hw, hh } = halfOf(p);
    const cx = Math.max(p.x - hw, Math.min(x1, p.x + hw)), cy = Math.max(p.y - hh, Math.min(y1, p.y + hh));
    if (pDist(cx, cy, x1, y1, x2, y2) < w / 2 + CLR) return false;
  }
  return true;
}

const log = [];
const outs = [];
for (const net of Object.keys(TARGET)) {
  const layer = TARGET[net];
  const other = 3 - layer;
  const pads = P.filter(p => p.net === net);
  const w = 8;
  // 找每个焊盘的出线过孔位
  const spots = [];
  let failPad = null;
  for (const p of pads) {
    const { hw, hh } = halfOf(p);
    let found = null;
    for (const d of [14, 18, 22, 26, 32, 40, 50, 62]) {
      for (let k = 0; k < 24; k++) {
        const a = k * Math.PI / 12;
        const x = Math.round(p.x + Math.cos(a) * (Math.max(hw, hh) + d));
        const y = Math.round(p.y + Math.sin(a) * (Math.max(hw, hh) + d));
        if (!okVia(x, y, net)) continue;
        if (!okSegL(p.x, p.y, x, y, net, other, w)) continue;
        found = { x, y, pad: p }; break;
      }
      if (found) break;
    }
    if (!found) { failPad = [Math.round(p.x), Math.round(p.y)]; break; }
    spots.push(found);
  }
  if (failPad) { log.push({ net, fail: 'no escape at pad ' + failPad }); continue; }
  // 删除该网已有走线
  for (const l of L) if (l.net === net) await eda.pcb_PrimitiveLine.delete(l.primitiveId);
  for (const v of V) if (v.net === net) await eda.pcb_PrimitiveVia.delete(v.primitiveId);
  L = await eda.pcb_PrimitiveLine.getAll(); V = await eda.pcb_PrimitiveVia.getAll();
  // 短引线 + 过孔
  for (const s of spots) {
    await eda.pcb_PrimitiveLine.create(net, other, s.pad.x, s.pad.y, s.x, s.y, w, false);
    await eda.pcb_PrimitiveVia.create(net, s.x, s.y, 12, 24, 0, '', null, false);
  }
  L = await eda.pcb_PrimitiveLine.getAll(); V = await eda.pcb_PrimitiveVia.getAll();
  // 在目标层做 MST 连通（L/Z 形）
  let routing = [];
  const connected = [spots[0]];
  const rest = spots.slice(1);
  let stuck = 0;
  while (rest.length) {
    let best = null;
    for (let i = 0; i < rest.length; i++) for (const c of connected) {
      const dd = Math.abs(rest[i].x - c.x) + Math.abs(rest[i].y - c.y);
      if (!best || dd < best.d) best = { d: dd, i, c, t: rest[i] };
    }
    const { i, c, t } = best;
    const tries = [
      [[c.x, c.y, t.x, c.y], [t.x, c.y, t.x, t.y]],
      [[c.x, c.y, c.x, t.y], [c.x, t.y, t.x, t.y]],
      [[c.x, c.y, t.x, c.y], [t.x, c.y, t.x, (c.y + t.y) / 2], [t.x, (c.y + t.y) / 2, t.x, t.y]],
      [[c.x, c.y, c.x, t.y], [c.x, t.y, (c.x + t.x) / 2, t.y], [(c.x + t.x) / 2, t.y, t.x, t.y]]
    ];
    let done = false;
    for (const plan of tries) {
      const okAll = plan.every(sg => Math.hypot(sg[2] - sg[0], sg[3] - sg[1]) < 1 || okSegL(sg[0], sg[1], sg[2], sg[3], net, layer, w));
      if (!okAll) continue;
      for (const sg of plan) {
        if (Math.hypot(sg[2] - sg[0], sg[3] - sg[1]) < 1) continue;
        await eda.pcb_PrimitiveLine.create(net, layer, Math.round(sg[0]), Math.round(sg[1]), Math.round(sg[2]), Math.round(sg[3]), w, false);
      }
      done = true; break;
    }
    if (!done) { stuck++; connected.push(rest[i]); rest.splice(i, 1); continue; }
    connected.push(rest[i]); rest.splice(i, 1);
    L = await eda.pcb_PrimitiveLine.getAll();
  }
  outs.push({ net, layer, spots: spots.map(s => [s.x, s.y]), stuck });
  log.push({ net, movedTo: 'L' + layer, vias: spots.length, stuck });
}
await eda.pcb_Document.save();
L = await eda.pcb_PrimitiveLine.getAll();
let left = 0;
for (let i = 0; i < L.length; i++) for (let j = i + 1; j < L.length; j++) {
  const a = L[i], b = L[j];
  if (a.net === b.net || a.layer !== b.layer || !a.net || !b.net) continue;
  if (segInt([a.startX, a.startY, a.endX, a.endY], b)) left++;
}
return { log, outs, crossingsLeft: left };