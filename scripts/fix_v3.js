// ============================================================================
// fix_v3.js —— 精确间距 A* 补开路（fix_open.js 的「按网过滤 + 全有或全无」变体）
//
// 与 fix_open.js 的区别：
//   1) ONLY：只处理指定网络（分号分隔的 "网名@x,y" 或纯网名前缀），其余开路只报告不动
//   2) 全有或全无：一条开路若有任何一段被跳过，整条放弃，避免留下"半截线"造成假修复
//
// 用法：lceda-pro invoke --session <id> --ext-uuid eda --code-file fix_v3.js
// 首次跑请保持 DRY_RUN: true。
// ============================================================================
const CFG = {
  PCB_UUID: '',        // 留空 = 取第一块 PCB；多工程同时开着时必填
  DRY_RUN: true,       // true = 只报告不落铜（强烈建议先跑一次）
  ONLY: '',            // 例：'I2C_SDA;GND' 或 'I2C_SDA@2359,1967'；留空 = 全部开路
  G: 4, CLR: 7, VH: 12, VD: 24, EDGE: 26,
  LAYERS: [1, 2, 16],
  VIA_COST: 2600, LAYER_PEN: { 1: 0, 2: 60, 16: 80 }, EXPAND: 3000000,
  // 分网线宽（mil）。DEFAULT 用于未列出的网络。
  WIDTH: { DEFAULT: 8, 'GND': 12, '+3V3': 12, 'I2C_SDA': 6, 'I2C_SCL': 6 },
  MAXFIX: 2,
  // 板框活动范围（mil）。留 null = 从全部焊盘/走线包围盒自动推算。
  BOARD: null
};
const log = []; const P = s => log.push(s);

const info = await eda.dmt_Pcb.getAllPcbsInfo();
const list = Array.isArray(info) ? info : (info && info.pcbs) || [];
if (!list.length) return { ok: false, reason: '当前没有任何 PCB' };
const target = CFG.PCB_UUID ? list.find(p => String(p.uuid).startsWith(CFG.PCB_UUID)) : list[0];
if (!target) return { ok: false, reason: `找不到 uuid 以 ${CFG.PCB_UUID} 开头的 PCB`,
                     available: list.map(p => ({ uuid: p.uuid, name: p.name })) };

const tab = await eda.dmt_EditorControl.openDocument(target.uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 600));
const pads = (await eda.pcb_PrimitivePad.getAll()) || [];
const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];

