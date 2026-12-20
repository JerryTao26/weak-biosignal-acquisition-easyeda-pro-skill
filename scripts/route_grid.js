// ============================================================
// route_grid.js —— AI 自己布线（栅格迷宫 + A*，不调用嘉立创自动布线）
// 运行方式（嘉立创EDA专业版已打开 PCB 文档时）：
//   "<lceda-pro.exe>" invoke --session <id> --ext-uuid eda --code-file "<绝对路径>/route_grid.js" --timeout 300000
// 脚本被包在 async 函数里执行，顶层 await / return 合法；不要用 node --check 判语法。
// ============================================================

// ---------------- 配置（改这里，不要动下面的算法） ----------------
const CFG = {
  DRY_RUN: true,            // true = 只算不画；看报告满意后改 false
  DELETE_EXISTING: false,   // true = 先删掉本板所有走线+过孔再整板重布
  CONFIRM: '',              // DELETE_EXISTING 为 true 时必须写成 'DELETE_ALL_TRACKS'
  GRID: 5,                  // 栅格步长（mil）
  TRACK_WIDTH: 10,          // 走线宽度（mil）
  CLEARANCE: 6,             // 与其他网络铜箔的间距（mil，必须 ≥ DRC 规则里的安全间距）
  VIA_HOLE: 12,             // 过孔孔径（mil）
  VIA_DIAMETER: 24,         // 过孔外径（mil）
  VIA_COST: 40,             // 换层代价（栅格步），越大越少打过孔
  LAYER_PENALTY: { 1: 0, 2: 0.25 },  // 每层每步额外代价：越大越不愿意走该层（顶层优先）
  SKIP_NETS: ['GND'],       // 跳过的网络（铺铜网络）
  MAX_PADS_PER_NET: 80,     // 焊盘数超过此值跳过该网络
  NET_ORDER: 'desc',        // 'desc' = 大网（电源）先布，'asc' = 小网先布
  LAYERS: [1, 2],           // 1 = 顶层，2 = 底层
  EDGE_MARGIN: 15,          // 距板边的额外留边（mil）
  SOFT_ESCAPE: 0,           // >0 时允许从被挤住的焊盘区"硬钻"出来，数值=每格惩罚（如 40）；0=严格不越界
  DEBUG: false,             // true = 首个失败网络附带诊断信息
  MAX_REPORT_POINTS: 4
};

const t0 = Date.now();
const log = [];
const P = (s) => log.push(s);

// ---------------- 读现状 ----------------
const pads = await eda.pcb_PrimitivePad.getAll() || [];
const existLines = await eda.pcb_PrimitiveLine.getAll() || [];
const existVias = await eda.pcb_PrimitiveVia.getAll() || [];
const polys = await eda.pcb_PrimitivePolyline.getAll() || [];
if (!pads.length) return { ok: false, reason: 'PCB 里没有焊盘：确认已打开 PCB 文档并已导入原理图变更' };

// ---------------- 板框 ----------------
function boardRect() {
  const cands = [];
  for (const pl of polys) {
    const g = Array.isArray(pl.polygon) ? pl.polygon : (pl.polygon && Array.isArray(pl.polygon.polygon) ? pl.polygon.polygon : null);
    if (!g) continue;
    if (g[0] === 'R') {
      const [, x, y, w, h] = g;
      cands.push({ x0: x, x1: x + w, y0: y - h, y1: y, src: 'R(y向下)' });
      cands.push({ x0: x, x1: x + w, y0: y, y1: y + h, src: 'R(y向上)' });
    }
  }
  if (!cands.length) {
    let mnx = 1e9, mxx = -1e9, mny = 1e9, mxy = -1e9;
    pads.forEach(p => { mnx = Math.min(mnx, p.x); mxx = Math.max(mxx, p.x); mny = Math.min(mny, p.y); mxy = Math.max(mxy, p.y); });
    return { x0: mnx - 80, x1: mxx + 80, y0: mny - 80, y1: mxy + 80, src: '焊盘包围盒+80mil' };
  }
  let best = null, bestHit = -1;
  for (const c of cands) {
    const hit = pads.filter(p => p.x >= c.x0 && p.x <= c.x1 && p.y >= c.y0 && p.y <= c.y1).length;
    if (hit > bestHit) { bestHit = hit; best = c; }
  }
  return best;
}
const B = boardRect();
P(`板框 ${B.x0}~${B.x1} × ${B.y0}~${B.y1}（${B.src}）`);

