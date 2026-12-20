// fanout_pads.js —— 电源脚扇出：短桩 + 过孔换层 + 另一层 L 形接线
// 适用：0.5mm 间距封装的电源脚（同排邻脚挡路，本层无通道），标准做法是"沿轴向短桩引出 → 就近打过孔 → 走另一层"。
// 每一步都做真实间距校验，任一环节不合法就整体放弃，不留半截铜。
const CFG = { LAYERS: [1, 2], CLR: 6, STEP: 2.5, VIA_DIA: 24 };
const TARGETS = [{ net: '+3V3', x: 2320, y: 2133 }, { net: '+5V', x: 817, y: 1855 }];

const pads = await eda.pcb_PrimitivePad.getAll() || [];
const lines = await eda.pcb_PrimitiveLine.getAll() || [];
const vias = await eda.pcb_PrimitiveVia.getAll() || [];

function hf(p) {
  const g = p.pad; let w = 24, h = 24;
  if (Array.isArray(g) && (g[0] === 'RECT' || g[0] === 'OVAL' || g[0] === 'ELLIPSE')) { w = g[1]; h = g[2]; }
  const rot = ((p.rotation || 0) % 180 + 180) % 180;
  return Math.abs(rot - 90) < 1 ? { hw: h / 2, hh: w / 2 } : { hw: w / 2, hh: h / 2 };
}
const PG = pads.map(p => { const { hw, hh } = hf(p); return { ...p, hw, hh, lays: (p.layer === 12 || p.hole) ? CFG.LAYERS.slice() : [p.layer] }; });
function ptSeg(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1, L2 = dx * dx + dy * dy;
  let t = L2 > 0 ? ((px - x1) * dx + (py - y1) * dy) / L2 : 0; t = t < 0 ? 0 : (t > 1 ? 1 : t);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
// 线段（给定宽 w、指定层）与异网金属的最小距离是否合规
function segOK(net, li, x1, y1, x2, y2, w) {
  const half = w / 2 + CFG.CLR;
  const n = Math.max(1, Math.ceil(Math.hypot(x2 - x1, y2 - y1) / CFG.STEP));
  for (let s = 0; s <= n; s++) {
    const x = x1 + (x2 - x1) * s / n, y = y1 + (y2 - y1) * s / n;
    for (const q of PG) {
      if (!q.net || q.net === net || !q.lays.includes(li)) continue;
      if (x > q.x - q.hw - half && x < q.x + q.hw + half && y > q.y - q.hh - half && y < q.y + q.hh + half) return false;
    }
    for (const l of lines) { if (!l.net || l.net === net || l.layer !== li) continue; if (ptSeg(x, y, l.startX, l.startY, l.endX, l.endY) < half + l.lineWidth / 2) return false; }
    for (const v of vias) { if (!v.net || v.net === net) continue; if (Math.hypot(v.x - x, v.y - y) < half + CFG.VIA_DIA / 2) return false; }
  }
  return true;
}
function viaOK(net, x, y) {
  const r = CFG.VIA_DIA / 2 + CFG.CLR;
  for (const q of PG) {
    if (!q.net || q.net === net) continue;
    const dx = Math.max(q.x - q.hw - x, 0, x - (q.x + q.hw));
    const dy = Math.max(q.y - q.hh - y, 0, y - (q.y + q.hh));
    if (Math.hypot(dx, dy) < r) return false;
  }
  for (const l of lines) { if (!l.net || l.net === net) continue; if (ptSeg(x, y, l.startX, l.startY, l.endX, l.endY) < r + l.lineWidth / 2) return false; }
  for (const v of vias) { if (!v.net || v.net === net) continue; if (Math.hypot(v.x - x, v.y - y) < r + CFG.VIA_DIA / 2) return false; }
  return true;
}
const widthOf = n => (n === '+5V' || n === '+3V3') ? 16 : (n === 'GND' ? 14 : 8);

// 同网已有铜的点（用作另一层的目标）
function sameNetPoints(net, li) {
  const pts = [];
  for (const l of lines) { if (l.net !== net || l.layer !== li) continue; pts.push({ x: l.startX, y: l.startY }, { x: l.endX, y: l.endY }); }
  for (const v of vias) { if (v.net !== net) continue; pts.push({ x: v.x, y: v.y }); }
  for (const q of PG) { if (q.net !== net) continue; pts.push({ x: q.x, y: q.y }); }
  return pts;
}

const done = [], fail = [];
for (const T of TARGETS) {
  const p = PG.find(q => q.net === T.net && Math.abs(q.x - T.x) < 5 && Math.abs(q.y - T.y) < 5);
  if (!p) { fail.push({ ...T, why: '找不到该焊盘' }); continue; }
  const w = widthOf(T.net);
  const li0 = p.lays[0], li1 = CFG.LAYERS.find(l => l !== li0);
  let plan = null;
  // 沿四个方向找过孔落点（离焊盘 45~130 mil）
  outer:
  for (const d of [45, 55, 65, 75, 90, 110, 130]) {
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
      const vx = p.x + dx * d, vy = p.y + dy * d;
      if (!viaOK(T.net, vx, vy)) continue;
      // 短桩：从焊盘中心到过孔位置（同层，宽=该网宽度，允许穿自己焊盘）
      if (!segOK(T.net, li0, p.x, p.y, vx, vy, w)) continue;
      // 另一层：从过孔到最近同网铜点，试两种 L
      const cands = sameNetPoints(T.net, li1)
        .map(t => ({ t, d2: Math.abs(t.x - vx) + Math.abs(t.y - vy) }))
        .filter(o => o.d2 > 2 && o.d2 < 700)
        .sort((a, b) => a.d2 - b.d2).slice(0, 12);
      for (const o of cands) {
        const t = o.t;
        const pathes = [
          [[vx, vy, t.x, vy], [t.x, vy, t.x, t.y]],
          [[vx, vy, vx, t.y], [vx, t.y, t.x, t.y]]
        ];
        for (const cc of pathes) {
          let ok = true;
          for (const s of cc) { if (Math.hypot(s[2] - s[0], s[3] - s[1]) < 0.5) continue; if (!segOK(T.net, li1, s[0], s[1], s[2], s[3], w)) { ok = false; break; } }
          if (ok) { plan = { vx, vy, li0, li1, segs: cc, d, via2: null }; break outer; }
        }
      }
      // 该网在另一层没有铜时：走"双过孔跳线"——A 孔下到里层，短线，再 B 孔上回顶层接本网铜
      const topPts = sameNetPoints(T.net, li0).filter(q => Math.hypot(q.x - vx, q.y - vy) < 320);
      for (const t of topPts) {
        for (const dd of [0, 20, 35, 50]) {
          for (const [ex, ey] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
            const bx = t.x + ex * dd, by = t.y + ey * dd;
            if (Math.hypot(bx - vx, by - vy) > 320) continue;
            if (!viaOK(T.net, bx, by)) continue;
            const cc = [[vx, vy, bx, by]];
            if (!segOK(T.net, li1, vx, vy, bx, by, w)) continue;
            if (!segOK(T.net, li0, vx, vy, p.x, p.y, w)) continue;
            if (!segOK(T.net, li0, bx, by, t.x, t.y, 8)) continue;
            plan = { vx, vy, li0, li1, segs: cc, d, via2: { x: bx, y: by, tx: t.x, ty: t.y } };
            break outer;
          }
        }
      }
    }
  }
  if (!plan) {
    // 最后一招：细颈出线。0.5mm 间距下 16mil 过不去（需 14mil 半宽），但 6mil 线只需 9mil，
    // 14.5mil 的横向空隙刚好够。先 6mil 短颈引出，再 8mil 本层 L 接到本网铜上。
    outer2:
    for (const d of [40, 55, 70, 90]) {
      for (const [dx, dy] of [[0, 1], [0, -1], [-1, 0], [1, 0]]) {
        const nx = p.x + dx * d, ny = p.y + dy * d;
        if (!segOK(T.net, li0, p.x, p.y, nx, ny, 6)) continue;
        const cands = sameNetPoints(T.net, li0)
          .map(t => ({ t, d2: Math.abs(t.x - nx) + Math.abs(t.y - ny) }))
          .filter(o => o.d2 > 2 && o.d2 < 600)
          .sort((a, b) => a.d2 - b.d2).slice(0, 15);
        for (const o of cands) {
          const t = o.t;
          const pathes = [
            [[p.x, p.y, nx, ny], [nx, ny, t.x, ny], [t.x, ny, t.x, t.y]],
            [[p.x, p.y, nx, ny], [nx, ny, nx, t.y], [nx, t.y, t.x, t.y]]
          ];
          for (const cc of pathes) {
            let ok = true;
            for (const s of cc) {
              if (Math.hypot(s[2] - s[0], s[3] - s[1]) < 0.5) continue;
              const wSeg = (s[0] === p.x && s[1] === p.y) ? 6 : 8;
              if (!segOK(T.net, li0, s[0], s[1], s[2], s[3], wSeg)) { ok = false; break; }
            }
            if (ok) { plan = { neck: true, li0, li1, segs: cc, d }; break outer2; }
          }
        }
      }
    }
  }
  if (!plan) { fail.push({ net: T.net, x: T.x, y: T.y, why: '无合法扇出（桩+孔+另一层+细颈）组合' }); continue; }
  if (plan.neck) {
    for (const s of plan.segs) {
      if (Math.hypot(s[2] - s[0], s[3] - s[1]) < 0.5) continue;
      const wSeg = (s[0] === p.x && s[1] === p.y) ? 6 : 8;
      await eda.pcb_PrimitiveLine.create(T.net, plan.li0, s[0], s[1], s[2], s[3], wSeg, false);
    }
    done.push({ net: T.net, mode: 'neck', dist: plan.d });
    continue;
  }
  await eda.pcb_PrimitiveLine.create(T.net, plan.li0, p.x, p.y, plan.vx, plan.vy, w, false);
  await eda.pcb_PrimitiveVia.create(T.net, plan.vx, plan.vy, 12, CFG.VIA_DIA, 0, '', null, false);
  for (const s of plan.segs) { if (Math.hypot(s[2] - s[0], s[3] - s[1]) < 0.5) continue; await eda.pcb_PrimitiveLine.create(T.net, plan.li1, s[0], s[1], s[2], s[3], w, false); }
  if (plan.via2) {
    await eda.pcb_PrimitiveVia.create(T.net, plan.via2.x, plan.via2.y, 12, CFG.VIA_DIA, 0, '', null, false);
    await eda.pcb_PrimitiveLine.create(T.net, plan.li0, plan.via2.x, plan.via2.y, plan.via2.tx, plan.via2.ty, 8, false);
  }
  done.push({ net: T.net, via: [Math.round(plan.vx), Math.round(plan.vy)], via2: plan.via2 ? [Math.round(plan.via2.x), Math.round(plan.via2.y)] : null, dist: plan.d });
}
await eda.pcb_Document.save();
return { done, fail };