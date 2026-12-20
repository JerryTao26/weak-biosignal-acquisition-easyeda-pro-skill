// 建一个小覆铜，探查其字段与可调间距入口，然后清掉
const out = {};
const poly = eda.pcb_MathPolygon.createPolygon(['R', 1000, 1200, 400, 300, 0, 0]);
const pour = await eda.pcb_PrimitivePour.create('GND', 1, poly, 'solid', false, 'TMP_PROBE', 1, 10, false);
out.created = !!pour;
out.createRetType = typeof pour;
if (pour) {
  out.keys = Object.keys(pour);
  out.sample = JSON.parse(JSON.stringify(pour, (k, v) => (typeof v === 'bigint' ? String(v) : v)));
  const proto = Object.getPrototypeOf(pour);
  out.methods = proto ? Object.getOwnPropertyNames(proto) : [];
  try {
    for (const m of ['getCopperRegion', 'rebuildCopperRegion']) {
      if (typeof pour[m] === 'function') {
        const r = await pour[m]();
        out['region_' + m] = r ? { keys: Object.keys(r), sample: JSON.parse(JSON.stringify(r, (k, v) => (typeof v === 'bigint' ? String(v) : v))).slice(0, 900) } : 'null';
      }
    }
  } catch (e) { out.regionErr = String(e && e.message || e); }
}
await eda.pcb_Document.save();
await new Promise(r => setTimeout(r, 300));
// 清掉
let del = { fill: 0, region: 0, poured: 0, pour: 0 };
for (const n of ['pcb_PrimitiveFill', 'pcb_PrimitiveRegion', 'pcb_PrimitivePoured', 'pcb_PrimitivePour']) {
  try {
    const all = await eda[n].getAll() || [];
    for (const it of all) { try { await eda[n].delete(it.primitiveId || it.id); del[n.replace('pcb_Primitive', '').toLowerCase()]++; } catch (e) { } }
  } catch (e) { }
}
await eda.pcb_Document.save();
out.deleted = del;
return out;