// ---------------- 栅格 ----------------
const G = CFG.GRID;
const C0 = Math.ceil((B.x0 + CFG.EDGE_MARGIN) / G), C1 = Math.floor((B.x1 - CFG.EDGE_MARGIN) / G);
const R0 = Math.ceil((B.y0 + CFG.EDGE_MARGIN) / G), R1 = Math.floor((B.y1 - CFG.EDGE_MARGIN) / G);
const NC = C1 - C0 + 1, NR = R1 - R0 + 1;
const NL = CFG.LAYERS.length;
const cellX = (i) => (C0 + i) * G;
const cellY = (j) => (R0 + j) * G;
const toI = (x) => Math.round(x / G) - C0;
const toJ = (y) => Math.round(y / G) - R0;
const idx = (i, j) => j * NC + i;
P(`栅格 ${NC}×${NR}×${NL} 层（${G} mil 步长，约 ${Math.round(NC * NR / 1000)}k 格/层）`);

// 两张掩码：走线可通行 / 过孔可放置（过孔比走线粗，要求更松）
const freeT = [], freeV = [];
for (let l = 0; l < NL; l++) { freeT.push(new Uint8Array(NC * NR).fill(1)); freeV.push(new Uint8Array(NC * NR).fill(1)); }
const ownPads = new Map(); // "net|layer" → Set(cellIndex)：本网络自己的焊盘，允许进出

function padHalf(p) {
  const g = p.pad;
  let w = 0, h = 0;
  if (Array.isArray(g)) {
    if (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE') { w = g[1]; h = g[2]; }
    else if (g[0] === 'POLYGON') { w = g[1] || 0; h = g[2] || 0; }
  }
  if (!w || !h) { w = 24; h = 24; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
}

function blockRect(mask, li, x0, y0, x1, y1) {
  const i0 = Math.max(0, toI(x0)), i1 = Math.min(NC - 1, toI(x1));
  const j0 = Math.max(0, toJ(y0)), j1 = Math.min(NR - 1, toJ(y1));
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) mask[li][idx(i, j)] = 0;
}

// 焊盘所在层（12 = 多层通孔）
const layersOfPad = (pl) => (pl === 12 ? CFG.LAYERS.slice() : [pl]).filter(l => CFG.LAYERS.includes(l));

const TRACK_PAD = CFG.TRACK_WIDTH / 2 + CFG.CLEARANCE;   // 走线中心到焊盘边的最小距离
const VIA_PAD = CFG.VIA_DIAMETER / 2 + CFG.CLEARANCE;    // 过孔中心到焊盘边的最小距离

// 1) 其他网络焊盘 → 障碍；本网络焊盘 → 记录为可通行
for (const p of pads) {
  const net = p.net || '';
  const { hw, hh } = padHalf(p);
  for (const lay of layersOfPad(p.layer)) {
    const li = CFG.LAYERS.indexOf(lay);
    if (li < 0) continue;
    const key = net + '|' + lay;
    if (!ownPads.has(key)) ownPads.set(key, new Set());
    const i0 = Math.max(0, toI(p.x - hw)), i1 = Math.min(NC - 1, toI(p.x + hw));
    const j0 = Math.max(0, toJ(p.y - hh)), j1 = Math.min(NR - 1, toJ(p.y + hh));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const gx = cellX(i), gy = cellY(j);
      if (gx >= p.x - hw && gx <= p.x + hw && gy >= p.y - hh && gy <= p.y + hh) ownPads.get(key).add(idx(i, j));
    }
  }
}
for (const p of pads) {
  const net = p.net || '';
  const { hw, hh } = padHalf(p);
  for (const lay of layersOfPad(p.layer)) {
    const li = CFG.LAYERS.indexOf(lay);
    if (li < 0) continue;
    for (const q of pads) {
      if ((q.net || '') === net) continue;
      const qh = padHalf(q);
      if (!layersOfPad(q.layer).includes(lay)) continue;
      blockRect(freeT, li, q.x - qh.hw - TRACK_PAD, q.y - qh.hh - TRACK_PAD, q.x + qh.hw + TRACK_PAD, q.y + qh.hh + TRACK_PAD);
      blockRect(freeV, li, q.x - qh.hw - VIA_PAD, q.y - qh.hh - VIA_PAD, q.x + qh.hw + VIA_PAD, q.y + qh.hh + VIA_PAD);
    }
  }
}

