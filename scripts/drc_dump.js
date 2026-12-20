// drc_dump.js v2 —— 先激活PCB，再导出DRC叶子节点的完整结构
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 1200));

const r = await eda.pcb_Drc.check(true, false, true);
const leaves = [];
function walk(n, path) {
  if (!n) return;
  if (Array.isArray(n)) { for (const x of n) walk(x, path); return; }
  if (n.errorType) leaves.push({ path, node: n });
  if (n.list) walk(n.list, path + '/' + (n.name || n.ruleName || '?'));
}
walk(r, '');

const byT = {};
for (const l of leaves) { const t = l.node.errorType; byT[t] = (byT[t] || 0) + 1; }

const pick = o => {
  if (!o) return null;
  const d = {};
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === null || typeof v === 'number' || typeof v === 'string') d[k] = typeof v === 'string' && v.length > 80 ? v.slice(0, 80) : v;
  }
  return d;
};
const detail = leaves.slice(0, 60).map(l => {
  const n = l.node;
  let expl = '';
  try { expl = typeof n.explanation === 'string' ? n.explanation : JSON.stringify(n.explanation); } catch (e) { expl = '[unserializable]'; }
  return { rule: l.path, type: n.errorType, o1: pick(n.obj1), o2: pick(n.obj2), expl: expl.slice(0, 600) };
});

return { total: leaves.length, byT, detail };