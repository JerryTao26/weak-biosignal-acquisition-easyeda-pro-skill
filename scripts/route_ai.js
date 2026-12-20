// ============================================================
// route_ai.js —— AI 自己布线 v3（整数 Dijkstra + 桶队列，正交走线，不调用嘉立创自动布线）
// 设计要点
//  1) 按网络分线宽建掩码（电源 20 / 参考与模拟 12 / 数字 8），细线能过的缝不会被粗线挡住
//  2) 状态含"进入方向"，拐弯加罚分 → 减少无意义折返；正交走线，版图整齐
//  3) 各层优选方向（顶层横、底层竖）：非优选方向每格加小罚分，天然形成正交布线风格
//  4) 逃逸区 ESCAPE_R：仅焊盘附近允许"软进入"，避免长距离钻焊盘口袋
//  5) 布线顺序：敏感模拟 → 参考 → 数字 → 电源 → 地
// 用法：先 DRY_RUN=true 看报告；落铜改 DRY_RUN=false、DELETE_EXISTING=true、CONFIRM='DELETE_ALL_TRACKS'
// ============================================================
const CFG = {
  DRY_RUN: false,
  DELETE_EXISTING: true,
  CONFIRM: 'DELETE_ALL_TRACKS',
  GRID: 5,
  CLEARANCE: 6,
  VIA_HOLE: 12, VIA_DIAMETER: 24,
  VIA_COST: 2600, BEND_COST: 35, ANISO: 3, ESCAPE_COST: 2500,
  LAYER_PENALTY: { 1: 0, 2: 60 },
  ESCAPE_R: 20,
  EDGE_MARGIN: 26,
  NO_VIA_IN_PAD: true,
  KEEPOUT: [
    // USB-C 壳体弹片槽（由 DRC 的 Slot Region 报错坐标反算：位置 ≈ (445,1725) 与 (445,1482) mil）
    { x0: 418, y0: 1692, x1: 472, y1: 1758, why: 'USB-C 弹片槽 1' },
    { x0: 418, y0: 1449, x1: 472, y1: 1515, why: 'USB-C 弹片槽 2' }
  ],
  // 只禁过孔、不禁走线的区域：细间距封装（MSOP/QFN 等）本体下方按规范不允许打孔，
  // 否则 24mil 孔必然贴到相邻引脚焊盘（实测 U5 MSOP-10 0.5mm 间距产生 20 条间距违规）。
  VIALESS: [
    { x0: 2240, y0: 1930, x1: 2400, y1: 2170, why: 'U5 MSOP-10 本体下方禁孔' }
  ],
  LAYERS: [1, 2],
  EXPAND_LIMIT: 5000000,
  NET_ONLY: [], // 非空时只布/只删这些网络（单网抢修，例：['+3V3']）
  WIDTH_OVERRIDE: {}, // 局部线宽覆盖：{'某网': 8}（0.5mm 间距从焊盘间穿出时用）
  SKIP_NETS: ['NC_LDO', 'NC_USB_DP1', 'NC_USB_DN1', 'NC_USB_DP2', 'NC_USB_DN2', 'NC_USB_SBU1', 'NC_USB_SBU2'],
  // 顺序即优先级：先布"逃逸最难"的网络（GND 34 脚、+3V3 20 脚、U5 细间距 4 网、USB-C 电源）。
// 难点网络后布会被先布的走线围死，这是 0.5mm 间距封装布不通的主因。
  NET_ORDER: ['+3V3', 'I2C_SDA', 'I2C_SCL', 'ALERT', 'EEG_FILT', 'VREF_BUF', '+5V', 'GND',
    'EEG_IN', 'EEG_REF', 'EEG_BIAS', 'EEG_IN_F', 'EEG_REF_F', 'EEG_AMP1', 'HP_IN',
    'U4_INV', 'EEG_GAIN', 'VREF', 'RG1', 'RG2', 'CC1', 'CC2', 'LED_A'],
  WIDTH: {
    '+5V': 16, '+3V3': 16, 'GND': 14, 'VREF': 10, 'VREF_BUF': 10,
    'EEG_IN': 10, 'EEG_REF': 10, 'EEG_BIAS': 8, 'EEG_IN_F': 8, 'EEG_REF_F': 8,
    'EEG_AMP1': 8, 'HP_IN': 8, 'U4_INV': 6, 'EEG_GAIN': 6, 'EEG_FILT': 6,
    'RG1': 6, 'RG2': 6, 'ALERT': 6, 'I2C_SDA': 6, 'I2C_SCL': 6, 'CC1': 6, 'CC2': 6, 'LED_A': 6
  }
};
const t0 = Date.now();
const log = []; const P = s => log.push(s);
const widthOf = n => (CFG.WIDTH_OVERRIDE || {})[n] || CFG.WIDTH[n] || 8;