// 2) 已有铜箔：DELETE_EXISTING=false 时全部视为障碍（保守，绝不压旧线）
if (!CFG.DELETE_EXISTING) {
  for (const l of existLines) {
    const li = CFG.LAYERS.indexOf(l.layer);
    if (li < 0) continue;
    const ht = (l.lineWidth || 10) / 2 + CFG.CLEARANCE;
    const hv = CFG.VIA_DIAMETER / 2 + CFG.CLEARANCE;
    const steps = Math.max(1, Math.ceil(Math.hypot(l.endX - l.startX, l.endY - l.startY) / (G / 2)));
    for (let s = 0; s <= steps; s++) {
      const x = l.startX + (l.endX - l.startX) * s / steps;
      const y = l.startY + (l.endY - l.startY) * s / steps;
      blockRect(freeT, li, x - ht, y - ht, x + ht, y + ht);
      blockRect(freeV, li, x - hv, y - hv, x + hv, y + hv);
    }
  }
  for (const v of existVias) {
    const hv = (v.diameter || 24) / 2 + CFG.CLEARANCE;
    for (let li = 0; li < NL; li++) {
      blockRect(freeT, li, v.x - hv, v.y - hv, v.x + hv, v.y + hv);
      blockRect(freeV, li, v.x - hv, v.y - hv, v.x + hv, v.y + hv);
    }
  }
}

function canTrack(li, i, j, net) {
  if (i < 0 || j < 0 || i >= NC || j >= NR) return false;
  if (freeT[li][idx(i, j)]) return true;
  const own = ownPads.get(net + '|' + CFG.LAYERS[li]) || placed.get(net + '|' + CFG.LAYERS[li]);
  if (own && own.has(idx(i, j))) return true;
  const mine = placed.get(net + '|' + CFG.LAYERS[li]);
  return !!(mine && mine.has(idx(i, j)));
}
// 软障碍：被"同一器件其他焊盘"挤住的格子仍可走，但代价高——用于从密集焊盘里钻出来
function canTrackSoft(li, i, j, net) {
  if (i < 0 || j < 0 || i >= NC || j >= NR) return false;
  if (freeT[li][idx(i, j)]) return true;
  const key = net + '|' + CFG.LAYERS[li];
  const own = ownPads.get(key) || placed.get(key);
  if (own && own.has(idx(i, j))) return true;
  const mine = placed.get(key);
  if (mine && mine.has(idx(i, j))) return true;
  return CFG.SOFT_ESCAPE; // 允许但带惩罚
}
function canVia(li, i, j, net) {
  if (i < 0 || j < 0 || i >= NC || j >= NR) return false;
  if (freeV[li][idx(i, j)]) return true;
  const mine = placed.get(net + '|' + CFG.LAYERS[li]);
  return !!(mine && mine.has(idx(i, j)));
}

// 已布铜箔记录：net|layer → Set(cell)，本网络自己的铜箔允许穿过
const placed = new Map();
function addPlaced(net, lay, i, j) {
  const key = net + '|' + lay;
  if (!placed.has(key)) placed.set(key, new Set());
  placed.get(key).add(idx(i, j));
}

