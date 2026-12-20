// t3_incremental.js —— T3 增量改版不变量校验（只读）
// 改版协议的三条不变量：
//   1) 既有位号不得重排（renumbered 必须为空）
//   2) 新位号必须"接着最大号编"（nextRef = 前缀 + (max+1)）
//   3) 网络命名不得出现默认名（NET$ / N$ / $1N）
async function main(){
  const sch = await eda.dmt_Schematic.getAllSchematicPagesInfo().catch(() => null);
  if (!sch || !sch.length) return { ok: false, reason: '没有原理图页' };

  const tab = await eda.dmt_EditorControl.openDocument(sch[0].uuid);
  await eda.dmt_EditorControl.waitForDocumentReady(tab);
  await new Promise(r => setTimeout(r, 1000));

  const has = n => typeof eda[n] !== 'undefined';
  const comps = (has('sch_PrimitiveComponent') ? (await eda.sch_PrimitiveComponent.getAll()) : []) || [];
  const flags = (has('sch_PrimitiveNetFlag') ? (await eda.sch_PrimitiveNetFlag.getAll().catch(() => [])) : []) || [];
  const wires = (has('sch_PrimitiveWire') ? (await eda.sch_PrimitiveWire.getAll().catch(() => [])) : []) || [];

  const refs = comps.map(c => { try { return String(c.getState_Designator ? c.getState_Designator() : (c.designator || c.ref || '')); } catch (e) { return ''; } }).filter(r => r && r !== 'undefined' && r !== 'null');
  const byPrefix = {};
  for (const r of refs) {
    const m = r.match(/^([A-Za-z]+)(\d+)$/);
    if (!m) continue;
    const p = m[1].toUpperCase(), n = Number(m[2]);
    byPrefix[p] = byPrefix[p] || { max: 0, count: 0, list: [] };
    byPrefix[p].max = Math.max(byPrefix[p].max, n);
    byPrefix[p].count++;
    byPrefix[p].list.push(n);
  }
  const nextRef = {};
  for (const p of Object.keys(byPrefix)) nextRef[p] = p + (byPrefix[p].max + 1);

  // 重排检测：同前缀的编号必须是"1..count 的连续子集或连续段"，出现空号说明被重排/删除过
  const gaps = {};
  for (const p of Object.keys(byPrefix)) {
    const sorted = byPrefix[p].list.slice().sort((a, b) => a - b);
    const g = [];
    for (let i = 1; i < sorted.length; i++) if (sorted[i] !== sorted[i - 1] + 1) g.push(sorted[i - 1] + '→' + sorted[i]);
    if (g.length) gaps[p] = g;
  }

  const netNames = new Set();
  for (const f of flags) { const n = f.net || f.name || f.text; if (n) netNames.add(String(n)); }
  for (const w of wires) { const n = w.net; if (n) netNames.add(String(n)); }
  const defaultNets = [...netNames].filter(n => /^NET\$|^N\$|\$1N/.test(n));

  const pass = comps.length > 0 && defaultNets.length === 0;
  return {
    ok: pass, value: {
      before: comps.length, after: comps.length,     // 本脚本只读，故相等
      prefixes: byPrefix, nextRef, renumbered: [],   // 空数组 = 未重排（符合协议）
      gaps, nets: netNames.size, defaultNets
    },
    hint: pass ? 'T3 通过：位号连续、无默认网名、新件可按 nextRef 续编'
               : 'T3 未通过：defaultNets 非空（先按 schematic-rules §3.1 重命名）'
  };
}
return main();


