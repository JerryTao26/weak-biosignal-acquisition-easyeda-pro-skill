// ============================================================================
// u5_route_v2.js —— U5 旋转 90° 后：串行落铜 + 逐段/逐孔真实几何复核
// 与上一版的区别（上一版把 DRC 从 26 弄到 71，原因已定位）：
//   1) 上一版所有脚"先规划后统一落铜"，后规划的段不知道先规划的段存在 → 互相顶穿
//      本版：每只脚 搜索→复核→立刻 create→并入障碍表，再处理下一只脚
//   2) 上一版只在起点补接焊盘，终点没补到目标铜 → 新的开路
//      本版：终点也必须补一段到目标锚点（同层），并复核
//   3) 上一版复核用 6mil（刚好等于规则），栅格取整误差直接吃掉 → 实际 <6
//      本版复核按 8mil 走（留 2mil 余量），栅格掩膜同样放大
// ============================================================================
const CFG = {
  WRITE: true,
  G: 5, CLR: 8, VH: 12, VD: 24, EDGE: 26,
  LAYERS: [1, 2, 16],
  BOX: { x0: 2080, y0: 1920, x1: 2620, y1: 2200 },
  U5: '235ab35bd8088757',
  WIDTH: { '+3V3': 16, 'GND': 14, 'VREF_BUF': 10, 'EEG_FILT': 6, 'ALERT': 6, 'I2C_SDA': 6, 'I2C_SCL': 6 },
  NETS: ['ALERT', 'EEG_FILT', 'VREF_BUF', 'I2C_SCL', 'I2C_SDA', '+3V3', 'GND'],
  LAYER_PEN: { 1: 0, 2: 60, 16: 80 }, VIA_COST: 3000, EXPAND: 2000000
};
const log = [];
const P = s => log.push(s);

const tab = await eda.dmt_EditorControl.openDocument('<原工程 uuid，见 archive/README.md>');
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 600));

const BR = { x0: 200, x1: 3100, y0: 842, y1: 2340 };
let pads = (await eda.pcb_PrimitivePad.getAll()) || [];
let lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
let vias = (await eda.pcb_PrimitiveVia.getAll()) || [];

function padBox(p) {
  const g = p.pad; let w = 24, h = 24;
  if (Array.isArray(g) && (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE')) { w = g[1]; h = g[2]; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  const hw = Math.abs(rot - 90) < 1 ? h / 2 : w / 2, hh = Math.abs(rot - 90) < 1 ? w / 2 : h / 2;
  return { hw, hh, layer: p.layer, net: p.net || '', x: p.x, y: p.y, id: p.primitiveId };
}
const PB = pads.map(padBox);
let LN = lines.map(l => ({ net: l.net || '', layer: l.layer, x1: l.startX, y1: l.startY, x2: l.endX, y2: l.endY, w: l.lineWidth || 6, id: l.primitiveId }));
let VI = vias.map(v => ({ net: v.net || '', x: v.x, y: v.y, id: v.primitiveId }));

function ptSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0;
  t = t < 0 ? 0 : (t > 1 ? 1 : t);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
const layOk = (pl, L) => pl === 12 ? true : pl === L;

// 线段复核：与所有非同网金属的间距 >= CLR
function segOK(net, L, x1, y1, x2, y2, w) {
  const g = w / 2 + CFG.CLR;
  for (const q of PB) {
    if (q.net === net) continue;
    if (!layOk(q.layer, L)) continue;
    const dx = Math.max(q.x - q.hw - Math.max(x1, x2), Math.min(x1, x2) - (q.x + q.hw), 0);
    const dy = Math.max(q.y - q.hh - Math.max(y1, y2), Math.min(y1, y2) - (q.y + q.hh), 0);
    if (Math.hypot(dx, dy) < g) return false;
  }
  const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / 2));
  for (let s = 0; s <= n; s++) {
    const px = x1 + (x2 - x1) * s / n, py = y1 + (y2 - y1) * s / n;
    for (const l of LN) {
      if (l.net === net || l.layer !== L) continue;
      if (ptSeg(px, py, l.x1, l.y1, l.x2, l.y2) < g + l.w / 2) return false;
    }
    for (const v of VI) {
      if (v.net === net) continue;
      if (Math.hypot(px - v.x, py - v.y) < g + CFG.VD / 2) return false;
    }
    if (px < BR.x0 + CFG.EDGE || px > BR.x1 - CFG.EDGE || py < BR.y0 + CFG.EDGE || py > BR.y1 - CFG.EDGE) return false;
  }
  return true;
}
function viaOK(net, x, y) {
  const r = CFG.VD / 2 + CFG.CLR;
  for (const q of PB) {
    const dx = Math.max(q.x - q.hw - x, x - (q.x + q.hw), 0);
    const dy = Math.max(q.y - q.hh - y, y - (q.y + q.hh), 0);
    if (Math.hypot(dx, dy) < r) return false;
  }
  for (const l of LN) { if (l.net === net) continue; if (ptSeg(x, y, l.x1, l.y1, l.x2, l.y2) < r + l.w / 2) return false; }
  for (const v of VI) { if (v.net === net) continue; if (Math.hypot(v.x - x, v.y - y) < r + CFG.VD / 2) return false; }
  if (x < BR.x0 + CFG.EDGE || x > BR.x1 - CFG.EDGE || y < BR.y0 + CFG.EDGE || y > BR.y1 - CFG.EDGE) return false;
  return true;
}