// 把刚布好的线段/过孔写回掩码，供后续网络避让
function commitCopper(net, lines, vias) {
  const ht = CFG.TRACK_WIDTH / 2 + CFG.CLEARANCE;
  const hv = CFG.VIA_DIAMETER / 2 + CFG.CLEARANCE;
  for (const l of lines) {
    const li = CFG.LAYERS.indexOf(l.layer);
    if (li < 0) continue;
    const steps = Math.max(1, Math.ceil(Math.hypot(l.x2 - l.x1, l.y2 - l.y1) / (G / 2)));
    for (let s = 0; s <= steps; s++) {
      const x = l.x1 + (l.x2 - l.x1) * s / steps;
      const y = l.y1 + (l.y2 - l.y1) * s / steps;
      blockRect(freeT, li, x - ht, y - ht, x + ht, y + ht);
      blockRect(freeV, li, x - hv, y - hv, x + hv, y + hv);
      addPlaced(net, l.layer, toI(x), toJ(y));
    }
  }
  for (const v of vias) {
    for (let li = 0; li < NL; li++) {
      blockRect(freeT, li, v.x - hv, v.y - hv, v.x + hv, v.y + hv);
      blockRect(freeV, li, v.x - hv, v.y - hv, v.x + hv, v.y + hv);
      addPlaced(net, CFG.LAYERS[li], toI(v.x), toJ(v.y));
    }
  }
}

// ---------------- A* ----------------
function heapPush(h, n) { h.push(n); let k = h.length - 1; while (k > 0) { const p = (k - 1) >> 1; if (h[p].f <= h[k].f) break; [h[p], h[k]] = [h[k], h[p]]; k = p; } }
function heapPop(h) {
  const top = h[0], last = h.pop();
  if (h.length) {
    h[0] = last; let k = 0;
    for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < h.length && h[l].f < h[m].f) m = l; if (r < h.length && h[r].f < h[m].f) m = r; if (m === k) break; [h[m], h[k]] = [h[k], h[m]]; k = m; }
  }
  return top;
}
const DIRS = [[1, 0, 1], [-1, 0, 1], [0, 1, 1], [0, -1, 1], [1, 1, 1.414], [1, -1, 1.414], [-1, 1, 1.414], [-1, -1, 1.414]];

// goals: Set<encodedNode>；heurPts: [{i,j,li}] 用于估算剩余距离（取最近的一个）
function astar(net, si, sj, sl, goals, heurPts) {
  const total = NC * NR * NL;
  const gScore = new Float32Array(total).fill(Infinity);
  const came = new Int32Array(total).fill(-1);
  const closed = new Uint8Array(total);
  const node = (li, i, j) => (li * NR + j) * NC + i;
  const heur = (li, i, j) => {
    let m = Infinity;
    for (const p of heurPts) {
      const d = Math.abs(i - p.i) + Math.abs(j - p.j) + Math.abs(li - p.li) * CFG.VIA_COST;
      if (d < m) m = d;
    }
    return m === Infinity ? 0 : m;
  };
  const start = node(sl, si, sj);
  gScore[start] = 0;
  const open = [];
  heapPush(open, { n: start, f: heur(sl, si, sj), g: 0 });
  let expanded = 0;
  const LIMIT = 600000;
  while (open.length) {
    const cur = heapPop(open);
    if (closed[cur.n]) continue;
    closed[cur.n] = 1;
    if (goals.has(cur.n)) {
      const path = [];
      let k = cur.n;
      while (k !== -1) {
        const li = Math.floor(k / (NC * NR)), rest = k - li * NC * NR;
        const j = Math.floor(rest / NC), i = rest - j * NC;
        path.push({ li, i, j }); k = came[k];
      }
      return path.reverse();
    }
    if (++expanded > LIMIT) return null;
    const li = Math.floor(cur.n / (NC * NR)), rest = cur.n - li * NC * NR;
    const j = Math.floor(rest / NC), i = rest - j * NC;
    for (const [di, dj, w] of DIRS) {
      const ni = i + di, nj = j + dj;
      const softOK = canTrackSoft(li, ni, nj, net);
      if (!softOK) continue;
      if (di && dj && (!canTrackSoft(li, i + di, j, net) || !canTrackSoft(li, i, j + dj, net))) continue; // 不穿角
      const nn = node(li, ni, nj);
      if (closed[nn]) continue;
      const softPen = freeT[li][idx(ni, nj)] ? 0 : CFG.SOFT_ESCAPE;
      const ng = cur.g + w + softPen + (CFG.LAYER_PENALTY[CFG.LAYERS[li]] || 0);
      if (ng < gScore[nn]) { gScore[nn] = ng; came[nn] = cur.n; heapPush(open, { n: nn, f: ng + heur(li, ni, nj), g: ng }); }
    }
    for (let l2 = 0; l2 < NL; l2++) {
      if (l2 === li) continue;
      if (!canVia(li, i, j, net) || !canVia(l2, i, j, net)) continue;
      const nn = node(l2, i, j);
      if (closed[nn]) continue;
      const ng = cur.g + CFG.VIA_COST;
      if (ng < gScore[nn]) { gScore[nn] = ng; came[nn] = cur.n; heapPush(open, { n: nn, f: ng + heur(l2, i, j), g: ng }); }
    }
  }
  return null;
}

