async function main(){
// route_local.js —— 局部补线器：只对"还没连通的网络"，在焊盘群附近的有限窗口里跑 A*
// 为什么不用整板布线器：整板栅格 17 万格 × 2 层，A* 反复重跑会到分钟级；而实际只剩几根线要补，
// 把搜索范围限制在"两个待连部件的外接框 + 200mil"即可，几秒内出结果，且不会动已有的好走线。
const CFG = {
  PHASE: 'signals',
  LIMIT: 3,
  CLR: 6, G: 5, W_DEF: 6, VIA_DIA: 24, VIA_COST: 30, TURN: 4, PAD_BAN: 5,
  MAX_CELLS: 420000,
  PAD_WIN: 900,
  WIDTH: { '+5V': 12, '+3V3': 8, 'GND': 8 }
};

const pads = await eda.pcb_PrimitivePad.getAll() || [];
const lines = await eda.pcb_PrimitiveLine.getAll() || [];
const vias = await eda.pcb_PrimitiveVia.getAll() || [];
const polys = await eda.pcb_PrimitivePolyline.getAll() || [];
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];

let BX0 = 200, BX1 = 3100, BY0 = 842, BY1 = 2340;
{
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const p of polys) { if (p.layer !== 11) continue; for (const pt of (p.polyline || p.points || [])) { if (Array.isArray(pt) && pt.length >= 2) { x0 = Math.min(x0, pt[0]); x1 = Math.max(x1, pt[0]); y0 = Math.min(y0, pt[1]); y1 = Math.max(y1, pt[1]); } } }
  if (isFinite(x0)) { BX0 = x0; BX1 = x1; BY0 = y0; BY1 = y1; }
}
function padHW(p) {
  const g = p.pad; let w = 24, h = 24;
  if (Array.isArray(g)) {
    if (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE') { w = g[1]; h = g[2]; }
    else if (g[0] === 'POLYGON' && Array.isArray(g[1])) {
      let mnx = Infinity, mxx = -Infinity, mny = Infinity, mxy = -Infinity;
      for (let i = 1; i < g.length; i++) { const v = g[i]; if (Array.isArray(v)) { mnx = Math.min(mnx, v[0]); mxx = Math.max(mxx, v[0]); mny = Math.min(mny, v[1]); mxy = Math.max(mxy, v[1]); } }
      if (isFinite(mnx)) return { hw: (mxx - mnx) / 2, hh: (mxy - mny) / 2 };
    }
  }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
}
const PG = pads.map(p => { const o = padHW(p); return { ...p, hw: o.hw, hh: o.hh, tht: !!(p.hole && p.hole.length), lays: (p.layer === 12 || (p.hole && p.hole.length)) ? [1, 2] : [p.layer].filter(l => l === 1 || l === 2) }; });
const VG = vias.map(v => ({ ...v, dia: v.dia || v.diameter || 24, hole: v.hole || v.holeDiameter || 12 }));

// ---------- 连通分量（按网） ----------
const par = new Map();
const find = a => { while (par.get(a) !== a) { par.set(a, par.get(par.get(a))); a = par.get(a); } return a; };
const uni = (a, b) => { a = find(a); b = find(b); if (a !== b) par.set(a, b); };
const K = (x, y) => Math.round(x / 2.5) + ',' + Math.round(y / 2.5);
const nodes = new Set();
const addNode = k => { if (!par.has(k)) par.set(k, k); nodes.add(k); };
for (const p of PG) {
  if (!p.net) continue;
  const k0 = p.net + '#P' + p.primitiveId; addNode(k0);
  for (const li of p.lays) {
    for (let x = p.x - p.hw; x <= p.x + p.hw + 0.01; x += 2.5) for (let y = p.y - p.hh; y <= p.y + p.hh + 0.01; y += 2.5) {
      const k = p.net + '|' + li + '|' + K(x, y); addNode(k); uni(k, k0);
    }
  }
}
for (const l of lines) {
  if (!l.net) continue;
  const k0 = l.net + '|' + l.layer + '|' + K(l.startX, l.startY); addNode(k0);
  const n = Math.max(1, Math.ceil(Math.hypot(l.endX - l.startX, l.endY - l.startY) / 2.5));
  for (let s = 0; s <= n; s++) {
    const x = l.startX + (l.endX - l.startX) * s / n, y = l.startY + (l.endY - l.startY) * s / n;
    const k = l.net + '|' + l.layer + '|' + K(x, y); addNode(k); uni(k, k0);
  }
}
for (const v of VG) {
  if (!v.net) continue;
  const k0 = v.net + '|1|' + K(v.x, v.y); addNode(k0);
  for (const li of [1, 2]) { const k = v.net + '|' + li + '|' + K(v.x, v.y); addNode(k); uni(k, k0); }
}
// 焊盘与其覆盖区内已有点合并（线穿焊盘 / 孔在焊盘下）
for (const p of PG) {
  if (!p.net) continue;
  const k0 = p.net + '#P' + p.primitiveId;
  for (const li of p.lays) {
    for (let x = p.x - p.hw; x <= p.x + p.hw + 0.01; x += 2.5) for (let y = p.y - p.hh; y <= p.y + p.hh + 0.01; y += 2.5) {
      const k = p.net + '|' + li + '|' + K(x, y); if (nodes.has(k)) uni(k, k0);
    }
  }
}
const groups = new Map(); // net -> [{root, pads:[]}]
for (const p of PG) {
  if (!p.net) continue;
  const r = find(p.net + '#P' + p.primitiveId);
  if (!groups.has(p.net)) groups.set(p.net, new Map());
  const m = groups.get(p.net);
  if (!m.has(r)) m.set(r, []);
  m.get(r).push(p);
}

// ---------- 局部 A* ----------
async function routeNet(net) {
  const w = CFG.WIDTH[net] || CFG.W_DEF;
  const gm = groups.get(net) || new Map();
  if (gm.size < 2) return { net, ok: true, skip: '单连通块' };
  const compsArr = [...gm.entries()].sort((a, b) => b[1].length - a[1].length);
  const added = [];
  let merged = compsArr.length;
  const main = compsArr[0][1];
  for (let ci = 1; ci < compsArr.length; ci++) {
    const goalPads = compsArr[ci][1];
    // 选最近的一对
    let best = null;
    for (const a of main) for (const b of goalPads) {
      const d = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      if (!best || d < best.d) best = { a, b, d };
    }
    if (!best) continue;
    const pad = best.a, goal = best.b;
    const W=(globalThis.__WIN||CFG.PAD_WIN); const x0 = Math.max(BX0+30, Math.min(pad.x, goal.x) - W), x1 = Math.min(BX1-30, Math.max(pad.x, goal.x) + W);
    const y0 = Math.max(BY0+30, Math.min(pad.y, goal.y) - W), y1 = Math.min(BY1-30, Math.max(pad.y, goal.y) + W);
    const NC = Math.ceil((x1 - x0) / CFG.G) + 1, NR = Math.ceil((y1 - y0) / CFG.G) + 1;
    if (NC * NR * 2 > CFG.MAX_CELLS) return { net, ok: false, why: '窗口过大' };
    const toI = x => Math.round((x - x0) / CFG.G), toJ = y => Math.round((y - y0) / CFG.G);
    const cx = i => x0 + i * CFG.G, cy = j => y0 + j * CFG.G;
    // 掩膜：1 可走
    const MT = [new Uint8Array(NC * NR), new Uint8Array(NC * NR)];
    const MV = [new Uint8Array(NC * NR), new Uint8Array(NC * NR)];
    MT[0].fill(1); MT[1].fill(1); MV[0].fill(1); MV[1].fill(1);
    if(!globalThis.__blk) globalThis.__blk = (arr, li, px, py, hw, hh, clr, NCa, NRa, x0a, y0a, Ga) => {};
    // 到"矩形边缘"的最近距离；小于 clr 即禁止 —— 圆角判据，侧向不放行但斜出/正出可以
    const blockRect = (arr, li, px, py, hw, hh, clr) => {
      const R = hw + clr, Rh = hh + clr;
      const i0 = Math.max(0, Math.floor((px - R - x0) / CFG.G)), i1 = Math.min(NC - 1, Math.ceil((px + R - x0) / CFG.G));
      const j0 = Math.max(0, Math.floor((py - Rh - y0) / CFG.G)), j1 = Math.min(NR - 1, Math.ceil((py + Rh - y0) / CFG.G));
      for (let j = j0; j <= j1; j++) {
        const yy = y0 + j * CFG.G, dy = Math.max(0, Math.abs(yy - py) - hh);
        const base = j * NC;
        for (let i = i0; i <= i1; i++) {
          const xx = x0 + i * CFG.G, dx = Math.max(0, Math.abs(xx - px) - hw);
          if (dx * dx + dy * dy < clr * clr) arr[li][base + i] = 0;
        }
      }
    };
    const blockSeg = (arr, li, ax, ay, bx, by, halfW, clr) => {
      const R = halfW + clr;
      const i0 = Math.max(0, Math.floor((Math.min(ax, bx) - R - x0) / CFG.G)), i1 = Math.min(NC - 1, Math.ceil((Math.max(ax, bx) + R - x0) / CFG.G));
      const j0 = Math.max(0, Math.floor((Math.min(ay, by) - R - y0) / CFG.G)), j1 = Math.min(NR - 1, Math.ceil((Math.max(ay, by) + R - y0) / CFG.G));
      const vx = bx - ax, vy = by - ay, L2 = vx * vx + vy * vy || 1;
      for (let j = j0; j <= j1; j++) {
        const yy = y0 + j * CFG.G, base = j * NC;
        for (let i = i0; i <= i1; i++) {
          let t = 0;
          if (L2 > 0.001) { const xx = x0 + i * CFG.G; t = ((xx - ax) * vx + (yy - ay) * vy) / L2; t = t < 0 ? 0 : t > 1 ? 1 : t; }
          const ddx = x0 + i * CFG.G - (ax + vx * t), ddy = yy - (ay + vy * t);
          const d = Math.hypot(ddx, ddy) - halfW;
          if (d < clr) arr[li][base + i] = 0;
        }
      }
    };
    const rect = (arr, li, ax, ay, bx, by, v) => {
      const i0 = Math.max(0, toI(ax)), i1 = Math.min(NC - 1, toI(bx)), j0 = Math.max(0, toJ(ay)), j1 = Math.min(NR - 1, toJ(by));
      for (let j = j0; j <= j1; j++) { const base = j * NC; for (let i = i0; i <= i1; i++) arr[li][base + i] = v; }
    };
    const grow = w / 2 + CFG.CLR + CFG.G / 2, growV = CFG.VIA_DIA / 2 + CFG.CLR + CFG.G / 2;
    for (const q of PG) {
      if (!q.net || q.net === net) continue;
      for (const li of q.lays) { blockRect(MT, li - 1, q.x, q.y, q.hw, q.hh, grow); blockRect(MV, li - 1, q.x, q.y, q.hw, q.hh, growV); }
    }
    for (const l of lines) {
      if (!l.net || l.net === net) continue;
      const li = l.layer - 1; if (li < 0 || li > 1) continue;
      const h = (l.lineWidth || 6) / 2;
      blockSeg(MT, li, l.startX, l.startY, l.endX, l.endY, h, grow);
      blockSeg(MV, li, l.startX, l.startY, l.endX, l.endY, h, growV);
    }
    for (const v of VG) {
      if (!v.net || v.net === net) continue;
      for (const li of [0, 1]) { blockRect(MT, li, v.x, v.y, 0, 0, v.dia / 2 + grow); blockRect(MV, li, v.x, v.y, 0, 0, v.dia / 2 + growV); }
    }
    // 自己的焊盘必须可走（清掉被邻居膨胀覆盖的部分）
    for (const q of PG) {
      if (q.net !== net) continue;
      for (const li of q.lays) rect(MT, li - 1, q.x - q.hw, q.y - q.hh, q.x + q.hw, q.y + q.hh, 1);
    }
    // A*（四向 + 方向状态 + 拐弯罚分 + 换层）
    const NN = NC * NR;
    const dist = new Float32Array(NN * 8).fill(Infinity);
    const prev = new Int32Array(NN * 8).fill(-1);
    const done = new Uint8Array(NN * 8);
    const si = toI(pad.x), sj = toJ(pad.y), gi = toI(goal.x), gj = toJ(goal.y);
    const startLays = pad.lays.map(l => l - 1);
    const goalKeys = new Set();
    for (const li of (goal.lays.map(l => l - 1))) for (let di = -3; di <= 3; di++) for (let dj = -3; dj <= 3; dj++) {
      const ii = gi + di, jj = gj + dj;
      if (ii >= 0 && ii < NC && jj >= 0 && jj < NR) goalKeys.add((jj * NC + ii) * 2 + li);
    }
    const heap = [];
    const push = (cost, key) => { heap.push([cost, key]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    const DIRS = [[1, 0], [0, 1], [-1, 0], [0, -1]];
    for (const li of startLays) { const key = ((sj * NC + si) << 3) | (li << 2); dist[key] = 0; push(0, key); }
    let found = -1, guard = 0;
    while (heap.length && guard++ < 2500000) {
      const [cost, key] = pop();
      if (dist[key] < cost - 1e-6) continue;
      if (done[key]) continue;
      done[key] = 1;
      const dirState = key & 3, lay = (key >> 2) & 1, cellKey = key >> 3;
      if (goalKeys.has(cellKey * 2 + lay)) { found = key; break; }
      const i = cellKey % NC, j = (cellKey / NC) | 0;
      for (let d = 0; d < 4; d++) {
        const ni = i + DIRS[d][0], nj = j + DIRS[d][1];
        if (ni < 0 || ni >= NC || nj < 0 || nj >= NR) continue;
        const nck = nj * NC + ni;
        if (!MT[lay][nck]) continue;
        const nc2 = cost + CFG.G + (dirState !== d ? CFG.TURN : 0);
        const nkey = (nck << 3) | (lay << 2) | d;
        if (nc2 < dist[nkey] - 1e-6) { dist[nkey] = nc2; prev[nkey] = key; push(nc2, nkey); }
      }
      // 换层
      const oL = 1 - lay;
      if (MV[lay][cellKey] && MV[oL][cellKey]) {
        const VX = cx(i), VY = cy(j);
        let okPad = true;
        for (const q of PG) if (Math.abs(VX - q.x) < q.hw + CFG.PAD_BAN && Math.abs(VY - q.y) < q.hh + CFG.PAD_BAN) { okPad = false; break; }
        if (okPad) {
          const nc3 = cost + CFG.VIA_COST;
          const nkey = (cellKey << 3) | (oL << 2) | dirState;
          if (nc3 < dist[nkey] - 1e-6) { dist[nkey] = nc3; prev[nkey] = key; push(nc3, nkey); }
        }
      }
    }
    if (found < 0) return { net, ok: false, why: 'A* 无解', from: [Math.round(pad.x), Math.round(pad.y)], to: [Math.round(goal.x), Math.round(goal.y)] };
    // 回溯成折线
    const path = [];
    let cur = found;
    while (cur >= 0) { const dirS = cur & 3, ly = (cur >> 2) & 1, ck = cur >> 3; path.push({ i: ck % NC, j: (ck / NC) | 0, lay: ly }); cur = prev[cur]; }
    path.reverse();
    // 落铜
    let segStart = path[0], lastLay = path[0].lay;
    for (let k = 1; k < path.length; k++) {
      const p = path[k];
      if (p.lay !== lastLay) {
        if (segStart.i !== path[k - 1].i || segStart.j !== path[k - 1].j) {
          const a1 = { x: cx(segStart.i), y: cy(segStart.j) }, b1 = { x: cx(path[k - 1].i), y: cy(path[k - 1].j) };
          if (Math.hypot(b1.x - a1.x, b1.y - a1.y) > 0.5) { await eda.pcb_PrimitiveLine.create(net, lastLay + 1, a1.x, a1.y, b1.x, b1.y, w, false); added.push({ t: 'line', x1: a1.x, y1: a1.y, x2: b1.x, y2: b1.y }); }
        }
        const vx = cx(path[k - 1].i), vy = cy(path[k - 1].j);
        await eda.pcb_PrimitiveVia.create(net, vx, vy, 12, CFG.VIA_DIA, 0, '', null, false);
        added.push({ t: 'via', x: vx, y: vy });
        segStart = p; lastLay = p.lay; continue;
      }
      if (k === path.length - 1 || path[k + 1].lay !== lastLay) {
        const a1 = { x: cx(segStart.i), y: cy(segStart.j) }, b1 = { x: cx(p.i), y: cy(p.j) };
        if (Math.hypot(b1.x - a1.x, b1.y - a1.y) > 0.5) { await eda.pcb_PrimitiveLine.create(net, lastLay + 1, a1.x, a1.y, b1.x, b1.y, w, false); added.push({ t: 'line', x1: a1.x, y1: a1.y, x2: b1.x, y2: b1.y }); }
        if (k < path.length - 1) { segStart = path[k + 1]; }
      }
    }
    // 新线并入障碍，供后续配对使用
    for (const a of added) if (a.t === 'line') lines.push({ net, layer: lastLay + 1, startX: a.x1, startY: a.y1, endX: a.x2, endY: a.y2, lineWidth: w });
  }
  return { net, ok: true, added: added.length };
}

const PRI = ['+3V3', '+5V', 'I2C_SDA', 'I2C_SCL', 'ALERT', 'EEG_FILT', 'VREF_BUF', 'VREF', 'EEG_IN', 'EEG_IN_F', 'EEG_REF', 'EEG_REF_F', 'EEG_BIAS', 'HP_IN', 'EEG_AMP1', 'EEG_GAIN', 'RG1', 'RG2', 'U4_INV', 'CC1', 'CC2', 'LED_A'];
const need = [...(groups.keys())].filter(n => (groups.get(n) || new Map()).size > 1);
const rest = need.filter(n => n !== 'GND' && !PRI.includes(n)).sort((a, b) => (groups.get(a).size - groups.get(b).size));
const allTodo = PRI.filter(n => need.includes(n)).concat(rest).concat(need.includes('GND') ? ['GND'] : []);
const todo = CFG.PHASE === 'gnd' ? allTodo.filter(n => n === 'GND') : allTodo.filter(n => n !== 'GND');
const res = [];
for (const n of todo.slice(0, CFG.LIMIT)) {
  let out = null;
  for (const win of [340, 720]) {
    globalThis.__WIN = win;
    try { out = await routeNet(n); } catch (e) { out = { net: n, ok: false, why: String(e) }; }
    if (out && out.ok) break;
  }
  res.push(out || { net: n, ok: false, why: '未执行' });
}
await eda.pcb_Document.save();
return { need: need.length, todo: todo.length, done: res };

}
return main();











