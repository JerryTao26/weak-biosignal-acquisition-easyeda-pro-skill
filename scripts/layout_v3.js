// layout_v3.js —— 布局 v3：先给 IC 电源脚腾出 decap 槽位，再摆去耦电容（性能优先）
// 思路：槽位被占用就把占用者沿引脚行法向"往外推"，腾出 45mil 槽位；不推 IC / 连接器。
const GAPS = [58, 62, 90, 120];
const OFFSETS = [0, 90, -90, 180, -180];
const SLOT_W = 74, SLOT_H = 46;     // 0603 电容 + courtyard 的槽位尺寸
const STEP = 18, PUSH_MAX = 300;
const BOARD = { x1: 100, x2: 2760, y1: 280, y2: 2030 };
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const own = pid => pads.filter(p => String(p.primitiveId).startsWith(pid));
const rect = (pid, pad = 12) => { const o = own(pid); if (!o.length) return null; const xs = o.map(p => p.x), ys = o.map(p => p.y); return { x1: Math.min(...xs) - pad, x2: Math.max(...xs) + pad, y1: Math.min(...ys) - pad, y2: Math.max(...ys) + pad }; };
const hit = (a, b) => a && b && !(a.x2 <= b.x1 || b.x2 <= a.x1 || a.y2 <= b.y1 || b.y2 <= a.y1);
const sd = v => { const m = v.reduce((s, x) => s + x, 0) / v.length; return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length); };
const POW = n => /^\+3V3$|^\+5V$|^VREF$/.test(n || '');
const movable = c => /^[CRLD]\d/.test(c.designator || '');
const ICs = comps.filter(c => /^U\d/.test(c.designator || ''));
const caps = comps.filter(c => /^C\d/.test(c.designator || ''));

// 位置索引（移动后同步更新）
const POS = {};
for (const c of comps) POS[c.designator] = { x: c.x, y: c.y };
const slotOf = (des, x, y) => ({ x1: x - SLOT_W / 2, x2: x + SLOT_W / 2, y1: y - SLOT_H / 2, y2: y + SLOT_H / 2 });
const freeAt = (x, y, selfDes) => {
  const s = slotOf(selfDes, x, y);
  if (s.x1 < BOARD.x1 || s.x2 > BOARD.x2 || s.y1 < BOARD.y1 || s.y2 > BOARD.y2) return false;
  for (const c of comps) {
    if (c.designator === selfDes) continue;
    const p = POS[c.designator]; if (!p) continue;
    if (!/^[CRLD]/.test(c.designator || '')) { if (hit(s, rect(c.primitiveId))) return false; continue; }
    if (hit(s, rect(c.primitiveId))) return false;
  }
  return true;
};

const report = { moved: [], pushed: [], blocked: [] };
for (const cap of caps) {
  const cp = own(cap.primitiveId); if (!cp.length) continue;
  const nets = new Set(cp.map(p => p.net).filter(Boolean));
  let best = null;
  for (const ic of ICs) for (const p of own(ic.primitiveId)) {
    if (!POW(p.net) || !nets.has(p.net)) continue;
    const d = Math.hypot(p.x - POS[cap.designator].x, p.y - POS[cap.designator].y);
    if (!best || d < best.d) best = { ic, pin: p, d };
  }
  if (!best) { report.blocked.push({ des: cap.designator, why: 'no power pin' }); continue; }
  const ip = own(best.ic.primitiveId);
  const icx = ip.reduce((s, p) => s + p.x, 0) / ip.length, icy = ip.reduce((s, p) => s + p.y, 0) / ip.length;
  const axis = sd(ip.map(p => p.x)) < sd(ip.map(p => p.y)) ? 'x' : 'y';   // 行方向
  const nx = axis === 'x' ? (best.pin.x >= icx ? 1 : -1) : 0;
  const ny = axis === 'y' ? (best.pin.y >= icy ? 1 : -1) : 0;

  let placedAt = null;
  for (const gap of GAPS) {
   for (const off of OFFSETS) {
    const rx = axis === 'x' ? off : 0, ry = axis === 'y' ? off : 0;
    const tx = best.pin.x + nx * gap + rx, ty = best.pin.y + ny * gap + ry;
    // 腾位：把挡在槽位上的被动件沿法向推出去
    let tries = 0, ok = false;
    while (tries++ < 12) {
      const slot = slotOf(cap.designator, tx, ty);
      const blockers = comps.filter(c => c.designator !== cap.designator && movable(c) && POS[c.designator] && hit(slot, rect(c.primitiveId)));
      if (!blockers.length) { ok = freeAt(tx, ty, cap.designator); if (ok) break; }
      // 推第一个挡路的
      const b = blockers[0];
      if (!b) break;
      let pushed = false;
      for (let d = STEP; d <= PUSH_MAX; d += STEP) {
        const px2 = POS[b.designator].x + nx * d, py2 = POS[b.designator].y + ny * d;
        if (freeAt(px2, py2, b.designator)) {
          await eda.pcb_PrimitiveComponent.modify(b.primitiveId, { x: Math.round(px2), y: Math.round(py2) });
          POS[b.designator] = { x: Math.round(px2), y: Math.round(py2) };
          report.pushed.push({ des: b.designator, for: cap.designator, by: d });
          pushed = true; break;
        }
      }
      if (!pushed) break;
    }
    if (ok) { placedAt = { x: tx, y: ty, gap }; break; }
   }
   if (placedAt) break;
  }
  if (!placedAt) { report.blocked.push({ des: cap.designator, why: 'slot unavailable', ic: best.ic.designator }); continue; }
  await eda.pcb_PrimitiveComponent.modify(cap.primitiveId, { x: Math.round(placedAt.x), y: Math.round(placedAt.y) });
  POS[cap.designator] = { x: Math.round(placedAt.x), y: Math.round(placedAt.y) };
  report.moved.push({ des: cap.designator, ic: best.ic.designator, net: best.pin.net, from: Math.round(best.d), to: placedAt.gap });
  await new Promise(r => setTimeout(r, 10));
}
return { movedCount: report.moved.length, pushedCount: report.pushed.length, blockedCount: report.blocked.length, ...report };