const pads = await eda.pcb_PrimitivePad.getAll() || [];
const polys = await eda.pcb_PrimitivePolyline.getAll() || [];
if (!pads.length) return { ok: false, reason: '先打开 PCB 文档' };

function boardRect() {
  const c = [];
  for (const pl of polys) {
    const g = Array.isArray(pl.polygon) ? pl.polygon : (pl.polygon && pl.polygon.polygon);
    if (g && g[0] === 'R') { const [, x, y, w, h] = g; c.push({ x0: x, x1: x + w, y0: y - h, y1: y }); c.push({ x0: x, x1: x + w, y0: y, y1: y + h }); }
  }
  if (!c.length) {
    const xs = pads.map(p => p.x), ys = pads.map(p => p.y);
    return { x0: Math.min(...xs) - 60, x1: Math.max(...xs) + 60, y0: Math.min(...ys) - 60, y1: Math.max(...ys) + 60 };
  }
  let best = c[0], hit = -1;
  for (const b of c) { const n = pads.filter(p => p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1).length; if (n > hit) { hit = n; best = b; } }
  return best;
}
const B = boardRect();
const G = CFG.GRID;
const C0 = Math.ceil((B.x0 + CFG.EDGE_MARGIN) / G), C1 = Math.floor((B.x1 - CFG.EDGE_MARGIN) / G);
const R0 = Math.ceil((B.y0 + CFG.EDGE_MARGIN) / G), R1 = Math.floor((B.y1 - CFG.EDGE_MARGIN) / G);
const NC = C1 - C0 + 1, NR = R1 - R0 + 1, NL = CFG.LAYERS.length, NCELL = NC * NR;
const cellX = i => (C0 + i) * G, cellY = j => (R0 + j) * G;
const toI = x => Math.round(x / G) - C0, toJ = y => Math.round(y / G) - R0;
const idx = (i, j) => j * NC + i;
P(`板框 ${B.x0}~${B.x1} × ${B.y0}~${B.y1}；栅格 ${NC}×${NR}`);

