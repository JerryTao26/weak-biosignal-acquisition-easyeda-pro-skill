async function main(){
// 按距离去重：同网络内任意两个孔中心距 < 6mil 视为重复（DRC 也是这么判的）
const vias=(await eda.pcb_PrimitiveVia.getAll())||[];
const kept=[], del=[];
for(const v of vias){
  const dup = kept.some(k => k.net===v.net && Math.hypot(k.x-v.x, k.y-v.y) < 6);
  if(dup) del.push(v); else kept.push(v);
}
let done=0;
for(const v of del){ try{ await eda.pcb_PrimitiveVia.delete(v.primitiveId); done++; }catch(e){} }
await eda.pcb_Document.save();
const left=((await eda.pcb_PrimitiveVia.getAll())||[]).length;
let minD=1e9, pair=null;
for(let i=0;i<kept.length;i++)for(let j=i+1;j<kept.length;j++){
  const d=Math.hypot(kept[i].x-kept[j].x, kept[i].y-kept[j].y);
  if(d<minD){minD=d;pair=[kept[i].x,kept[i].y,kept[j].x,kept[j].y];}
}
return {before:vias.length, dupDeleted:done, after:left, minGap:Math.round(minD*10)/10, pair};
}
return main();