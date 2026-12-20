// islands.js —— 按"铜块接触 + 过孔跨层"求每网的连通分量，孤岛之间搭最短合法桥
//
// 用法：lceda-pro invoke --session <id> --ext-uuid eda --code-file islands.js
// 默认 DRY_RUN（只报告不落铜）。确认桥接方案合理后再把 DRY_RUN 改 false。
const CFG = {
  PCB_UUID: '',        // 留空 = 取第一块 PCB；多工程同时开着时必填
  DRY_RUN: true,       // false = 真落铜（会 save）
  TARGET_NETS: []      // 空数组 = 全部网络；填了只处理这些网
};

const info = await eda.dmt_Pcb.getAllPcbsInfo();
const list = Array.isArray(info) ? info : (info && info.pcbs) || [];
if (!list.length) return { ok: false, reason: '当前没有任何 PCB' };
const target = CFG.PCB_UUID ? list.find(p => String(p.uuid).startsWith(CFG.PCB_UUID)) : list[0];
if (!target) return { ok: false, reason: `找不到 uuid 以 ${CFG.PCB_UUID} 开头的 PCB`,
                     available: list.map(p => ({ uuid: p.uuid, name: p.name })) };

const WRITE = CFG.DRY_RUN ? false : true;
const TARGET_NETS = CFG.TARGET_NETS;
const tab = await eda.dmt_EditorControl.openDocument(target.uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 500));
const pads = (await eda.pcb_PrimitivePad.getAll()) || [];
const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
const vias = (await eda.pcb_PrimitiveVia.getAll()) || [];
const log = [];

