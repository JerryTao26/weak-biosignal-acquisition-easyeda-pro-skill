// drc_stat.js —— 按错误类型统计实际间距，判断是否在 6/6 工艺可造范围内
const r = await eda.pcb_Drc.check(true, false, true);
const out = [];
function walk(n) {
  if (!n) return;
  if (Array.isArray(n)) { for (const x of n) walk(x); return; }
  if (n.errorType) {
    const d = n.errData || {};
    out.push({ t: n.errorType, need: d.clearance ?? d.ruleClearance ?? d.minClearance, got: d.actual ?? d.realClearance ?? d.value, o1: n.obj1 && n.obj1.net, o2: n.obj2 && n.obj2.net });
  }
  if (n.list) walk(n.list);
}
walk(r);
const byT = {};
for (const e of out) {
  const k = e.t;
  (byT[k] = byT[k] || []).push(e);
}
const stat = {};
for (const k of Object.keys(byT)) {
  const arr = byT[k];
  const gaps = arr.map(e => (typeof e.got === 'number' ? e.got : null)).filter(v => v !== null);
  stat[k] = { n: arr.length, minGap: gaps.length ? Math.min(...gaps) : null, sameNet: arr.filter(e => e.o1 && e.o1 === e.o2).length, sample: arr.slice(0, 2) };
}
return { total: out.length, stat };