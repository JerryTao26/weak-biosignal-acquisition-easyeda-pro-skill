const tab = await eda.dmt_EditorControl.openDocument('<原工程 uuid，见 archive/README.md>');
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 400));
const log = [];
// 1) L1：B5 焊盘 489 -> 左侧 459（同网合并）
await eda.pcb_PrimitiveLine.create('CC2', 1, 459, 1531, 489, 1531, 8, false); log.push('L1 459->489');
// 2) L2：443 过孔 -> 521（接上原有的 489->521 与 521->614）
await eda.pcb_PrimitiveLine.create('CC2', 2, 443, 1531, 521, 1531, 6, false); log.push('L2 443->521');
await eda.pcb_Document.save();
try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); log.push('覆铜已重建'); } catch (e) { log.push('pour fail'); }
await eda.pcb_Document.save();
const items = [];
const walk = n => { if (!n) return; if (Array.isArray(n)) return n.forEach(walk); if (typeof n !== 'object') return; if (n.errorType) { items.push(n); return; } Object.values(n).forEach(walk); };
walk(await eda.pcb_Drc.check(true, false, true));
const cnt = {}; items.forEach(i => cnt[i.errorType] = (cnt[i.errorType] || 0) + 1);
const opens = items.filter(i => /Connection/.test(i.errorType)).map(i => `${i.net}@${Math.round(i.pos.x * 10)},${Math.round(i.pos.y * 10)}`);
return { log, counts: cnt, opens };