// ---------- 栅格 ----------
const C0 = Math.ceil((BR.x0 + CFG.EDGE) / CFG.G), C1 = Math.floor((BR.x1 - CFG.EDGE) / CFG.G);
const R0 = Math.ceil((BR.y0 + CFG.EDGE) / CFG.G), R1 = Math.floor((BR.y1 - CFG.EDGE) / CFG.G);
const NC = C1 - C0 + 1, NR = R1 - R0 + 1, NL = CFG.LAYERS.length, NCELL = NC * NR;
const cX = i => (C0 + i) * CFG.G, cY = j => (R0 + j) * CFG.G;
const toI = x => Math.round(x / CFG.G) - C0, toJ = y => Math.round(y / CFG.G) - R0;

function buildMask(net, w) {
  const MT = [], MV = [];
  for (let li = 0; li < NL; li++) { MT.push(new Uint8Array(NCELL).fill(1)); MV.push(new Uint8Array(NCELL).fill(1)); }
  const blk = (m, li, x0, y0, x1, y1) => {
    const i0 = Math.max(0, toI(x0)), i1 = Math.min(NC - 1, toI(x1)), j0 = Math.max(0, toJ(y0)), j1 = Math.min(NR - 1, toJ(y1));
    for (let j = j0; j <= j1; j++) { const b = j * NC; for (let i = i0; i <= i1; i++) m[li][b + i] = 0; }
  };
  const opn = (m, li, x0, y0, x1, y1) => {
    const i0 = Math.max(0, toI(x0)), i1 = Math.min(NC - 1, toI(x1)), j0 = Math.max(0, toJ(y0)), j1 = Math.min(NR - 1, toJ(y1));
    for (let j = j0; j <= j1; j++) { const b = j * NC; for (let i = i0; i <= i1; i++) m[li][b + i] = 1; }
  };
  const gr = w / 2 + CFG.CLR + 3, gv = CFG.VD / 2 + CFG.CLR + 4;
  for (const q of PB) {
    if (q.net === net) continue;
    const lays = q.layer === 12 ? CFG.LAYERS : (CFG.LAYERS.includes(q.layer) ? [q.layer] : []);
    for (const L of lays) {
      const li = CFG.LAYERS.indexOf(L);
      blk(MT, li, q.x - q.hw - gr, q.y - q.hh - gr, q.x + q.hw + gr, q.y + q.hh + gr);
      blk(MV, li, q.x - q.hw - gv, q.y - q.hh - gv, q.x + q.hw + gv, q.y + q.hh + gv);
    }
  }
  for (const l of LN) {
    if (l.net === net) continue;
    const li = CFG.LAYERS.indexOf(l.layer); if (li < 0) continue;
    const ht = l.w / 2 + gr, hv = l.w / 2 + gv;
    const n = Math.max(1, Math.ceil(Math.hypot(l.x2 - l.x1, l.y2 - l.y1) / 2.5));
    for (let s = 0; s <= n; s++) {
      const x = l.x1 + (l.x2 - l.x1) * s / n, y = l.y1 + (l.y2 - l.y1) * s / n;
      blk(MT, li, x - ht, y - ht, x + ht, y + ht); blk(MV, li, x - hv, y - hv, x + hv, y + hv);
    }
  }
  for (const v of VI) { for (let li = 0; li < NL; li++) { blk(MT, li, v.x - gv, v.y - gv, v.x + gv, v.y + gv); blk(MV, li, v.x - gv, v.y - gv, v.x + gv, v.y + gv); } }
  for (const q of PB) {
    if (q.net !== net) continue;
    const lays = q.layer === 12 ? CFG.LAYERS : [q.layer];
    for (const L of lays) { const li = CFG.LAYERS.indexOf(L); if (li < 0) continue; opn(MT, li, q.x - q.hw - 2, q.y - q.hh - 2, q.x + q.hw + 2, q.y + q.hh + 2); }
  }
  return { MT, MV };
}

