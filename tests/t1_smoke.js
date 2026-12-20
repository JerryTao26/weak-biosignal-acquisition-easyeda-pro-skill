// t1_smoke.js —— T1 CLI 通路冒烟：验证「能连上、能开图、能读数据」
// 通过判定：projects >= 1、pcbUuid 非空、comps > 0
async function main(){
  const out = { app: 'lceda-pro', session: null, projects: 0, pcbUuid: null, comps: 0, lines: 0, pads: 0, vias: 0 };

  const pcbs = (await eda.dmt_Pcb.getAllPcbsInfo()) || [];
  out.projects = pcbs.length;
  if (!pcbs.length) return { ok: false, reason: '工程里没有 PCB（先新建或打开一个工程）', out };

  const uuid = pcbs[0].uuid;
  out.pcbUuid = uuid;

  const tab = await eda.dmt_EditorControl.openDocument(uuid);
  await eda.dmt_EditorControl.waitForDocumentReady(tab);
  await new Promise(r => setTimeout(r, 1200));

  const comps = (await eda.pcb_PrimitiveComponent.getAll()) || [];
  const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
  const pads  = (await eda.pcb_PrimitivePad.getAll()) || [];
  const vias  = (await eda.pcb_PrimitiveVia.getAll()) || [];

  out.comps = comps.length; out.lines = lines.length; out.pads = pads.length; out.vias = vias.length;

  const pass = out.projects >= 1 && !!out.pcbUuid && out.comps > 0;
  return { ok: pass, value: out, hint: pass ? 'T1 通过：CLI 通路可用' : 'T1 失败：检查 doctor / 工程是否已打开' };
}
return main();