// ---------------- 逐网络多端连线 ----------------
const netPads = new Map();
for (const p of pads) {
  const n = p.net || '';
  if (!n) continue;
  if (!netPads.has(n)) netPads.set(n, []);
  netPads.get(n).push(p);
}
const order = [...netPads.entries()]
  .filter(([n, arr]) => n && !CFG.SKIP_NETS.includes(n) && arr.length >= 2 && arr.length <= CFG.MAX_PADS_PER_NET)
  .sort((a, b) => CFG.NET_ORDER === 'desc' ? b[1].length - a[1].length : a[1].length - b[1].length);
P(`待布 ${order.length} 个网络（顺序：${CFG.NET_ORDER}）；跳过 ${[...netPads.keys()].filter(n => CFG.SKIP_NETS.includes(n) || netPads.get(n).length > CFG.MAX_PADS_PER_NET).join(',') || '无'}`);

const report = { routed: [], failed: [], totalSegments: 0, totalVias: 0, totalLength: 0 };
const newLines = [], newVias = [];

const anchorOf = (p) => ({ i: toI(p.x), j: toJ(p.y), layers: layersOfPad(p.layer).map(l => CFG.LAYERS.indexOf(l)).filter(x => x >= 0) });
const enc = (li, i, j) => (li * NR + j) * NC + i;

for (const [net, list] of order) {
  const anchors = list.map(anchorOf).filter(a => a.layers.length && a.i >= 0 && a.j >= 0 && a.i < NC && a.j < NR);
  if (anchors.length < 2) { report.failed.push({ net, pads: list.length, detail: '焊盘不在布线区内/不在布线层' }); continue; }

  // 生长式：先放第一个焊盘作为"树"，之后每个焊盘连到树上最近的格子（多目标 A*）
  const tree = new Set();
  const heurPts = [];
  const nLines = [], nVias = [];
  const seed = anchors[0];
  for (const sl of seed.layers) { tree.add(enc(sl, seed.i, seed.j)); heurPts.push({ li: sl, i: seed.i, j: seed.j }); }
  const todo = anchors.slice(1);
  let pairs = 0, failSeg = 0;

  while (todo.length) {
    // 取离树最近的焊盘先连（减少长距离穿越）
    let best = null;
    for (let k = 0; k < todo.length; k++) {
      const t = todo[k];
      let d = Infinity;
      for (const p of heurPts) d = Math.min(d, Math.abs(t.i - p.i) + Math.abs(t.j - p.j));
      if (!best || d < best.d) best = { k, d };
    }
    const t = todo[best.k];
    let path = null;
    for (const sl of t.layers) { path = astar(net, t.i, t.j, sl, tree, heurPts); if (path) break; }
    todo.splice(best.k, 1);
    if (!path) {
      failSeg++;
      if (CFG.DEBUG && !report.diag) {
        report.diag = {
          net, start: { i: t.i, j: t.j, layers: t.layers },
          treeSize: tree.size, heurPts: heurPts.length,
          neighbors: t.layers.map(sl => ({
            layer: CFG.LAYERS[sl],
            freeAround: DIRS.map(([di, dj]) => canTrack(sl, t.i + di, t.j + dj, net) ? 1 : 0).join(''),
            startSelf: canTrack(sl, t.i, t.j, net)
          }))
        };
      }
      continue;
    }
    pairs++;
    // 路径整段并入树
    for (const q of path) tree.add(enc(q.li, q.i, q.j));
    heurPts.push({ li: path[path.length - 1].li, i: path[path.length - 1].i, j: path[path.length - 1].j });
    // 去共线点 → 折线
    const kept = [];
    for (let s = 0; s < path.length; s++) {
      const p = path[s];
      if (s > 0 && s < path.length - 1) {
        const a = path[s - 1], b = path[s + 1];
        if (a.li === p.li && b.li === p.li && (p.i - a.i) * (b.j - a.j) - (p.j - a.j) * (b.i - a.i) === 0) continue;
      }
      kept.push(p);
    }
    for (let s = 1; s < kept.length; s++) {
      const a = kept[s - 1], b = kept[s];
      if (a.li === b.li) {
        if (a.i !== b.i || a.j !== b.j) nLines.push({ net, layer: CFG.LAYERS[a.li], x1: cellX(a.i), y1: cellY(a.j), x2: cellX(b.i), y2: cellY(b.j) });
      } else {
        nVias.push({ net, x: cellX(b.i), y: cellY(b.j) });
      }
    }
  }

  const len = nLines.reduce((s, l) => s + Math.hypot(l.x2 - l.x1, l.y2 - l.y1), 0);
  commitCopper(net, nLines, nVias); // 关键：本网络布完立即占位，后续网络必须绕开
  if (nLines.length) {
    report.routed.push({ net, pads: list.length, pairs, segments: nLines.length, vias: nVias.length, lengthMil: Math.round(len), allConnected: failSeg === 0 });
    report.totalSegments += nLines.length; report.totalVias += nVias.length; report.totalLength += len;
    newLines.push(...nLines); newVias.push(...nVias);
  }
  if (failSeg) report.failed.push({ net, pads: list.length, detail: `${failSeg} 个焊盘未连通` });
}