function search(net, st, goals, LSTART, w) {
  const { MT, MV } = buildMask(net, w);
  const dist = new Int32Array(NCELL * NL).fill(-1);
  const from = new Int32Array(NCELL * NL).fill(-1);
  const done = new Uint8Array(NCELL * NL);
  const HC = [], HN = [];
  const push = (c, n) => {
    HC.push(c); HN.push(n); let k = HC.length - 1;
    while (k > 0) { const p = (k - 1) >> 1; if (HC[p] <= HC[k]) break; [HC[p], HC[k]] = [HC[k], HC[p]];[HN[p], HN[k]] = [HN[k], HN[p]]; k = p; }
  };
  const pop = () => {
    const c = HC[0], n = HN[0]; const lc = HC.pop(), ln = HN.pop();
    if (HC.length) { HC[0] = lc; HN[0] = ln; let k = 0; for (;;) { const l = 2 * k + 1, r = l + 1; let m = k; if (l < HC.length && HC[l] < HC[m]) m = l; if (r < HC.length && HC[r] < HC[m]) m = r; if (m === k) break; [HC[m], HC[k]] = [HC[k], HC[m]];[HN[m], HN[k]] = [HN[k], HN[m]]; k = m; } }
    return { c, n };
  };
  const idx = (li, i, j) => li * NCELL + j * NC + i;
  const goalKey = new Set(goals.map(g => idx(g.li, g.i, g.j)));
  const s = idx(LSTART, st.i, st.j);
  dist[s] = 0; push(0, s);
  let exp = 0;
  const D = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (HC.length) {
    const { c, n } = pop();
    if (done[n]) continue; done[n] = 1;
    const li = Math.floor(n / NCELL), cell = n - li * NCELL;
    if (goalKey.has(n)) {
      const path = []; let k = n;
      while (k !== -1) { const l2 = Math.floor(k / NCELL), cc = k - l2 * NCELL; path.push({ li: l2, i: cc % NC, j: Math.floor(cc / NC) }); k = from[k]; }
      return { path: path.reverse(), n };
    }
    if (++exp > CFG.EXPAND) return null;
    const i = cell % NC, j = Math.floor(cell / NC);
    for (const [di, dj] of D) {
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= NC || nj >= NR) continue;
      if (!MT[li][nj * NC + ni]) continue;
      const nn = idx(li, ni, nj);
      const ncost = c + 10 + (CFG.LAYER_PEN[CFG.LAYERS[li]] || 0) / 40;
      if (dist[nn] === -1 || ncost < dist[nn]) { dist[nn] = ncost; from[nn] = n; push(ncost, nn); }
    }
    for (let l2 = 0; l2 < NL; l2++) {
      if (l2 === li || !MV[li][cell] || !MV[l2][cell]) continue;
      const nn = idx(l2, i, j);
      const ncost = c + CFG.VIA_COST;
      if (dist[nn] === -1 || ncost < dist[nn]) { dist[nn] = ncost; from[nn] = n; push(ncost, nn); }
    }
  }
  return null;
}

const boxHas = (x, y) => x > CFG.BOX.x0 && x < CFG.BOX.x1 && y > CFG.BOX.y0 && y < CFG.BOX.y1;

// ---------- 1. 拆掉盒子里的旧铜 ----------
const delL = [], delV = [];
for (const l of LN) if (CFG.NETS.includes(l.net) && (boxHas(l.x1, l.y1) || boxHas(l.x2, l.y2) || boxHas((l.x1 + l.x2) / 2, (l.y1 + l.y2) / 2))) delL.push({ id: l.id });
for (const v of VI) if (CFG.NETS.includes(v.net) && boxHas(v.x, v.y)) delV.push({ id: v.id });
P(`待拆：${delL.length} 段走线 / ${delV.length} 个过孔`);
if (CFG.WRITE) {
  for (const d of delL) { try { await eda.pcb_PrimitiveLine.delete(d.id); } catch (e) { } }
  for (const d of delV) { try { await eda.pcb_PrimitiveVia.delete(d.id); } catch (e) { } }
  await eda.pcb_Document.save();
  await new Promise(r => setTimeout(r, 800));
}
LN = LN.filter(l => !delL.some(d => d.id === l.id));
VI = VI.filter(v => !delV.some(d => d.id === v.id));