function padBox(p) {
  const g = p.pad; let w = 24, h = 24;
  if (Array.isArray(g) && (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE')) { w = g[1]; h = g[2]; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  const hw = Math.abs(rot - 90) < 1 ? h / 2 : w / 2, hh = Math.abs(rot - 90) < 1 ? w / 2 : h / 2;
  return { kind: 'pad', hw, hh, layer: p.layer, net: p.net || '', x: p.x, y: p.y, id: p.primitiveId };
}
const PB = pads.map(padBox);
let LN = lines.map(l => ({ kind: 'line', net: l.net || '', layer: l.layer, x1: l.startX, y1: l.startY, x2: l.endX, y2: l.endY, w: l.lineWidth || 6, id: l.primitiveId }));
let VI = vias_(await eda.pcb_PrimitiveVia.getAll());
function vias_(arr) { return (arr || []).map(v => ({ kind: 'via', net: v.net || '', x: v.x, y: v.y, id: v.primitiveId })); }
const BR = CFG.BOARD || (() => {
  let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
  const acc = (x, y) => { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; };
  for (const p of PB) acc(p.x, p.y);
  for (const l of LN) { acc(l.x1, l.y1); acc(l.x2, l.y2); }
  if (x0 > x1) { x0 = 0; x1 = 1000; y0 = 0; y1 = 1000; }
  return { x0: Math.floor(x0 - 40), x1: Math.ceil(x1 + 40), y0: Math.floor(y0 - 40), y1: Math.ceil(y1 + 40) };
})();
P('board range = ' + JSON.stringify(BR) + (CFG.BOARD ? ' (CFG.BOARD)' : ' (auto)'));

const layOk = (pl, L) => pl === 12 ? true : pl === L;
const ptSeg = (px, py, x1, y1, x2, y2) => {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0;
  t = t < 0 ? 0 : (t > 1 ? 1 : t);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
};
// 点到焊盘矩形距离（圆角/椭圆按矩形做保守近似）
const ptPad = (px, py, q) => {
  const dx = Math.max(q.x - q.hw - px, px - (q.x + q.hw), 0);
  const dy = Math.max(q.y - q.hh - py, py - (q.y + q.hh), 0);
  return Math.hypot(dx, dy);
};

// 空间桶，加速格子判定
const BK = 40;
const buckets = new Map();
const bkey = (i, j) => i + ':' + j;
function addToBuckets(obj) {
  let x0, y0, x1, y1;
  if (obj.kind === 'pad') { x0 = obj.x - obj.hw - 20; x1 = obj.x + obj.hw + 20; y0 = obj.y - obj.hh - 20; y1 = obj.y + obj.hh + 20; }
  else if (obj.kind === 'line') { x0 = Math.min(obj.x1, obj.x2) - obj.w - 20; x1 = Math.max(obj.x1, obj.x2) + obj.w + 20; y0 = Math.min(obj.y1, obj.y2) - obj.w - 20; y1 = Math.max(obj.y1, obj.y2) + obj.w + 20; }
  else { x0 = obj.x - 20; x1 = obj.x + 20; y0 = obj.y - 20; y1 = obj.y + 20; }
  for (let i = Math.floor(x0 / BK); i <= Math.floor(x1 / BK); i++)
    for (let j = Math.floor(y0 / BK); j <= Math.floor(y1 / BK); j++) {
      const k = bkey(i, j); if (!buckets.has(k)) buckets.set(k, []); buckets.get(k).push(obj);
    }
}
for (const o of PB) addToBuckets(o);
for (const o of LN) addToBuckets(o);
for (const o of VI) addToBuckets(o);
function nearObj(x, y) {
  const i = Math.floor(x / BK), j = Math.floor(y / BK), out = [];
  for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
    const arr = buckets.get(bkey(a, b)); if (arr) for (const o of arr) if (!out.includes(o)) out.push(o);
  }
  return out;
}
// 点是否可走（走线）与可打孔
function cellOK(x, y, L, net, w) {
  if (x < BR.x0 + CFG.EDGE || x > BR.x1 - CFG.EDGE || y < BR.y0 + CFG.EDGE || y > BR.y1 - CFG.EDGE) return false;
  const r = w / 2 + CFG.CLR;
  for (const o of nearObj(x, y)) {
    if (o.net === net) continue;
    if (o.kind === 'pad') { if (!layOk(o.layer, L)) continue; if (ptPad(x, y, o) < r) return false; }
    else if (o.kind === 'line') { if (o.layer !== L) continue; if (ptSeg(x, y, o.x1, o.y1, o.x2, o.y2) < r + o.w / 2) return false; }
    else { if (Math.hypot(x - o.x, y - o.y) < r + CFG.VD / 2) return false; }
  }
  return true;
}
function viaSpotOK(x, y, net) {
  if (x < BR.x0 + CFG.EDGE || x > BR.x1 - CFG.EDGE || y < BR.y0 + CFG.EDGE || y > BR.y1 - CFG.EDGE) return false;
  const r = CFG.VD / 2 + CFG.CLR;
  for (const o of nearObj(x, y)) {
    if (o.net === net) continue;
    if (o.kind === 'pad') { if (ptPad(x, y, o) < r) return false; }
    else if (o.kind === 'line') { if (ptSeg(x, y, o.x1, o.y1, o.x2, o.y2) < r + o.w / 2) return false; }
    else { if (Math.hypot(x - o.x, y - o.y) < r + CFG.VD / 2) return false; }
  }
  // 不许与任何焊盘（含本网）重叠：盘中孔在免费工艺会漏锡
  for (const q of PB) if (ptPad(x, y, q) < CFG.VD / 2 - 1) return false;
  return true;
}
// 线段复核（按 1mil 采样点到障碍的实距）
function segOK(net, L, x1, y1, x2, y2, w) {
  const r = w / 2 + CFG.CLR;
  const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1)));
  for (let s = 0; s <= n; s++) {
    const px = x1 + (x2 - x1) * s / n, py = y1 + (y2 - y1) * s / n;
    if (px < BR.x0 + CFG.EDGE || px > BR.x1 - CFG.EDGE || py < BR.y0 + CFG.EDGE || py > BR.y1 - CFG.EDGE) return false;
    for (const o of nearObj(px, py)) {
      if (o.net === net) continue;
      if (o.kind === 'pad') { if (!layOk(o.layer, L)) continue; if (ptPad(px, py, o) < r) return false; }
      else if (o.kind === 'line') { if (o.layer !== L) continue; if (ptSeg(px, py, o.x1, o.y1, o.x2, o.y2) < r + o.w / 2) return false; }
      else { if (Math.hypot(px - o.x, py - o.y) < r + CFG.VD / 2) return false; }
    }
  }
  return true;
}