function padHalf(p) {
  const g = p.pad; let w = 0, h = 0;
  if (Array.isArray(g)) {
    if (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE') { w = g[1]; h = g[2]; }
    else if (g[0] === 'POLYGON') { w = g[1] || 0; h = g[2] || 0; }
  }
  if (!w || !h) { w = 24; h = 24; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
}
const layersOfPad = pl => (pl === 12 ? CFG.LAYERS.slice() : [pl]).filter(l => CFG.LAYERS.includes(l));
const padGeo = pads.map(p => { const { hw, hh } = padHalf(p); return { ...p, hw, hh, lays: layersOfPad(p.layer).map(l => CFG.LAYERS.indexOf(l)) }; });

const copper = { lines: [], vias: [] };
const existing = { lines: [], vias: [] }; // 本轮不重布的已落铜箔，仅作掩码障碍
const own = new Map();
function ownSet(net, li) { const k = net + '#' + li; if (!own.has(k)) own.set(k, new Uint8Array(NCELL)); return own.get(k); }

// 掩码复用：每层 track/via 两块，每次重建
const MT = CFG.LAYERS.map(() => new Uint8Array(NCELL));
const MV = CFG.LAYERS.map(() => new Uint8Array(NCELL));
const EXTRA_VIA_OPEN = [];
const viaInPad = [];
function buildMask(net) {
  const w = widthOf(net), clr = CFG.CLEARANCE;
  for (const m of MT) m.fill(1); for (const m of MV) m.fill(1);
  const grow = w / 2 + clr + 1.25, growV = CFG.VIA_DIAMETER / 2 + clr + 7; // +2.5：半格保守余量，抵掉栅格取整误差
  const block = (mask, li, x0, y0, x1, y1) => {
    const i0 = Math.max(0, toI(x0)), i1 = Math.min(NC - 1, toI(x1)), j0 = Math.max(0, toJ(y0)), j1 = Math.min(NR - 1, toJ(y1));
    for (let j = j0; j <= j1; j++) { const base = j * NC; for (let i = i0; i <= i1; i++) mask[li][base + i] = 0; }
  };
  const open = (mask, li, x0, y0, x1, y1) => {
    const i0 = Math.max(0, toI(x0)), i1 = Math.min(NC - 1, toI(x1)), j0 = Math.max(0, toJ(y0)), j1 = Math.min(NR - 1, toJ(y1));
    for (let j = j0; j <= j1; j++) { const base = j * NC; for (let i = i0; i <= i1; i++) mask[li][base + i] = 1; }
  };
  for (const q of padGeo) {
    if (q.net === net) continue;
    for (const li of q.lays) {
      block(MT, li, q.x - q.hw - grow, q.y - q.hh - grow, q.x + q.hw + grow, q.y + q.hh + grow);
      block(MV, li, q.x - q.hw - growV, q.y - q.hh - growV, q.x + q.hw + growV, q.y + q.hh + growV);
    }
  }
  for (const l of copper.lines) {
    if (l.net === net) continue;
    const li = CFG.LAYERS.indexOf(l.layer); if (li < 0) continue;
    const ht = l.w / 2 + grow, hv = l.w / 2 + growV;
    const n = Math.max(1, Math.ceil(Math.hypot(l.x2 - l.x1, l.y2 - l.y1) / (G / 2)));
    for (let s = 0; s <= n; s++) {
      const x = l.x1 + (l.x2 - l.x1) * s / n, y = l.y1 + (l.y2 - l.y1) * s / n;
      block(MT, li, x - ht, y - ht, x + ht, y + ht); block(MV, li, x - hv, y - hv, x + hv, y + hv);
    }
  }
  for (const l of existing.lines) {
    if (l.net === net) continue;
    const li = CFG.LAYERS.indexOf(l.layer); if (li < 0) continue;
    const ht = l.w / 2 + grow, hv = l.w / 2 + growV;
    const n = Math.max(1, Math.ceil(Math.hypot(l.x2 - l.x1, l.y2 - l.y1) / (G / 2)));
    for (let s2 = 0; s2 <= n; s2++) {
      const x = l.x1 + (l.x2 - l.x1) * s2 / n, y = l.y1 + (l.y2 - l.y1) * s2 / n;
      block(MT, li, x - ht, y - ht, x + ht, y + ht); block(MV, li, x - hv, y - hv, x + hv, y + hv);
    }
  }
  for (const v of existing.vias) {
    const hv = CFG.VIA_DIAMETER / 2 + growV;
    for (let li = 0; li < NL; li++) { block(MT, li, v.x - hv, v.y - hv, v.x + hv, v.y + hv); block(MV, li, v.x - hv, v.y - hv, v.x + hv, v.y + hv); }
  }
  for (const v of copper.vias) {
    const hv = CFG.VIA_DIAMETER / 2 + growV;
    for (let li = 0; li < NL; li++) { block(MT, li, v.x - hv, v.y - hv, v.x + hv, v.y + hv); block(MV, li, v.x - hv, v.y - hv, v.x + hv, v.y + hv); }
  }
  // 禁布区（连接器壳体/弹片槽下方）
  for (const ko of (CFG.KEEPOUT || [])) {
    for (let li = 0; li < NL; li++) {
      block(MT, li, ko.x0, ko.y0, ko.x1, ko.y1);
      block(MV, li, ko.x0, ko.y0, ko.x1, ko.y1);
    }
  }
  // 本网络自己的焊盘：走线层必须可通行；过孔层默认封锁（禁止盘中孔）
  for (const q of padGeo) {
    if (q.net !== net) continue;
    for (const li of q.lays) {
      open(MT, li, q.x - q.hw, q.y - q.hh, q.x + q.hw, q.y + q.hh);
      if (!CFG.NO_VIA_IN_PAD) open(MV, li, q.x - q.hw, q.y - q.hh, q.x + q.hw, q.y + q.hh);
    }
  }
  for (const e of EXTRA_VIA_OPEN) for (let li = 0; li < NL; li++) open(MV, li, e.x0, e.y0, e.x1, e.y1);
  return w;
}

// —— 整数代价二叉堆（typed array，避免对象分配）——
const HPC = new Int32Array(1 << 25), HPN = new Int32Array(1 << 25);
let hsz = 0;
const hReset = () => { hsz = 0; };
function hPush(c, n) {
  if (hsz >= HPC.length) return;
  let k = hsz++;
  HPC[k] = c; HPN[k] = n;
  while (k > 0) {
    const p = (k - 1) >> 1;
    if (HPC[p] <= HPC[k]) break;
    const tc = HPC[p], tn = HPN[p]; HPC[p] = HPC[k]; HPN[p] = HPN[k]; HPC[k] = tc; HPN[k] = tn; k = p;
  }
}
function hPop() {
  const rc = HPC[0], rn = HPN[0];
  hsz--;
  if (hsz > 0) {
    HPC[0] = HPC[hsz]; HPN[0] = HPN[hsz];
    let k = 0;
    for (;;) {
      const l = 2 * k + 1, r = l + 1; let m = k;
      if (l < hsz && HPC[l] < HPC[m]) m = l;
      if (r < hsz && HPC[r] < HPC[m]) m = r;
      if (m === k) break;
      const tc = HPC[m], tn = HPN[m]; HPC[m] = HPC[k]; HPN[m] = HPN[k]; HPC[k] = tc; HPN[k] = tn; k = m;
    }
  }
  return { c: rc, n: rn };
}
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const PREF = { 1: 0, 2: 1 };

const dist = new Int32Array(NCELL * NL * 5);
const came = new Int32Array(NCELL * NL * 5);
const seen = new Uint8Array(NCELL * NL * 5);
const node = (li, i, j, d) => ((li * NCELL + idx(i, j)) * 5 + d);
function astar(net, start, goals, soft, startVia) {
  dist.fill(-1); came.fill(-1); seen.fill(0); hReset();
  const s = node(start.li, start.i, start.j, 4);
  dist[s] = startVia ? CFG.VIA_COST : 0; hPush(0, s);
  const goalSet = new Set(goals.map(g => g.li * NCELL + idx(g.i, g.j)));
  const ownForNet = CFG.LAYERS.map((_, li) => ownSet(net, li));
  let expanded = 0;
  const viaOK = new Map();
  let cur;
  while (hsz > 0) {
    const cur = hPop(), n = cur.n; if (seen[n]) continue; seen[n] = 1;
    const d = n % 5; const rest = (n - d) / 5; const c = rest % NCELL; const li = (rest - c) / NCELL;
    if (goalSet.has(li * NCELL + c)) {
      const path = []; let k = n;
      while (k !== -1) { const dd = k % 5; const rr2 = (k - dd) / 5; const cc = rr2 % NCELL; const ll = (rr2 - cc) / NCELL; path.push({ li: ll, c: cc, i: cc % NC, j: (cc - cc % NC) / NC }); k = came[k]; if (path.length > 20000) break; }
      return { path: path.reverse(), cost: cur.c };
    }
    if (++expanded > CFG.EXPAND_LIMIT) return null;
    const i = c % NC, j = (c - i) / NC;
    for (let di = 0; di < 4; di++) {
      const ni = i + DIRS[di][0], nj = j + DIRS[di][1];
      if (ni < 0 || nj < 0 || ni >= NC || nj >= NR) continue;
      const nc = idx(ni, nj);
      const ownC = ownForNet[li][nc] === 1;
      let add = 0;
      if (!MT[li][nc] && !ownC) { if (soft && soft.has(nc)) add = CFG.ESCAPE_COST; else continue; }
      const axis = di < 2 ? 0 : 1;
      let cost = 10 + add + (axis === PREF[CFG.LAYERS[li]] ? 0 : CFG.ANISO);
      if (d < 4 && d !== di) cost += CFG.BEND_COST;
      const nn = node(li, ni, nj, di);
      const ng = dist[n] + cost;
      if (dist[nn] === -1 || ng < dist[nn]) { dist[nn] = ng; came[nn] = n; hPush(ng, nn); }
    }
    for (let l2 = 0; l2 < NL; l2++) {
      if (l2 === li) continue;
      if (!MV[li][c] || !MV[l2][c]) continue;
      let okV = viaOK.get(c); if (okV === undefined) { okV = viaClear(cellX(i), cellY(j), net); viaOK.set(c, okV); }
      if (!okV) continue;
      const nn = node(l2, i, j, 4);
      const ng = dist[n] + CFG.VIA_COST + (CFG.LAYER_PENALTY[CFG.LAYERS[l2]] || 0);
      if (dist[nn] === -1 || ng < dist[nn]) { dist[nn] = ng; came[nn] = n; hPush(ng, nn); }
    }
  }
  return null;
}

function ptSegDist(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1; const L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0;
  if (t < 0) t = 0; else if (t > 1) t = 1;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
// 过孔落点"实距"校验：via 圆盘必须与本网以外所有金属保持 CLR。
// 掩膜只判断格点，圆盘半径会越过格点，这是 Track-Via / Via-Pad 0~5mil 违规的根因。
function viaClear(x, y, net) {
  const r = CFG.VIA_DIA / 2 + CFG.CLEARANCE;
  for (const ko of (CFG.VIALESS || [])) { if (x > ko.x0 && x < ko.x1 && y > ko.y0 && y < ko.y1) return false; }
  for (const q of padGeo) {
    if (!q.net || q.net === net) continue;
    const dx = Math.max(q.x - q.hw - x, 0, x - (q.x + q.hw));
    const dy = Math.max(q.y - q.hh - y, 0, y - (q.y + q.hh));
    if (Math.hypot(dx, dy) < r) return false;
  }
  for (const l of copper.lines) { if (l.net === net) continue; if (ptSegDist(x, y, l.x1, l.y1, l.x2, l.y2) < r + l.w / 2) return false; }
  for (const l of existing.lines) { if (l.net === net) continue; if (ptSegDist(x, y, l.x1, l.y1, l.x2, l.y2) < r + l.w / 2) return false; }
  for (const v of copper.vias) { if (v.net === net) continue; if (Math.hypot(v.x - x, v.y - y) < r + CFG.VIA_DIA / 2) return false; }
  for (const v of existing.vias) { if (v.net === net) continue; if (Math.hypot(v.x - x, v.y - y) < r + CFG.VIA_DIA / 2) return false; }
  return true;
}

function softZone(anchor) {
  const s = new Set(); const rr = Math.ceil(CFG.ESCAPE_R / G);
  for (let dj = -rr; dj <= rr; dj++) for (let di = -rr; di <= rr; di++) {
    if (Math.hypot(di, dj) * G > CFG.ESCAPE_R) continue;
    const i = anchor.i + di, j = anchor.j + dj;
    if (i < 0 || j < 0 || i >= NC || j >= NR) continue;
    s.add(idx(i, j));
  }
  return s;
}

const netPads = new Map();
for (const p of padGeo) { const n = p.net || ''; if (!n) continue; if (!netPads.has(n)) netPads.set(n, []); netPads.get(n).push(p); }
const order = [];
for (const n of CFG.NET_ORDER) if (netPads.has(n) && netPads.get(n).length >= 2 && !CFG.SKIP_NETS.includes(n)) order.push(n);
for (const n of netPads.keys()) if (!order.includes(n) && !CFG.SKIP_NETS.includes(n) && netPads.get(n).length >= 2) order.push(n);
const NET_ONLY = (CFG.NET_ONLY || []).filter(Boolean);
if (NET_ONLY.length) {
  const keep = n => !NET_ONLY.includes(n);
  for (const l of await eda.pcb_PrimitiveLine.getAll() || []) if (l.net && keep(l.net)) existing.lines.push({ net: l.net, layer: l.layer, x1: l.startX, y1: l.startY, x2: l.endX, y2: l.endY, w: l.lineWidth });
  for (const v of await eda.pcb_PrimitiveVia.getAll() || []) if (v.net && keep(v.net)) existing.vias.push({ net: v.net, x: v.x, y: v.y });
}
if (NET_ONLY.length) { order.length = 0; for (const n of NET_ONLY) if (netPads.has(n) && netPads.get(n).length >= 2) order.push(n); }

const report = { routed: [], failed: [], segments: 0, vias: 0, length: 0 };
for (const net of order) {
  const list = netPads.get(net);
  const anchors = list.map(p => ({ i: toI(p.x), j: toJ(p.y), px: p.x, py: p.y, lays: p.lays, hw: p.hw, hh: p.hh })).filter(a => a.lays.length && a.i >= 0 && a.j >= 0 && a.i < NC && a.j < NR);
  if (anchors.length < 2) { report.failed.push({ net, why: '焊盘不在布线区' }); continue; }
  buildMask(net);
  const goals = []; const seed = anchors[0];
  for (const li of seed.lays) goals.push({ li, i: seed.i, j: seed.j });
  for (const g of goals) ownSet(net, g.li)[idx(g.i, g.j)] = 1;
  const todo = anchors.slice(1); const nL = [], nV = []; let fail = 0;
  const snapTo = (cx, cy, tx, ty, hw, hh) => {
    // 不再搬动既有端点（搬动会与相邻段断开），改为从栅格点补一小段“进入焊盘 3mil”
    const ddx = tx - cx, ddy = ty - cy;
    if (Math.hypot(ddx, ddy) < 0.6) return true;
    let ex = tx, ey = ty;
    if (Math.abs(ddx) >= Math.abs(ddy)) {
      const s = ddx >= 0 ? 1 : -1;
      ex = tx - s * Math.max(1, hw - 3);
      ey = Math.abs(cy - ty) <= hh - 1 ? cy : ty;
    } else {
      const s = ddy >= 0 ? 1 : -1;
      ey = ty - s * Math.max(1, hh - 3);
      ex = Math.abs(cx - tx) <= hw - 1 ? cx : tx;
    }
    if (Math.hypot(ex - cx, ey - cy) < 0.6) return true;
    for (let s = nL.length - 1; s >= 0; s--) {
      const l = nL[s];
      const at = (Math.abs(l.x1 - cx) < 0.01 && Math.abs(l.y1 - cy) < 0.01) || (Math.abs(l.x2 - cx) < 0.01 && Math.abs(l.y2 - cy) < 0.01);
      if (!at) continue;
      const dup = nL.some(q => q.layer === l.layer && Math.abs(q.x1 - cx) < 0.01 && Math.abs(q.y1 - cy) < 0.01 && Math.abs(q.x2 - ex) < 0.01 && Math.abs(q.y2 - ey) < 0.01);
      if (!dup) nL.push({ net: l.net, layer: l.layer, x1: cx, y1: cy, x2: ex, y2: ey, w: l.w });
      return true;
    }
    return false;
  };
  while (todo.length) {
    let bi = 0, bd = Infinity;
    for (let k = 0; k < todo.length; k++) for (const t of goals) { const dd = Math.abs(todo[k].i - t.i) + Math.abs(todo[k].j - t.j); if (dd < bd) { bd = dd; bi = k; } }
    const t = todo.splice(bi, 1)[0];
    let res = null, usedVia0 = false;
    const soft = softZone(t);
    // 第一轮：直接从本层出发；第二轮（焊盘被细间距邻居封口时）：原地打过孔换层再走
    for (const li of t.lays) { res = astar(net, { li, i: t.i, j: t.j }, goals, soft, false); if (res) break; }
    if (!res) {
      for (const li of t.lays) {
        const l2 = CFG.LAYERS.findIndex(l => l !== CFG.LAYERS[li]);
        if (l2 < 0) continue;
        if (!viaClear(t.px, t.py, net)) continue; // 盘中孔必须先过实距校验（0.5mm 间距物理放不下 24mil 孔）
        res = astar(net, { li: l2, i: t.i, j: t.j }, goals, soft, true);
        if (res) { usedVia0 = true; break; }
      }
    }
    if (!res) {
      // 兜底：该焊盘被细间距邻居封死 → 只对这一颗焊盘放行盘中孔
      for (const li of t.lays) {
        const l2 = CFG.LAYERS.findIndex(l => l !== CFG.LAYERS[li]);
        if (l2 < 0) continue;
        EXTRA_VIA_OPEN.push({ x0: t.px - 14, y0: t.py - 14, x1: t.px + 14, y1: t.py + 14 });
        buildMask(net);
        EXTRA_VIA_OPEN.pop();
        if (!viaClear(t.px, t.py, net)) continue; // 盘中孔必须先过实距校验（0.5mm 间距物理放不下 24mil 孔）
        res = astar(net, { li: l2, i: t.i, j: t.j }, goals, soft, true);
        if (res) { usedVia0 = true; viaInPad.push({ net, x: t.px, y: t.py }); break; }
      }
    }
    if (!res) { fail++; continue; }
    if (usedVia0) nV.push({ net, x: cellX(t.i), y: cellY(t.j) });
    for (const q of res.path) { goals.push({ li: q.li, i: q.i, j: q.j }); ownSet(net, q.li)[q.c] = 1; }
    const keep = [];
    for (let s = 0; s < res.path.length; s++) {
      const p = res.path[s];
      if (s > 0 && s < res.path.length - 1) { const a = res.path[s - 1], b = res.path[s + 1]; if (a.li === p.li && b.li === p.li && (a.i === p.i && b.i === p.i || a.j === p.j && b.j === p.j)) continue; }
      keep.push(p);
    }
    for (let s = 1; s < keep.length; s++) {
      const a = keep[s - 1], b = keep[s];
      if (a.li === b.li) { if (a.c !== b.c) nL.push({ net, layer: CFG.LAYERS[a.li], x1: cellX(a.i), y1: cellY(a.j), x2: cellX(b.i), y2: cellY(b.j), w: widthOf(net) }); }
      else nV.push({ net, x: cellX(b.i), y: cellY(b.j) });
    }
    // 收口：把与焊盘中心相关的那一段端点直接改到焊盘中心（不新增线段，避免小斜线切到别的网络）
    const p0 = res.path[0];
    if (!usedVia0 && Math.hypot(cellX(p0.i) - t.px, cellY(p0.j) - t.py) > 0.6) snapTo(cellX(p0.i), cellY(p0.j), t.px, t.py, t.hw, t.hh);
  }
  if (Math.hypot(cellX(seed.i) - seed.px, cellY(seed.j) - seed.py) > 0.6) snapTo(cellX(seed.i), cellY(seed.j), seed.px, seed.py, seed.hw, seed.hh);
  const len = nL.reduce((s, l) => s + Math.hypot(l.x2 - l.x1, l.y2 - l.y1), 0);
  copper.lines.push(...nL); copper.vias.push(...nV);
  if (nL.length) {
    report.routed.push({ net, pads: list.length, seg: nL.length, via: nV.length, len: Math.round(len), ok: fail === 0 });
    report.segments += nL.length; report.vias += nV.length; report.length += len;
  }
  if (fail) report.failed.push({ net, pads: list.length, unconnected: fail });
}

report.summary = `布通 ${report.routed.length}/${order.length} 网络：${report.segments} 段、${report.vias} 过孔、总长 ${Math.round(report.length)} mil`;
report.viaInPad = viaInPad;
report.dryRun = CFG.DRY_RUN;
report.elapsedMs = Date.now() - t0;
report.log = log;

if (!CFG.DRY_RUN) {
  if (CFG.DELETE_EXISTING) {
    if (CFG.CONFIRM !== 'DELETE_ALL_TRACKS') return { ok: false, reason: 'CONFIRM 不正确，已中止' };
    // 单轮删除会漏，多轮直到清空
    for (let k = 0; k < 8; k++) {
      const L = await eda.pcb_PrimitiveLine.getAll() || [];
      const V = await eda.pcb_PrimitiveVia.getAll() || [];
      if (!L.length && !V.length) break;
      for (const l of L) { if (NET_ONLY.length && !NET_ONLY.includes(l.net)) continue; try { await eda.pcb_PrimitiveLine.delete(l.primitiveId); } catch (e) { } }
      for (const v of V) { if (NET_ONLY.length && !NET_ONLY.includes(v.net)) continue; try { await eda.pcb_PrimitiveVia.delete(v.primitiveId); } catch (e) { } }
      await eda.pcb_Document.save();
    }
  }
  const key = s => { const a = [s.x1, s.y1].map(v => Math.round(v * 10)), b = [s.x2, s.y2].map(v => Math.round(v * 10)); const f = (a[0] + ',' + a[1]), g = (b[0] + ',' + b[1]); return `${s.net}|${s.layer}|${f < g ? f + '>' + g : g + '>' + f}`; };
  const bkey = l => { const a = [l.startX, l.startY].map(v => Math.round(v * 10)), b = [l.endX, l.endY].map(v => Math.round(v * 10)); const f = (a[0] + ',' + a[1]), g = (b[0] + ',' + b[1]); return `${l.net}|${l.layer}|${f < g ? f + '>' + g : g + '>' + f}`; };
  let ok = 0, bad = 0, skipZero = 0; const errs = [];
  for (const l of copper.lines) {
    if (Math.hypot(l.x2 - l.x1, l.y2 - l.y1) < 0.5) { skipZero++; continue; }
    try { await eda.pcb_PrimitiveLine.create(l.net, l.layer, l.x1, l.y1, l.x2, l.y2, l.w, false); ok++; } catch (e) { bad++; if (errs.length < 8) errs.push(String((e && (e.message || e.msg)) || e) + ' | ' + l.net + ' L' + l.layer + ' ' + l.x1.toFixed(1) + ',' + l.y1.toFixed(1) + '->' + l.x2.toFixed(1) + ',' + l.y2.toFixed(1) + ' w' + l.w); }
  }
  for (const v of copper.vias) { try { await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, CFG.VIA_HOLE, CFG.VIA_DIAMETER, 0, '', null, false); ok++; } catch (e) { bad++; } }
  await eda.pcb_Document.save();
  await new Promise(r => setTimeout(r, 500));
  // 校验：个别 create 会静默失败，按几何补写
  let retried = 0;
  for (let pass = 0; pass < 2; pass++) {
    const have = new Set((await eda.pcb_PrimitiveLine.getAll() || []).map(bkey));
    const miss = copper.lines.filter(l => !have.has(key(l)));
    if (!miss.length) break;
    for (const l of miss) { if (Math.hypot(l.x2 - l.x1, l.y2 - l.y1) < 0.5) continue; try { await eda.pcb_PrimitiveLine.create(l.net, l.layer, l.x1, l.y1, l.x2, l.y2, l.w, false); retried++; } catch (e) { } }
    await eda.pcb_Document.save();
    await new Promise(r => setTimeout(r, 400));
  }
  // 去重：同一网络同一层完全重合的线段只留一根
  let dup = 0;
  const seenKey = new Set();
  for (const l of await eda.pcb_PrimitiveLine.getAll() || []) {
    const k2 = bkey(l);
    if (seenKey.has(k2)) { try { await eda.pcb_PrimitiveLine.delete(l.primitiveId); dup++; } catch (e) { } } else seenKey.add(k2);
  }
  if (dup) await eda.pcb_Document.save();
  const fin = await eda.pcb_PrimitiveLine.getAll() || [];
  const finV = await eda.pcb_PrimitiveVia.getAll() || [];
  report.written = { ok, bad, retried, dup, skipZero, errs, boardLines: fin.length, planLines: copper.lines.length, boardVias: finV.length, planVias: copper.vias.length };
}
return report;








