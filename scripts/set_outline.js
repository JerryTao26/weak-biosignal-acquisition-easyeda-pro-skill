// set_outline.js —— 直接把板框设成指定矩形（层 11），用于"先给足空间再布局"
const W = 2800, H = 1900, X = 30, Y1 = 2100;   // x: 30~3630, y: 290~2890
const polys = await eda.pcb_PrimitivePolyline.getAll() || [];
let del = 0;
for (const pl of polys) {
  const g = Array.isArray(pl.polygon) ? pl.polygon : (pl.polygon && pl.polygon.polygon);
  if (g && g[0] === 'R' && pl.layer === 11) { try { await eda.pcb_PrimitivePolyline.delete(pl.primitiveId); del++; } catch (e) { } }
}
// 多轮删净
for (let r = 0; r < 3; r++) {
  const left = (await eda.pcb_PrimitivePolyline.getAll() || []).filter(pl => {
    const g = Array.isArray(pl.polygon) ? pl.polygon : (pl.polygon && pl.polygon.polygon);
    return g && g[0] === 'R' && pl.layer === 11;
  });
  if (!left.length) break;
  for (const pl of left) { try { await eda.pcb_PrimitivePolyline.delete(pl.primitiveId); del++; } catch (e) { } }
}
const poly = await eda.pcb_MathPolygon.createPolygon(['R', X, Y1, W, H, 0, 0]);
const made = await eda.pcb_PrimitivePolyline.create('', 11, poly, 10, false);
await eda.pcb_Document.save();
return { deleted: del, created: !!made, outline: ['R', X, Y1, W, H] };