// ---------- 栅格 ----------
const C0 = Math.ceil((BR.x0 + CFG.EDGE) / CFG.G), C1 = Math.floor((BR.x1 - CFG.EDGE) / CFG.G);
const R0 = Math.ceil((BR.y0 + CFG.EDGE) / CFG.G), R1 = Math.floor((BR.y1 - CFG.EDGE) / CFG.G);
const NC = C1 - C0 + 1, NR = R1 - R0 + 1, NL = CFG.LAYERS.length, NCELL = NC * NR;
const cX = i => (C0 + i) * CFG.G, cY = j => (R0 + j) * CFG.G;
const toI = x => Math.round(x / CFG.G) - C0, toJ = y => Math.round(y / CFG.G) - R0;

function astar(net, st, goals, LSTART, w) {
  const dist = new Int32Array(NCELL * NL).fill(-1);
  const from = new Int32Array(NCELL * NL).fill(-1);
  const done = new Uint8Array(NCELL * NL);
  const HC = [], HN = [];
  const push = (c, n) => { HC.push(c); HN.push(n); let k = HC.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (HC[p] <= HC[k]) break; [HC[p], HC[k]] = [HC[k], HC[p]];[HN[p], HN[k]] = [HN[k], HN[p]]; k = p; } };
  const pop = () => { const c = HC[0], n = HN[0]; const lc = HC.pop(), ln = HN.pop(); if (HC.length) { HC[0] = lc; HN[0] = ln; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < HC.length && HC[l] < HC[m]) m = l; if (r < HC.length && HC[r] < HC[m]) m = r; if (m === k) break;[HC[m], HC[k]] = [HC[k], HC[m]];[HN[m], HN[k]] = [HN[k], HN[m]]; k = m; } } return { c, n }; };
  const idx = (li, i, j) => li * NCELL + j * NC + i;
  const gk = new Set(goals.map(g => idx(g.li, g.i, g.j)));
  const s = idx(LSTART, st.i, st.j); dist[s] = 0; push(0, s);
  const D = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  let exp = 0;
  while (HC.length) {
    const { c, n } = pop(); if (done[n]) continue; done[n] = 1;
    const li = Math.floor(n / NCELL), cell = n - li * NCELL;
    if (gk.has(n)) {
      const path = []; let k = n;
      while (k !== -1) { const l2 = Math.floor(k / NCELL), cc = k - l2 * NCELL; path.push({ li: l2, i: cc % NC, j: Math.floor(cc / NC) }); k = from[k]; }
      return { path: path.reverse() };
    }
    if (++exp > CFG.EXPAND) return null;
    const i = cell % NC, j = Math.floor(cell / NC), L = CFG.LAYERS[li];
    for (const [di, dj] of D) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= NC || nj >= NR) continue;
      const x = cX(ni), y = cY(nj);
      if (!cellOK(x, y, L, net, w)) continue;
      const nn = idx(li, ni, nj);
      const nc2 = c + 10 + (CFG.LAYER_PEN[L] || 0) / 40;
      if (dist[nn] === -1 || nc2 < dist[nn]) { dist[nn] = nc2; from[nn] = n; push(nc2, nn); }
    }
    for (let l2 = 0; l2 < NL; l2++) {
      if (l2 === li) continue;
      const x = cX(i), y = cY(j);
      if (!viaSpotOK(x, y, net)) continue;
      const nn = idx(l2, i, j);
      const nc2 = c + CFG.VIA_COST;
      if (dist[nn] === -1 || nc2 < dist[nn]) { dist[nn] = nc2; from[nn] = n; push(nc2, nn); }
    }
  }
  return null;
}



