// ensure_pcb.js —— 把编辑器激活到 PCB 文档（画布 API 的前置条件）
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
try { await eda.dmt_EditorControl.waitForDocumentReady(tab); } catch (e) { }
await new Promise(r => setTimeout(r, 900));
const comps = await eda.pcb_PrimitiveComponent.getAll() || [];
const pours = await eda.pcb_PrimitivePour.getAll() || [];
return { tab, comps: comps.length, pours: pours.length, pcbName: pcbs[0].name };