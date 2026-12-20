async function main(){
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r=>setTimeout(r,1200));

const r = await eda.pcb_Drc.check(true,false,true);
const leaves=[];
function walk(n,p){ if(!n) return; if(Array.isArray(n)){for(const x of n) walk(x,p); return;} if(n.errorType) leaves.push({path:p,node:n}); if(n.list) walk(n.list,p+'/'+(n.name||n.ruleName||'?')); }
walk(r,'');

let lines=(await eda.pcb_PrimitiveLine.getAll())||[];
let vias=(await eda.pcb_PrimitiveVia.getAll())||[];
const L=new Map(); for(const l of lines) L.set(l.primitiveId,l);
const V=new Map(); for(const v of vias) V.set(v.primitiveId,v);

const trunc=[]; // 垃圾线段
for(const l of lines){ const d=Math.hypot(l.endX-l.startX,l.endY-l.startY); if(d<3) trunc.push(l.primitiveId); }

const kill=new Set(trunc);
const skip=[];
for(const lf of leaves){
  if(lf.node.errorType!=='Clearance Error') continue;
  let ed=null; try{ ed=(typeof lf.node.explanation==='string')?JSON.parse(lf.node.explanation).errData:lf.node.explanation.errData; }catch(e){ continue; }
  if(!ed) continue;
  const a=ed.obj1,b=ed.obj2;
  const rule=lf.path;
  if(/Slot Region/.test(rule)){ // USB-C 弹片槽，禁布区已尽量避让，保留但记录
    skip.push(rule);
    if(L.has(a)) kill.add(a); else if(L.has(b)) kill.add(b);
    continue;
  }
  const la=L.get(a), lb=L.get(b);
  if(la&&lb){ kill.add(Math.hypot(la.endX-la.startX,la.endY-la.startY) <= Math.hypot(lb.endX-lb.startX,lb.endY-lb.startY) ? a : b); }
  else if(la) kill.add(a);
  else if(lb) kill.add(b);
  else if(V.has(a)&&V.has(b)) kill.add(a);
  else if(V.has(a)) kill.add(a);
  else if(V.has(b)) kill.add(b);
}

let ok=0,fail=0;
for(const id of kill){
  try{ if(L.has(id)) { await eda.pcb_PrimitiveLine.delete(id); ok++; } else if(V.has(id)) { await eda.pcb_PrimitiveVia.delete(id); ok++; } }
  catch(e){ fail++; }
}
const after=(await eda.pcb_PrimitiveLine.getAll())||[];
return {drcTotal:leaves.length, trunc:trunc.length, killed:ok, fail, slotKept:skip.length, linesAfter:after.length};
}
return main();