// ===========================================================================
// DRC 驱动的"开路抢修"：读 Connection Error → 找一个够远的同网铜 → 精确间距 A* 连过去
// 关键规则
//   * 起点必须是真实存在的同网铜（焊盘/线段/过孔），否则跳过（不许凭空起线）
//   * 目标必须离起点 >= 12mil（否则连的是同一个岛，白忙）
//   * 每段/每孔落铜前都过 segOK / viaSpotOK（6mil 实距，按 1mil 采样）
// ===========================================================================
function copperAt(x, y, L, net) {
  for (const q of PB) { if (q.net !== net || !layOk(q.layer, L)) continue; if (ptPad(x, y, q) < 2) return true; }
  for (const l of LN) { if (l.net !== net || l.layer !== L) continue; if (ptSeg(x, y, l.x1, l.y1, l.x2, l.y2) < 2) return true; }
  for (const v of VI) { if (v.net !== net) continue; if (Math.hypot(x - v.x, y - v.y) < 2) return true; }
  return false;
}
const drcConn = async () => {
  const tree = await eda.pcb_Drc.check(true, false, true);
  const items = [];
  const walk = n => {
    if (!n) return;
    if (Array.isArray(n)) return n.forEach(walk);
    if (typeof n !== 'object') return;
    if (n.errorType) { items.push(n); return; }
    Object.values(n).forEach(walk);
  };
  walk(tree);
  return items;
};

const items = await drcConn();
const before = {};
items.forEach(i => before[i.errorType] = (before[i.errorType] || 0) + 1);
const opensAll = items.filter(i => /Connection/.test(i.errorType) && i.net)
  .map(i => ({ net: i.net, x: i.pos.x * 10, y: i.pos.y * 10 }));
const opens = CFG.ONLY ? opensAll.filter(o => CFG.ONLY.split(';').some(k => (o.net + '@' + Math.round(o.x) + ',' + Math.round(o.y)).includes(k))) : opensAll;
P(`开路 ${opensAll.length} 条，本轮处理 ${opens.length} 条：` + opens.map(o => `${o.net}@${Math.round(o.x)},${Math.round(o.y)}`).join(' | '));

