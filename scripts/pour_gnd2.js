// pour_gnd2.js —— 清掉旧覆铜，按当前板框重建顶层/底层 GND 覆铜
const polys = await eda.pcb_PrimitivePolyline.getAll() || [];
let B = null;
for (const pl of polys) { const g = Array.isArray(pl.polygon) ? pl.polygon : (pl.polygon && pl.polygon.polygon); if (g && g[0]==='R' && pl.layer===11) { const [,x,y,w,h]=g; B={x0:x,x1:x+w,y0:y-h,y1:y}; break; } }
const old = await eda.pcb_PrimitivePour.getAll() || [];
let del = 0;
for (const o of old) { try { await eda.pcb_PrimitivePour.delete(o.primitiveId); del++; } catch (e) {} }
const M = 25, res = { deleted: del, board: B, made: [] };
for (const layer of [1, 2]) {
  const poly = eda.pcb_MathPolygon.createPolygon(['R', B.x0+M, B.y1-M, (B.x1-B.x0)-2*M, (B.y1-B.y0)-2*M, 0, 0]);
  try { const pf = await eda.pcb_PrimitivePour.create('GND', layer, poly, 'solid', false, layer===1?'GND_TOP':'GND_BOT', 0, 10, false); res.made.push({ layer, id: pf && pf.getState_PrimitiveId ? pf.getState_PrimitiveId() : null }); }
  catch (e) { res.made.push({ layer, err: String(e && e.message || e) }); }
}
try { await eda.pcb_PrimitivePour.rebuildAllCopperRegions(); res.rebuild = 'ok'; } catch (e) { res.rebuild = String(e && e.message || e); }
await eda.pcb_Document.save();
await new Promise(r => setTimeout(r, 1200));
res.after = (await eda.pcb_PrimitivePour.getAll() || []).length;
return res;