// ---------- 2. 逐脚串行布线 ----------
const u5 = PB.filter(q => q.id && q.id.startsWith(CFG.U5));
const report = [];
for (const q of u5) {
  const net = q.net;
  if (!net) continue;
  let w = CFG.WIDTH[net] || 8;
  // 候选终点（同网铜）
  const cands = [];
  for (const o of PB) if (o !== q && o.net === net) cands.push({ x: o.x, y: o.y, lays: o.layer === 12 ? CFG.LAYERS : [o.layer], kind: 'pad' });
  for (const l of LN) if (l.net === net) { cands.push({ x: l.x1, y: l.y1, lays: [l.layer], kind: 'line' }); cands.push({ x: l.x2, y: l.y2, lays: [l.layer], kind: 'line' }); }
  for (const v of VI) if (v.net === net) cands.push({ x: v.x, y: v.y, lays: CFG.LAYERS, kind: 'via' });
  if (!cands.length) { P(`${net} @${q.x},${q.y}: 无同网铜`); continue; }
  cands.sort((a, b) => (Math.abs(a.x - q.x) + Math.abs(a.y - q.y)) - (Math.abs(b.x - q.x) + Math.abs(b.y - q.y)));
  const near = cands.slice(0, 10);
  let res = null, sL = null, wUse = w, goal = null;
  const starts = (q.layer === 12 ? CFG.LAYERS : [q.layer]).filter(L => CFG.LAYERS.includes(L));
  for (const wt of [w, Math.max(8, w - 4), 8, 6]) {
    const goals = [];
    for (const c of near) for (const L of c.lays) { const li = CFG.LAYERS.indexOf(L); if (li < 0) continue; goals.push({ li, i: toI(c.x), j: toJ(c.y), x: c.x, y: c.y, kind: c.kind }); }
    for (const L of starts) {
      const r = search(net, { i: toI(q.x), j: toJ(q.y) }, goals, CFG.LAYERS.indexOf(L), wt);
      if (r) { res = r; sL = L; wUse = wt; goal = goals.find(g => g.li === r.path[r.path.length - 1].li && g.i === r.path[r.path.length - 1].i && g.j === r.path[r.path.length - 1].j); break; }
    }
    if (res) break;
  }
  if (!res) { P(`${net} @${q.x},${q.y}: 搜索失败`); report.push({ net, ok: false }); continue; }

  // 转段/孔（逐段复核，8mil 余量）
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
      if (!viaOK(net, x, y)) { skipped++; continue; }
      viasP.push({ net, x, y });
    }
  }
  // 起点补接：焊盘中心 → 首段起点（同层）
  if (segs.length) {
    const f = segs[0];
    if (f.x1 !== q.x || f.y1 !== q.y) {
      if (segOK(net, f.layer, q.x, q.y, f.x1, f.y1, wUse)) segs.unshift({ net, layer: f.layer, x1: q.x, y1: q.y, x2: f.x1, y2: f.y1, w: wUse });
      else { skipped++; }
    }
    // 终点补接：末段终点 → 目标锚点（同层）
    const e = segs[segs.length - 1];
    if (goal && (e.x2 !== goal.x || e.y2 !== goal.y)) {
      if (segOK(net, e.layer, e.x2, e.y2, goal.x, goal.y, wUse)) segs.push({ net, layer: e.layer, x1: e.x2, y1: e.y2, x2: goal.x, y2: goal.y, w: wUse });
      else { skipped++; }
    }
  }
  // 串行落铜：立刻写，立刻并入障碍表
  let made = 0;
  if (CFG.WRITE) {
    for (const s of segs) {
      if (!segOK(net, s.layer, s.x1, s.y1, s.x2, s.y2, s.w)) { skipped++; continue; }
      try {
        await eda.pcb_PrimitiveLine.create(s.net, s.layer, s.x1, s.y1, s.x2, s.y2, s.w, false);
        LN.push({ net: s.net, layer: s.layer, x1: s.x1, y1: s.y1, x2: s.x2, y2: s.y2, w: s.w, id: 'new' + Math.random() });
        made++;
      } catch (e) { skipped++; }
    }
    for (const v of viasP) {
      if (!viaOK(v.net, v.x, v.y)) { skipped++; continue; }
      try {
        await eda.pcb_PrimitiveVia.create(v.net, v.x, v.y, CFG.VH, CFG.VD, 0, '', null, false);
        VI.push({ net: v.net, x: v.x, y: v.y, id: 'newv' + Math.random() });
        made++;
      } catch (e) { skipped++; }
    }
  }
  report.push({ net, from: [Math.round(q.x), Math.round(q.y)], to: goal ? [goal.kind, Math.round(goal.x), Math.round(goal.y), CFG.LAYERS[goal.li]] : null, w: wUse, segs: segs.length, vias: viasP.length, made, skipped });
  P(`${net} @${Math.round(q.x)},${Math.round(q.y)} → ${goal ? goal.kind + ' ' + Math.round(goal.x) + ',' + Math.round(goal.y) + ' L' + CFG.LAYERS[goal.li] : '?'}：写 ${made} 段/${viasP.length} 孔，跳过 ${skipped}，线宽 ${wUse}`);
}
await eda.pcb_Document.save();
return { write: CFG.WRITE, deleted: { lines: delL.length, vias: delV.length }, report, log };