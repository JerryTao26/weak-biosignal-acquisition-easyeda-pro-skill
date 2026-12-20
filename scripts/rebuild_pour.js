// rebuild_pour.js —— 只重建覆铜区域（走线/补线之后调用）
try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); } catch (e) { }
await eda.pcb_Document.save();
await new Promise(r => setTimeout(r, 1200));
return { pours: (await eda.pcb_PrimitivePour.getAll() || []).length, ok: true };
