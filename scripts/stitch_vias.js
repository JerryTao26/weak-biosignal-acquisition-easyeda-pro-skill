// stitch_vias.js —— 找出"同网同坐标但跨层却没有过孔"的锚点，自动补过孔
// 根因：AI 布线把线画在 L1 和 L2 的同一个 XY 上，不加过孔 → 两层铜根本没连上
//
// 用法：lceda-pro invoke --session <id> --ext-uuid eda --code-file stitch_vias.js
// 建议先 DRY_RUN: true 看会补哪些孔，确认无误再改 false 真写。
const CFG = {
  PCB_UUID: '',        // 留空 = 取第一块 PCB；多工程同时开着时必填
  DRY_RUN: false,      // true = 只报告不落铜
  SNAP: 2,             // 同坐标判定容差（mil）
  VIA_DRILL: 12,       // 钻孔直径 mil
  VIA_DIAM: 24,        // 孔盘直径 mil
  MIN_CLR: 12 + 6      // 补孔所需的最小净空 mil（孔盘半径 + 6mil 间距）
};

const info = await eda.dmt_Pcb.getAllPcbsInfo();
const list = Array.isArray(info) ? info : (info && info.pcbs) || [];
if (!list.length) return { ok: false, reason: '当前没有任何 PCB' };
const target = CFG.PCB_UUID ? list.find(p => String(p.uuid).startsWith(CFG.PCB_UUID)) : list[0];
if (!target) return { ok: false, reason: `找不到 uuid 以 ${CFG.PCB_UUID} 开头的 PCB`,
                     available: list.map(p => ({ uuid: p.uuid, name: p.name })) };

const tab = await eda.dmt_EditorControl.openDocument(target.uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 500));
const pads = (await eda.pcb_PrimitivePad.getAll()) || [];
const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
const vias = (await eda.pcb_PrimitiveVia.getAll()) || [];
const log = [];

const SNAP = CFG.SNAP;
const key = (x, y) => Math.round(x / SNAP) + ':' + Math.round(y / SNAP);
const P = new Map(); // net|key -> {net,x,y,layers:Set}
const put = (net, x, y, L) => {
  if (!net) return;
  const k = net + '|' + key(x, y);
  let o = P.get(k); if (!o) { o = { net, x, y, layers: new Set() }; P.set(k, o); }
  o.layers.add(L); o.x = (o.x + x) / 2; o.y = (o.y + y) / 2;
};
for (const p of pads) if (p.net) put(p.net, p.x, p.y, p.layer === 12 ? 'ALL' : p.layer);
for (const l of lines) { put(l.net, l.startX, l.startY, l.layer); put(l.net, l.endX, l.endY, l.layer); }
for (const v of vias) put(v.net, v.x, v.y, 'ALL');

// 障碍距离
const seg2 = (px, py, x1, y1, x2, y2) => { const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy; let t = L2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); };
const padHalf = p => { const g = p.pad; let w = 24, h = 24; if (Array.isArray(g) && (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE')) { w = g[1]; h = g[2]; } const r = ((p.rotation || 0) % 180 + 180) % 180; return Math.abs(r - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 }; };
function minClr(x, y, net) {
  let m = 1e9;
  for (const p of pads) {
    if (!p.net || p.net === net) continue;
    const { hw, hh } = padHalf(p);
    const dx = Math.max(p.x - hw - x, x - (p.x + hw), 0), dy = Math.max(p.y - hh - y, y - (p.y + hh), 0);
    m = Math.min(m, Math.hypot(dx, dy));
  }
  for (const l of lines) { if (!l.net || l.net === net) continue; m = Math.min(m, seg2(x, y, l.startX, l.startY, l.endX, l.endY) - (l.lineWidth || 6) / 2); }
  for (const v of vias) { if (!v.net || v.net === net) continue; m = Math.min(m, Math.hypot(x - v.x, y - v.y) - (v.diameter || 24) / 2); }
  return m;
}
const nearVia = (net, x, y) => vias.some(v => v.net === net && Math.hypot(v.x - x, v.y - y) < 4);
const inPad = (net, x, y) => pads.some(p => { if (p.net !== net) return false; const { hw, hh } = padHalf(p); return Math.abs(x - p.x) <= hw && Math.abs(y - p.y) <= hh; });

let made = 0, skip = 0;
const planned = [];
for (const o of P.values()) {
  if (o.layers.size < 2 || o.layers.has('ALL')) continue;
  if (nearVia(o.net, o.x, o.y)) continue;
  if (inPad(o.net, o.x, o.y)) { log.push(`${o.net}@${Math.round(o.x)},${Math.round(o.y)}: 在焊盘内，跳过`); skip++; continue; }
  const c = minClr(o.x, o.y, o.net);
  if (c < CFG.MIN_CLR) { log.push(`${o.net}@${Math.round(o.x)},${Math.round(o.y)}: 净空 ${c.toFixed(1)} 不足，跳过`); skip++; continue; }
  planned.push(o);
  if (CFG.DRY_RUN) { log.push(`[dry] 会补过孔 ${o.net}@${Math.round(o.x)},${Math.round(o.y)} 层${[...o.layers].join('/')}`); continue; }
  try {
    await eda.pcb_PrimitiveVia.create(o.net, o.x, o.y, CFG.VIA_DRILL, CFG.VIA_DIAM, 0, '', null, false);
    made++; log.push(`过孔 ${o.net}@${Math.round(o.x)},${Math.round(o.y)} 层${[...o.layers].join('/')}`);
  } catch (e) { log.push('create fail ' + e); }
}
if (made) {
  await eda.pcb_Document.save();
  try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e) { log.push('pour fail'); }
  await eda.pcb_Document.save();
}
const items = [];
const walk = n => { if (!n) return; if (Array.isArray(n)) return n.forEach(walk); if (typeof n !== 'object') return; if (n.errorType) { items.push(n); return; } Object.values(n).forEach(walk); };
walk(await eda.pcb_Drc.check(true, false, true));
const cnt = {}; items.forEach(i => cnt[i.errorType] = (cnt[i.errorType] || 0) + 1);
return { ok: true, pcb: target.uuid, dryRun: CFG.DRY_RUN, made, planned: planned.length, skip, counts: cnt, log };
