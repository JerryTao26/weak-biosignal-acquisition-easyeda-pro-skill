async function main(){
// 清空所有走线与过孔，从零重布（保留布局、焊盘网络、板框、丝印）
const lines=(await eda.pcb_PrimitiveLine.getAll())||[];
const vias=(await eda.pcb_PrimitiveVia.getAll())||[];
let dl=0,dv=0;
for(const l of lines){ try{ await eda.pcb_PrimitiveLine.delete(l.primitiveId); dl++; }catch(e){} }
for(const v of vias){ try{ await eda.pcb_PrimitiveVia.delete(v.primitiveId); dv++; }catch(e){} }
await eda.pcb_Document.save();
const l2=(await eda.pcb_PrimitiveLine.getAll())||[];
const v2=(await eda.pcb_PrimitiveVia.getAll())||[];
return {deletedLines:dl,deletedVias:dv,remainLines:l2.length,remainVias:v2.length};
}
return main();