const fixed = [];
let idxFix = 0;
for (const op of opens) {
  if (idxFix >= CFG.MAXFIX) break;
  const net = op.net, w = CFG.WIDTH[net] || CFG.WIDTH.DEFAULT || 8;
  const sx = op.x, sy = op.y;
  // 起点层：必须真的压在本网铜上
  const startLays = CFG.LAYERS.filter(L => copperAt(sx, sy, L, net));
  if (!startLays.length) { P(`${net}@${sx.toFixed(0)},${sy.toFixed(0)}: 起点不在本网铜上，跳过`); continue; }
  // 候选目标：本网铜，且离起点 >= 12mil
  const cands = [];
  for (const o of PB) if (o.net === net) cands.push({ x: o.x, y: o.y, lays: o.layer === 12 ? CFG.LAYERS : [o.layer], kind: 'pad' });
  const far = cands.filter(c => Math.hypot(c.x - sx, c.y - sy) >= 12);
  if (!far.length) { P(`${net}: 只有 12mil 内的铜，跳过`); continue; }
  far.sort((a, b) => Math.hypot(a.x - sx, a.y - sy) - Math.hypot(b.x - sx, b.y - sy));
  const near = far.slice(0, 8);
  const goals = [];
  for (const c of near) for (const L of c.lays) { const li = CFG.LAYERS.indexOf(L); if (li < 0) continue; goals.push({ li, i: toI(c.x), j: toJ(c.y), x: c.x, y: c.y, kind: c.kind }); }
  let res = null, sL = null, goal = null, wUse = w;
  for (const wt of [w, Math.max(6, w - 4), 6]) {
    for (const L of startLays) {
      const r = astar(net, { i: toI(sx), j: toJ(sy) }, goals, CFG.LAYERS.indexOf(L), wt);
      if (r) {
        const last = r.path[r.path.length - 1];
        goal = goals.find(g => g.li === last.li && g.i === last.i && g.j === last.j);
        if (!goal) continue;
        res = r; sL = L; wUse = wt; break;
      }
    }
    if (res) break;
  }
  if (!res) { P(`${net}@${sx.toFixed(0)},${sy.toFixed(0)}: A* 无解`); continue; }
  const segs = [], viasP = [];
  let skipped = 0;
  const path = res.path;
  for (let s = 1; s < path.length; s++) {
    const a = path[s - 1], b = path[s];
    if (a.li === b.li) {
      const x1 = cX(a.i), y1 = cY(a.j), x2 = cX(b.i), y2 = cY(b.j);
      if (x1 === x2 && y1 === y2) continue;
      if (!segOK(net, CFG.LAYERS[a.li], x1, y1, x2, y2, wUse)) { skipped++; continue; }
      segs.push({ net, layer: CFG.LAYERS[a.li], x1, y1, x2, y2, w: wUse });
    } else {
      const x = cX(b.i), y = cY(b.j);
      if (!viaSpotOK(x, y, net)) { skipped++; continue; }
      viasP.push({ net, x, y });
    }
  }
  if (segs.length) {
    const f = segs[0];
    if ((Math.abs(f.x1 - sx) > 0.5 || Math.abs(f.y1 - sy) > 0.5) && segOK(net, f.layer, sx, sy, f.x1, f.y1, wUse))
      segs.unshift({ net, layer: f.layer, x1: sx, y1: sy, x2: f.x1, y2: f.y1, w: wUse });
    const e = segs[segs.length - 1];
    if ((Math.abs(e.x2 - goal.x) > 0.5 || Math.abs(e.y2 - goal.y) > 0.5) && segOK(net, e.layer, e.x2, e.y2, goal.x, goal.y, wUse))
      segs.push({ net, layer: e.layer, x1: e.x2, y1: e.y2, x2: goal.x, y2: goal.y, w: wUse });
  }
  // 全有或全无：有段被跳过就整条放弃，避免"半截线"造成假修复
  if (skipped > 0 || !segs.length) { P(`${net}@${Math.round(sx)},${Math.round(sy)}: 有段被跳过(${skipped})，整条放弃`); continue; }
  let made = 0;
  if (!CFG.DRY_RUN) {
    for (const s of segs) {
      try { await eda.pcb_PrimitiveLine.create(s.net, s.layer, s.x1, s.y1, s.x2, s.y2, s.w, false); } catch (e) { skipped++; break; }
      const o = { kind: 'line', net: s.net, layer: s.layer, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, w: s.w, id: 'n' + made };
      LN.push(o); addToBuckets(o); made++;
    }
    for (const v of viasP) {
      if (VI.some(z => z.net === v.net && Math.hypot(z.x - v.x, z.y - v.y) < 4)) { skipped++; break; }
      if (!viaSpotOK(v.net, v.x, v.y)) { skipped++; break; }
      try { await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, CFG.VH, CFG.VD, 0, '', null, false); } catch (e) { skipped++; break; }
      const o = { kind: 'via', net: v.net, x: v.x, y: v.y, id: 'nv' + made };
      VI.push(o); addToBuckets(o); made++;
    }
    await eda.pcb_Document.save();
    // 关键：新铜落下后必须重建覆铜，否则 GND pour 还停在原位 → 与新线间距 <6 触发 Clearance
    try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); P('覆铜已重建'); } catch (e) { P('覆铜重建失败:' + e); }
    await eda.pcb_Document.save();
  }
  const line = `${net}@${Math.round(sx)},${Math.round(sy)} → ${goal.kind} ${Math.round(goal.x)},${Math.round(goal.y)} L${CFG.LAYERS[goal.li]}：写 ${made}，跳过 ${skipped}，w${wUse}`;
  P(line); fixed.push({ net, from: [sx, sy], to: [goal.x, goal.y], made, skipped, w: wUse });
  idxFix++;
}

const after = {};
(await drcConn()).forEach(i => after[i.errorType] = (after[i.errorType] || 0) + 1);
P(`DRC：前 ${JSON.stringify(before)} → 后 ${JSON.stringify(after)}`);
return { ok: true, pcb: target.uuid, dryRun: CFG.DRY_RUN, write: !CFG.DRY_RUN, before, after, fixed, log };