const padHalf = p => { const g = p.pad; let w = 24, h = 24; if (Array.isArray(g) && (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE')) { w = g[1]; h = g[2]; } const r = ((p.rotation || 0) % 180 + 180) % 180; return Math.abs(r - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 }; };
const segd = (px, py, x1, y1, x2, y2) => { const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy; let t = L2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0; t = Math.max(0, Math.min(1, t)); return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy)); };
const padDist = (q, x, y) => { const dx = Math.max(q.x - q.hw - x, x - (q.x + q.hw), 0), dy = Math.max(q.y - q.hh - y, y - (q.y + q.hh), 0); return Math.hypot(dx, dy); };

// ---- 对象表（同网才参与连通） ----
const objs = [];
for (const p of pads) {
  if (!p.net) continue;
  const { hw, hh } = padHalf(p);
  const lays = p.layer === 12 ? [1, 2, 15, 16] : [p.layer];
  objs.push({ t: 'pad', net: p.net, x: p.x, y: p.y, hw, hh, lays, id: p.primitiveId, num: p.padNumber });
}
for (const l of lines) if (l.net) objs.push({ t: 'line', net: l.net, x1: l.startX, y1: l.startY, x2: l.endX, y2: l.endY, w: l.lineWidth || 6, lays: [l.layer], id: l.primitiveId });
for (const v of vias) if (v.net) objs.push({ t: 'via', net: v.net, x: v.x, y: v.y, d: v.diameter || 24, lays: [1, 2, 15, 16], id: v.primitiveId });

// ---- 判定两个对象是否物理相连 ----
function touch(a, b) {
  if (a.net !== b.net) return false;
  const shared = a.lays.some(L => b.lays.includes(L));
  const isVia = a.t === 'via' || b.t === 'via';
  if (!shared && !isVia) return false;
  if (isVia) {
    const v = a.t === 'via' ? a : b, o = a.t === 'via' ? b : a;
    if (o.t === 'pad') return padDist(o, v.x, v.y) <= v.d / 2 + 1;
    if (o.t === 'line') return segd(v.x, v.y, o.x1, o.y1, o.x2, o.y2) <= v.d / 2 + o.w / 2 + 1;
    return Math.hypot(a.x - b.x, a.y - b.y) <= (a.d + b.d) / 2 + 1;
  }
  if (a.t === 'pad' && b.t === 'pad') {
    const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
    return dx <= a.hw + b.hw + 1 && dy <= a.hh + b.hh + 1;
  }
  if (a.t === 'pad' || b.t === 'pad') {
    const q = a.t === 'pad' ? a : b, l = a.t === 'pad' ? b : a;
    return padDist(q, l.x1, l.y1) <= l.w / 2 + 1.5 || padDist(q, l.x2, l.y2) <= l.w / 2 + 1.5;
  }
  return segd(a.x1, a.y1, b.x1, b.y1, b.x2, b.y2) <= a.w / 2 + 1.5 || segd(a.x2, a.y2, b.x1, b.y1, b.x2, b.y2) <= a.w / 2 + 1.5
    || segd(b.x1, b.y1, a.x1, a.y1, a.x2, a.y2) <= b.w / 2 + 1.5 || segd(b.x2, b.y2, a.x1, a.y1, a.x2, a.y2) <= b.w / 2 + 1.5;
}

// ---- 并查集 ----
const par = objs.map((_, i) => i);
const find = i => { while (par[i] !== i) { par[i] = par[par[i]]; i = par[i]; } return i; };
const uni = (i, j) => { const a = find(i), b = find(j); if (a !== b) par[a] = b; };
const BK = 60, buckets = new Map();
const bk = (x, y) => Math.floor(x / BK) + ':' + Math.floor(y / BK);
objs.forEach((o, i) => {
  let x0, y0, x1, y1;
  if (o.t === 'pad') { x0 = o.x - o.hw - 8; x1 = o.x + o.hw + 8; y0 = o.y - o.hh - 8; y1 = o.y + o.hh + 8; }
  else if (o.t === 'line') { x0 = Math.min(o.x1, o.x2) - o.w - 8; x1 = Math.max(o.x1, o.x2) + o.w + 8; y0 = Math.min(o.y1, o.y2) - o.w - 8; y1 = Math.max(o.y1, o.y2) + o.w + 8; }
  else { x0 = o.x - o.d; x1 = o.x + o.d; y0 = o.y - o.d; y1 = o.y + o.d; }
  for (let a = Math.floor(x0 / BK); a <= Math.floor(x1 / BK); a++) for (let b = Math.floor(y0 / BK); b <= Math.floor(y1 / BK); b++) { const k = bk(a, b); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(i); }
});
const nearOf = i => { const o = objs[i]; const cx = o.t === 'line' ? (o.x1 + o.x2) / 2 : o.x; const cy = o.t === 'line' ? (o.y1 + o.y2) / 2 : o.y; const out = []; const a = Math.floor(cx / BK), b = Math.floor(cy / BK); for (let p = a - 3; p <= a + 3; p++) for (let q = b - 3; q <= b + 3; q++) { const arr = buckets.get(bk(p, q)); if (arr) for (const j of arr) if (j !== i) out.push(j); } return out; };
objs.forEach((o, i) => { for (const j of nearOf(i)) if (touch(o, objs[j])) uni(i, j); });

// ---- 分岛 ----
const groups = new Map();
objs.forEach((o, i) => { const r = find(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
const byNet = new Map();
for (const [r, idxs] of groups) {
  const net = objs[idxs[0]].net;
  if (!byNet.has(net)) byNet.set(net, []);
  byNet.get(net).push({ root: r, idxs, size: idxs.length });
}

const report = [];
const multi = [];
for (const [net, gs] of byNet) {
  if (gs.length > 1) { multi.push(net); report.push(`${net}: ${gs.length} 岛 [` + gs.map(g => g.size).join('/') + `]`); }
}
log.push('多岛网络：' + (report.length ? report.join(' | ') : '无'));

if (!WRITE) return { ok: true, pcb: target.uuid, dryRun: true, write: false, multi, report, log };

// ---- 桥接：把每个多岛网络合成 1 岛 ----
const CFG_CLR = 6, VH = 12, VD = 24, EDGE = 26;
const BR = { x0: 200, x1: 3100, y0: 842, y1: 2340 };
const ancs = g => {
  const pts = [];
  for (const i of g) {
    const o = objs[i];
    if (o.t === 'line') { pts.push({ i, x: o.x1, y: o.y1, L: o.lays[0], kind: 'line' }); pts.push({ i, x: o.x2, y: o.y2, L: o.lays[0], kind: 'line' }); }
    else if (o.t === 'via') pts.push({ i, x: o.x, y: o.y, L: 'ANY', kind: 'via' });
    else pts.push({ i, x: o.x, y: o.y, L: o.lays[0], kind: 'pad' });
  }
  return pts;
};
const clrAt = (x, y, net, extra) => {
  let m = 1e9;
  for (const o of objs) {
    if (o.net === net) continue;
    if (o.t === 'pad') { if (!o.lays.some(L => L >= 15 || L === 2 ? true : true)) continue; m = Math.min(m, padDist(o, x, y)); }
    else if (o.t === 'line') m = Math.min(m, segd(x, y, o.x1, o.y1, o.x2, o.y2) - o.w / 2);
    else m = Math.min(m, Math.hypot(x - o.x, y - o.y) - o.d / 2);
  }
  if (extra) for (const e of extra) { if (e.net === net) continue; m = Math.min(m, segd(x, y, e.x1, e.y1, e.x2, e.y2) - (e.w || 6) / 2); }
  return m;
};
const inPadAny = (net, x, y) => objs.some(o => o.t === 'pad' && o.net === net && Math.abs(x - o.x) <= o.hw && Math.abs(y - o.y) <= o.hh);

let made = { line: 0, via: 0 }; const applied = [];
for (const net of multi) {
  if (TARGET_NETS.length && !TARGET_NETS.includes(net)) continue;
  let gs = byNet.get(net);
  for (let guard = 0; guard < 40 && gs.length > 1; guard++) {
    // 找最近的一对岛
    let best = null;
    for (let a = 0; a < gs.length; a++) for (let b = a + 1; b < gs.length; b++) {
      const A = ancs(gs[a].idxs), B = ancs(gs[b].idxs);
      for (const p of A) for (const q of B) {
        if (p.L === 'ANY' || q.L === 'ANY') continue;
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        if (!best || d < best.d) best = { a, b, p, q, d };
      }
    }
    if (!best) break;
    const { p, q, d } = best;
    if (d > 900) { log.push(`${net}: 最近岛距 ${d.toFixed(0)}mil 过远，放弃`); break; }
    const w = net === 'GND' ? 14 : 8;
    // 端点外撤 2mil，避免落点正好压在焊盘中心（盘中孔）
    const dirx = (q.x - p.x) / (d || 1), diry = (q.y - p.y) / (d || 1);
    let ax = p.x, ay = p.y, bx = q.x, by = q.y;
    if (p.kind === 'pad') { ax = p.x + dirx * (2); ay = p.y + diry * (2); }
    if (q.kind === 'pad') { bx = q.x - dirx * 2; by = q.y - diry * 2; }
    // 同层：直接连线；异层：先连线到 q 附近，再在 q 处打孔
    const segs = [], viasP = [];
    if (p.L === q.L) {
      segs.push({ net, layer: p.L, x1: p.x, y1: p.y, x2: q.x, y2: q.y, w });
    } else {
      segs.push({ net, layer: p.L, x1: p.x, y1: p.y, x2: q.x, y2: q.y, w: w - 2 });
      if (!inPadAny(net, q.x, q.y)) viasP.push({ net, x: q.x, y: q.y });
    }
    // 合法性核查
    let ok = true;
    for (const s of segs) {
      const n = Math.max(1, Math.ceil(Math.hypot(s.x2 - s.x1, s.y2 - s.y1)));
      for (let t = 0; t <= n; t++) {
        const px = s.x1 + (s.x2 - s.x1) * t / n, py = s.y1 + (s.y2 - s.y1) * t / n;
        if (px < BR.x0 + EDGE || px > BR.x1 - EDGE || py < BR.y0 + EDGE || py > BR.y1 - EDGE) { ok = false; break; }
        if (clrAt(px, py, net, segs.filter(z => z !== s)) < s.w / 2 + CFG_CLR) { ok = false; break; }
      }
      if (!ok) break;
    }
    for (const v of viasP) if (clrAt(v.x, v.y, net, segs) < VD / 2 + CFG_CLR) { ok = false; break; }
    if (!ok) {
      log.push(`${net}: ${Math.round(p.x)},${Math.round(p.y)}→${Math.round(q.x)},${Math.round(q.y)} 不合规，跳过该对`);
      // 屏蔽这一对，尝试下一对：把这对岛暂时不合并，直接跳出（保守）
      break;
    }
    for (const s of segs) { await eda.pcb_PrimitiveLine.create(s.net, s.layer, s.x1, s.y1, s.x2, s.y2, s.w, false); made.line++; objs.push({ t: 'line', net, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, w: s.w, lays: [s.layer], id: 'n' }); }
    for (const v of viasP) { await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, VH, VD, 0, '', null, false); made.via++; objs.push({ t: 'via', net, x: v.x, y: v.y, d: VD, lays: [1, 2, 15, 16], id: 'nv' }); }
    applied.push(`${net} ${Math.round(p.x)},${Math.round(p.y)}→${Math.round(q.x)},${Math.round(q.y)} d${d.toFixed(0)}`);
    // 重算（简化：标记该对已合并）
    const merged = { root: gs[best.a].root, idxs: gs[best.a].idxs.concat(gs[best.b].idxs) };
    gs = gs.filter((g, k) => k !== best.a && k !== best.b);
    gs.push(merged);
    byNet.set(net, gs);
  }
}
if (made.line || made.via) {
  await eda.pcb_Document.save();
  try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); log.push('覆铜已重建'); } catch (e) { log.push('pour fail ' + e); }
  await eda.pcb_Document.save();
}
const items = [];
const walk = n => { if (!n) return; if (Array.isArray(n)) return n.forEach(walk); if (typeof n !== 'object') return; if (n.errorType) { items.push(n); return; } Object.values(n).forEach(walk); };
walk(await eda.pcb_Drc.check(true, false, true));
const cnt = {}; items.forEach(i => cnt[i.errorType] = (cnt[i.errorType] || 0) + 1);
return { ok: true, pcb: target.uuid, dryRun: CFG.DRY_RUN, write: true, made, applied, counts: cnt, report, log };