report.preview = {};
report.routed.slice(0, 6).forEach(r => {
  report.preview[r.net] = newLines.filter(l => l.net === r.net).slice(0, CFG.MAX_REPORT_POINTS)
    .map(l => `${Math.round(l.x1)},${Math.round(l.y1)}→${Math.round(l.x2)},${Math.round(l.y2)}@L${l.layer}`);
});
report.dryRun = CFG.DRY_RUN;
report.elapsedMs = Date.now() - t0;
report.summary = `规划 ${report.routed.length} 个网络：${report.totalSegments} 段、${report.totalVias} 过孔、总长 ${Math.round(report.totalLength)} mil；未连通 ${report.failed.length} 个`;
report.log = log;

// ---------------- 写回 ----------------
if (!CFG.DRY_RUN) {
  if (CFG.DELETE_EXISTING) {
    if (CFG.CONFIRM !== 'DELETE_ALL_TRACKS') return { ok: false, reason: "DELETE_EXISTING 已开但 CONFIRM 不等于 'DELETE_ALL_TRACKS'，已中止（未改动任何东西）" };
    for (const l of existLines) { try { await eda.pcb_PrimitiveLine.delete(l.primitiveId); } catch (e) {} }
    for (const v of existVias) { try { await eda.pcb_PrimitiveVia.delete(v.primitiveId); } catch (e) {} }
    P(`已清除旧走线 ${existLines.length} 条、旧过孔 ${existVias.length} 个`);
  }
  let okCount = 0, badCount = 0;
  for (const l of newLines) {
    try { await eda.pcb_PrimitiveLine.create(l.net, l.layer, l.x1, l.y1, l.x2, l.y2, CFG.TRACK_WIDTH, false); okCount++; }
    catch (e) { badCount++; }
  }
  for (const v of newVias) {
    try {
      // 参数顺序：(net, x, y, holeDiameter, diameter, viaType, designRuleBlindViaName, solderMaskExpansion, lock)
      // viaType 必须为 0 = 通孔，否则会生成不可靠的盲孔（导致网络断成几段）
      await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, CFG.VIA_HOLE, CFG.VIA_DIAMETER, 0, '', null, false);
      okCount++;
    } catch (e) { badCount++; }
  }
  await eda.pcb_Document.save();
  await new Promise(r => setTimeout(r, 600));
  const after = { lines: (await eda.pcb_PrimitiveLine.getAll() || []).length, vias: (await eda.pcb_PrimitiveVia.getAll() || []).length };
  const drc = await eda.pcb_Drc.check(true, false, true);
  report.written = { okCount, badCount, after, drcGroups: Array.isArray(drc) ? drc.map(g => `${g.name}:${g.count}`) : String(drc) };
}
return report;