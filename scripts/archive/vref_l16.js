const tab = await eda.dmt_EditorControl.openDocument('<原工程 uuid，见 archive/README.md>');
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r => setTimeout(r, 400));
const log = [];
// 先撤掉刚才那条 y=2085 的 L2 长线（会撞 +3V3 过孔与 GND 过孔）
const lines = (await eda.pcb_PrimitiveLine.getAll()) || [];
for (const l of lines) { if (l.net === 'VREF_BUF' && l.layer === 2 && Math.abs(l.startX - 2110) < 3 && Math.abs(l.endX - 2420) < 3 && Math.abs(l.startY - 2085) < 3) { await eda.pcb_PrimitiveLine.delete(l.primitiveId); log.push('删 L2 长线'); } }
// 改走内层2：L16 从 2110,2085 到 2420,2085，并在 2110,2085 打孔接 L2
await eda.pcb_PrimitiveLine.create('VREF_BUF', 16, 2110, 2085, 2420, 2085, 10, false); log.push('L16 长线');
await eda.pcb_PrimitiveVia.create('VREF_BUF', 2110, 2085, 12, 24, 0, '', null, false); log.push('via 2110,2085');
await eda.pcb_Document.save();
await eda.pcb_PrimitivePour.rebuildAllCopperRegions();
await eda.pcb_Document.save();
const items = [];
const walk = n => { if (!n) return; if (Array.isArray(n)) return n.forEach(walk); if (typeof n !== 'object') return; if (n.errorType) { items.push(n); return; } Object.values(n).forEach(walk); };
walk(await eda.pcb_Drc.check(true, false, true));
const cnt = {}; items.forEach(i => cnt[i.errorType] = (cnt[i.errorType] || 0) + 1);
const opens = items.filter(i => /Connection/.test(i.errorType)).map(i => `${i.net}@${Math.round(i.pos.x * 10)},${Math.round(i.pos.y * 10)}`);
const clr = items.filter(i => /Clearance/.test(i.errorType)).map(i => `${Math.round(i.pos.x*10)},${Math.round(i.pos.y*10)}`).filter((c,i,a)=>a.indexOf(c)===i);
return { log, counts: cnt, opens, clr };
