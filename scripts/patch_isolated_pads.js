// patch_pads.js —— 末段修复：把"孤立焊盘"用最短合法 L 形走线接到本网已有铜上
// 用途：AI 布线器整体收口后，个别焊盘（USB-C 内排电源脚、0.5mm 间距 IC 引脚）仍落单，
//       此处逐颗补救，每段线都做真实间距校验，避免"补线即违规"。
const CFG = { LAYERS: [1, 2], CLR: 6, STEP: 2.5, VIA_DIA: 24, MAX_LEN: 900 };

const pads = await eda.pcb_PrimitivePad.getAll() || [];
const lines = await eda.pcb_PrimitiveLine.getAll() || [];
const vias = await eda.pcb_PrimitiveVia.getAll() || [];

function hf(p) {
  const g = p.pad; let w = 0, h = 0;
  if (Array.isArray(g)) {
    if (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE') { w = g[1]; h = g[2]; }
    else if (g[0] === 'POLYGON') { w = g[1] || 0; h = g[2] || 0; }
  }
  if (!w || !h) { w = 24; h = 24; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
}
const PG = pads.map(p => { const { hw, hh } = hf(p); return { ...p, hw, hh, lays: (p.layer === 12 ? CFG.LAYERS : [p.layer]).filter(l => CFG.LAYERS.includes(l)) }; });

// ---------- 并查集 ----------
const par = new Map();
function find(a) { while (par.get(a) !== a) { par.set(a, par.get(par.get(a))); a = par.get(a); } return a; }
function uni(a, b) { a = find(a); b = find(b); if (a !== b) par.set(a, b); }
function K(x, y) { return Math.round(x / 2.5) + ',' + Math.round(y / 2.5); }
const nodes = new Map();
function touch(k) { if (!par.has(k)) { par.set(k, k); nodes.set(k, k); } }

for (const p of PG) {
  if (!p.net) continue;
  for (const li of p.lays) {
    const k0 = p.net + '#P' + p.primitiveId;
    touch(k0);
    const x0 = p.x - p.hw, x1 = p.x + p.hw, y0 = p.y - p.hh, y1 = p.y + p.hh;
    for (let x = x0; x <= x1 + 0.01; x += 2.5) for (let y = y0; y <= y1 + 0.01; y += 2.5) {
      const k = p.net + '|' + li + '|' + K(x, y); touch(k); uni(k, k0);
    }
  }
}
for (const l of lines) {
  if (!l.net) continue;
  const k0 = l.net + '|' + l.layer + '|' + K(l.startX, l.startY);
  touch(k0);
  const len = Math.hypot(l.endX - l.startX, l.endY - l.startY);
  const n = Math.max(1, Math.ceil(len / 2.5));
  for (let s = 0; s <= n; s++) {
    const x = l.startX + (l.endX - l.startX) * s / n, y = l.startY + (l.endY - l.startY) * s / n;
    const k = l.net + '|' + l.layer + '|' + K(x, y); touch(k); uni(k, k0);
  }
}
for (const v of vias) {
  if (!v.net) continue;
  const k0 = v.net + '|' + CFG.LAYERS[0] + '|' + K(v.x, v.y);
  touch(k0);
  for (const li of CFG.LAYERS) { const k = v.net + '|' + li + '|' + K(v.x, v.y); touch(k); uni(k, k0); }
}
// 焊盘点与线/过孔重合处合并
for (const p of PG) {
  if (!p.net) continue;
  for (const li of p.lays) {
    const k0 = p.net + '#P' + p.primitiveId;
    const k = p.net + '|' + li + '|' + K(p.x, p.y); if (nodes.has(k)) uni(k, k0);
    for (let dx = -p.hw; dx <= p.hw; dx += 5) for (let dy = -p.hh; dy <= p.hh; dy += 5) {
      const kk = p.net + '|' + li + '|' + K(p.x + dx, p.y + dy); if (nodes.has(kk)) uni(kk, k0);
    }
  }
}

// ---------- 几何校验 ----------
function ptSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0;
  t = t < 0 ? 0 : (t > 1 ? 1 : t);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
function segOK(net, li, x1, y1, x2, y2, w) {
  const half = w / 2 + CFG.CLR;
  const len = Math.hypot(x2 - x1, y2 - y1);
  const n = Math.max(1, Math.ceil(len / CFG.STEP));
  for (let s = 0; s <= n; s++) {
    const x = x1 + (x2 - x1) * s / n, y = y1 + (y2 - y1) * s / n;
    for (const q of PG) {
      if (!q.net || q.net === net || !q.lays.includes(li)) continue;
      if (x > q.x - q.hw - half && x < q.x + q.hw + half && y > q.y - q.hh - half && y < q.y + q.hh + half) return false;
    }
    for (const l of lines) {
      if (!l.net || l.net === net || l.layer !== li) continue;
      if (ptSeg(x, y, l.startX, l.startY, l.endX, l.endY) < half + l.lineWidth / 2) return false;
    }
    for (const v of vias) {
      if (!v.net || v.net === net) continue;
      if (Math.hypot(v.x - x, v.y - y) < half + CFG.VIA_DIA / 2) return false;
    }
  }
  return true;
}

// ---------- 找孤立焊盘 ----------
const netMain = new Map(); // net -> 主连通块 root
const padRoot = new Map();
for (const p of PG) {
  if (!p.net) continue;
  const r = find(p.net + '#P' + p.primitiveId);
  padRoot.set(p.primitiveId, r);
}
const rootSize = new Map();
for (const p of PG) { if (!p.net) continue; const r = padRoot.get(p.primitiveId); rootSize.set(p.net + '|' + r, (rootSize.get(p.net + '|' + r) || 0) + 1); }
for (const p of PG) {
  if (!p.net) continue;
  const key = p.net + '|' + padRoot.get(p.primitiveId);
  if (!netMain.has(p.net) || (rootSize.get(key) || 0) > (rootSize.get(netMain.get(p.net)) || 0)) netMain.set(p.net, key);
}
const isolated = PG.filter(p => p.net && (p.net + '|' + padRoot.get(p.primitiveId)) !== netMain.get(p.net));

// 目标点：主连通块上的点
const targets = new Map();
for (const [k, _] of nodes) {
  const parts = k.split('|');
  if (parts.length !== 3) continue;
  const [net, li] = parts;
  const xy = parts[2].split(',').map(s => Number(s) * 2.5);
  if (!targets.has(net)) targets.set(net, []);
  targets.get(net).push({ li: Number(li), x: xy[0], y: xy[1] });
}
function compOf(k) { return k.startsWith('#') ? null : find(k); }

const done = [], fail = [];
const widthOf = n => (n === '+5V' || n === '+3V3') ? 16 : (n === 'GND' ? 14 : 8);

for (const p of isolated) {
  const w = widthOf(p.net);
  let best = null;
  // 候选终点：同网主连通块上的点（同层），按曼哈顿距离升序试，第一个通过间距校验的胜出
  const cands = (targets.get(p.net) || [])
    .filter(t => p.lays.includes(t.li))
    .map(t => ({ t, d: Math.abs(t.x - p.x) + Math.abs(t.y - p.y) }))
    .filter(o => o.d <= CFG.MAX_LEN)
    .sort((a, b) => a.d - b.d);
  for (const o of cands) {
    const t = o.t;
    const pathes = [
      [[p.x, p.y, t.x, p.y], [t.x, p.y, t.x, t.y]],
      [[p.x, p.y, p.x, t.y], [p.x, t.y, t.x, t.y]]
    ];
    let hit = null;
    for (const cc of pathes) {
      let ok = true;
      for (const s of cc) { if (Math.hypot(s[2] - s[0], s[3] - s[1]) < 0.5) continue; if (!segOK(p.net, t.li, s[0], s[1], s[2], s[3], w)) { ok = false; break; } }
      if (ok) { hit = { d: o.d, li: t.li, segs: cc }; break; }
    }
    if (hit) { best = hit; break; }
  }
  if (!best) { fail.push({ net: p.net, pad: p.padNumber, x: Math.round(p.x), y: Math.round(p.y), why: '无合法 L 路径' }); continue; }
  for (const s of best.segs) {
    if (Math.hypot(s[2] - s[0], s[3] - s[1]) < 0.5) continue;
    await eda.pcb_PrimitiveLine.create(p.net, best.li, s[0], s[1], s[2], s[3], w, false);
  }
  done.push({ net: p.net, pad: p.padNumber, x: Math.round(p.x), y: Math.round(p.y), layer: best.li, len: Math.round(best.d) });
}
await eda.pcb_Document.save();
return { isolated: isolated.length, done, fail };