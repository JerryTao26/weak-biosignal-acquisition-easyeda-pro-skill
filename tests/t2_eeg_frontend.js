// t2_eeg_frontend.js —— T2 回读校验：元件 / 位号 / 网络
// 只读，不改动用户图面。DO_WRITE=true 时会尝试放一个测试件（需 API 存在，失败自动跳过）。
// 通过判定：comps > 0、位号无 '?' 无重复、网络名无默认 NET$ 残留、netOk=true
const DO_WRITE = false;

async function main(){
  const sch = await eda.dmt_Schematic.getAllSchematicPagesInfo().catch(() => null);
  if (!sch || !sch.length) return { ok: false, reason: '没有原理图页' };

  const page = sch[0];
  const tab = await eda.dmt_EditorControl.openDocument(page.uuid);
  await eda.dmt_EditorControl.waitForDocumentReady(tab);
  await new Promise(r => setTimeout(r, 1200));

  const has = n => typeof eda[n] !== 'undefined';
  const comps = (has('sch_PrimitiveComponent') ? (await eda.sch_PrimitiveComponent.getAll()) : []) || [];
  const wires = (has('sch_PrimitiveWire') ? (await eda.sch_PrimitiveWire.getAll()) : []) || [];
  const flags = (has('sch_PrimitiveNetFlag') ? (await eda.sch_PrimitiveNetFlag.getAll()) : []) || [];

  const refs = comps.map(c => { try { return String(c.getState_Designator ? c.getState_Designator() : (c.designator || c.ref || '')); } catch (e) { return ''; } }).filter(r => r && r !== 'undefined' && r !== 'null');
  const badRef = refs.filter(r => /\?/.test(r));
  const dup = refs.filter((r, i) => refs.indexOf(r) !== i);

  const netNames = new Set();
  for (const f of flags) { const n = f.net || f.name || f.text; if (n) netNames.add(String(n)); }
  for (const w of wires) { const n = w.net; if (n) netNames.add(String(n)); }
  const defaultNets = [...netNames].filter(n => /^NET\$|^N\$|\$1N/.test(n));

  // 可选：放一个测试件（不开启则不执行）
  let placed = null;
  if (DO_WRITE && has('sch_PrimitiveComponent') && typeof eda.sch_PrimitiveComponent.create === 'function') {
    try {
      const r = await eda.sch_PrimitiveComponent.create('R', 'R900', 1000, 1000, 0);
      placed = r && (r.designator || r.name || 'R900');
    } catch (e) { placed = 'create 失败：' + String(e).slice(0, 80); }
  }

  const netOk = netNames.size > 0 && defaultNets.length === 0;
  const pass = comps.length > 0 && badRef.length === 0 && dup.length === 0 && netOk;

  return {
    ok: pass, value: {
      page: page.name || '(未命名)',
      comps: comps.length, wires: wires.length, flags: flags.length,
      refs: refs.slice(0, 12), badRef, dup, nets: [...netNames].slice(0, 20),
      defaultNets, netOk, placed
    },
    hint: pass ? 'T2 通过：放置/命名/回读链路可用' : 'T2 未通过：看 badRef / dup / defaultNets 三项'
  };
}
return main();

