// place_decaps.js —— 去耦电容贴到所服务 IC 电源脚旁（v2：按引脚行法向摆放，避免挤进相邻脚）
// 关键：电容必须放在"引脚行的法向外侧"，而不是沿引脚行方向——后者会与相邻信号脚焊盘相撞。
const GAP = [45, 55, 65, 75];
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const own = pid => pads.filter(p => String(p.primitiveId).startsWith(pid));
const rectOf = (pid, pad = 20) => { const o = own(pid); if (!o.length) return null; const xs = o.map(p => p.x), ys = o.map(p => p.y); return { x1: Math.min(...xs) - pad, x2: Math.max(...xs) + pad, y1: Math.min(...ys) - pad, y2: Math.max(...ys) + pad }; };
const hit = (a, b) => a && b && !(a.x2 <= b.x1 || b.x2 <= a.x1 || a.y2 <= b.y1 || b.y2 <= a.y1);
const sd = v => { const m = v.reduce((s, x) => s + x, 0) / v.length; return Math.sqrt(v.reduce((s, x) => s + (x - m) ** 2, 0) / v.length); };
const ICs = comps.filter(c => /^U\d/.test(c.designator || ''));
const caps = comps.filter(c => /^C\d/.test(c.designator || ''));
const POW = n => /^\+3V3$|^\+5V$|^VREF$/.test(n || '');
const placed = [], skipped = [];
for (const cap of caps) {
  const cp = own(cap.primitiveId); if (!cp.length) continue;
  const capNets = new Set(cp.map(p => p.net).filter(Boolean));
  let best = null;
  for (const ic of ICs) {
    for (const p of own(ic.primitiveId)) if (POW(p.net) && capNets.has(p.net)) {
      const d = Math.hypot(p.x - cap.x, p.y - cap.y);
      if (!best || d < best.d) best = { ic, pin: p, d };
    }
  }
  if (!best) { skipped.push({ des: cap.designator, why: 'no shared power pin' }); continue; }
  const ip = own(best.ic.primitiveId);
  const icx = ip.reduce((s, p) => s + p.x, 0) / ip.length, icy = ip.reduce((s, p) => s + p.y, 0) / ip.length;
  // 引脚行轴：坐标离散度小的那个轴是"行方向"，法向是另一个轴
  const axis = sd(ip.map(p => p.x)) < sd(ip.map(p => p.y)) ? 'x' : 'y';
  let nx = 0, ny = 0;
  if (axis === 'x') { nx = best.pin.x >= icx ? 1 : -1; } else { ny = best.pin.y >= icy ? 1 : -1; }
  let ok = null;
  for (const off of GAP) {
    const tx = best.pin.x + nx * off, ty = best.pin.y + ny * off;
    const nb = { x1: tx - 36, x2: tx + 36, y1: ty - 24, y2: ty + 24 };
    const clash = comps.filter(c => c.primitiveId !== cap.primitiveId).some(c => hit(nb, rectOf(c.primitiveId)));
    if (!clash) { ok = { tx, ty, off }; break; }
  }
  if (!ok) { skipped.push({ des: cap.designator, why: 'blocked', near: best.ic.designator, axis }); continue; }
  await eda.pcb_PrimitiveComponent.modify(cap.primitiveId, { x: Math.round(ok.tx), y: Math.round(ok.ty) });
  placed.push({ des: cap.designator, ic: best.ic.designator, net: best.pin.net, from: Math.round(best.d), to: ok.off, axis });
  await new Promise(r => setTimeout(r, 15));
}
return { placed, skipped, placedCount: placed.length, skippedCount: skipped.length };