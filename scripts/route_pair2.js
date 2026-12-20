// route_pair2.js —— 局部 A*（双面+过孔，狗骨式过孔），带落铜前的严格几何复检
const GRID=5, CL=6, BOARDM=20, VIA_HOLE=12, VIA_DIA=24;
const VIA_COST=45, BEND_COST=6, LAYER_SW=2, WIN=360, MAXPASS=60;
const TRK_CL=6;                 // 线-线/线-焊盘最小间距
const PAD_VIA_CL=18;            // 孔-焊盘(异网)
const TRK_VIA_CL=12+3+CL;       // 12(孔径半径)+3(半线宽)+CL
const VIA_VIA_CL=12+12+CL;

async function main(){
const pcbs=await eda.dmt_Pcb.getAllPcbsInfo();
const tab=await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r=>setTimeout(r,1000));

const pads=(await eda.pcb_PrimitivePad.getAll())||[];
const lines=(await eda.pcb_PrimitiveLine.getAll())||[];
const vias=(await eda.pcb_PrimitiveVia.getAll())||[];
const board={x0:200,y0:842,x1:3100,y1:2340};

const P=pads.map(p=>{
  let sh=['RECT',20,20,0];
  try{const s=p.getState_Pad(); if(Array.isArray(s)&&s.length>=3) sh=s;}catch(e){}
  const shape=String(sh[0]||'RECT').toUpperCase();
  const w=Number(sh[1])||20,h=Number(sh[2])||20,rnd=(shape==='ELLIPSE'||shape==='CIRCLE');
  return {id:p.primitiveId,net:p.net||'',x:p.x,y:p.y,hw:rnd?w/2:w/2,hh:rnd?w/2:h/2,rot:(p.rotation||0)*Math.PI/180,rnd};
});
const V=vias.map(v=>({id:v.primitiveId,net:v.net||'',x:v.x,y:v.y,r:12}));
const L=lines.map(l=>({id:l.primitiveId,net:l.net||'',layer:l.layer,x1:l.startX,y1:l.startY,x2:l.endX,y2:l.endY,w:l.lineWidth||6}));

function ptRect(px,py,p){
  const dx0=px-p.x,dy0=py-p.y,c=Math.cos(-p.rot),s=Math.sin(-p.rot);
  const lx=dx0*c-dy0*s, ly=dx0*s+dy0*c;
  if(p.rnd) return Math.max(0,Math.hypot(lx,ly)-p.hw);
  return Math.hypot(Math.max(0,Math.abs(lx)-p.hw),Math.max(0,Math.abs(ly)-p.hh));
}
function segDist(px,py,x1,y1,x2,y2){
  const dx=x2-x1,dy=y2-y1,d2=dx*dx+dy*dy;
  if(d2<1e-9) return Math.hypot(px-x1,py-y1);
  let t=((px-x1)*dx+(py-y1)*dy)/d2; t=Math.max(0,Math.min(1,t));
  return Math.hypot(px-(x1+t*dx),py-(y1+t*dy));
}
function buildNet(net,extraL,extraV){
  const ps=P.filter(p=>p.net===net), ls=L.filter(l=>l.net===net).concat(extraL||[]);
  const nodes=ps.map(p=>({kind:'p',x:p.x,y:p.y,p})).concat(ls.map(l=>({kind:'l',x1:l.x1,y1:l.y1,x2:l.x2,y2:l.y2,l})));
  const par=nodes.map((_,i)=>i);
  const find=i=>{while(par[i]!==i){par[i]=par[par[i]];i=par[i];}return i;};
  const uni=(a,b)=>{a=find(a);b=find(b);if(a!==b)par[b]=a;};
  const tp=(p,l)=>segDist(p.x,p.y,l.x1,l.y1,l.x2,l.y2)<=Math.max(p.hw,p.hh)+4;
  const touch=(a,b)=>{
    if(a.kind==='p'&&b.kind==='p') return Math.hypot(a.x-b.x,a.y-b.y)<=Math.max(a.p.hw,a.p.hh)+Math.max(b.p.hw,b.p.hh)+4;
    if(a.kind==='p') return tp(a.p,b); if(b.kind==='p') return tp(b.p,a);
    return segDist(a.x1,a.y1,b.x1,b.y1,b.x2,b.y2)<=4||segDist(a.x2,a.y2,b.x1,b.y1,b.x2,b.y2)<=4
      ||segDist(b.x1,b.y1,a.x1,a.y1,a.x2,a.y2)<=4||segDist(b.x2,b.y2,a.x1,a.y1,a.x2,a.y2)<=4;
  };
  for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++) if(touch(nodes[i],nodes[j])) uni(i,j);
  const g={}; nodes.forEach((n,i)=>{const r=find(i);(g[r]=g[r]||[]).push(n);});
  return Object.values(g).sort((a,b)=>b.length-a.length);
}

const WIDTH={'+5V':16,'+3V3':16,'GND':14,'VREF':10,'VREF_BUF':10,'EEG_IN':10,'EEG_REF':10};

function validSeg(s,net){
  const hw=(WIDTH[net]||6)/2;
  const len=Math.hypot(s.x2-s.x1,s.y2-s.y1), n=Math.max(2,Math.ceil(len/3));
  for(let i=0;i<=n;i++){
    const x=s.x1+(s.x2-s.x1)*i/n, y=s.y1+(s.y2-s.y1)*i/n;
    if(x<board.x0+BOARDM||x>board.x1-BOARDM||y<board.y0+BOARDM||y>board.y1-BOARDM) return 'out';
    for(const p of P){ if(p.net===net) continue; if(ptRect(x,y,p) < hw+TRK_CL) return 'pad'; }
    for(const v of V){ if(v.net===net) continue; if(Math.hypot(x-v.x,y-v.y) < v.r+hw+TRK_CL) return 'via'; }
    for(const t of L){ if(t.net===net||t.layer!==s.layer) continue; if(segDist(x,y,t.x1,t.y1,t.x2,t.y2) < t.w/2+hw+TRK_CL) return 'trk'; }
  }
  return '';
}
function validVia(v,net){
  const len=0;
  if(v.x<board.x0+BOARDM||v.x>board.x1-BOARDM||v.y<board.y0+BOARDM||v.y>board.y1-BOARDM) return 'out';
  for(const p of P){ if(p.net===net) continue; if(ptRect(v.x,v.y,p) < 12+PAD_VIA_CL) return 'pad'; }
  for(const o of V){ if(o.net===net) continue; if(Math.hypot(v.x-o.x,v.y-o.y) < VIA_VIA_CL) return 'via'; }
  for(const t of L){ if(t.net===net) continue; if(segDist(v.x,v.y,t.x1,t.y1,t.x2,t.y2) < t.w/2+12+3+CL) return 'trk'; }
  return '';
}

function astar(net,sx,sy,tx,ty){
  const x0=Math.max(board.x0+BOARDM, Math.min(sx,tx)-WIN), x1=Math.min(board.x1-BOARDM, Math.max(sx,tx)+WIN);
  const y0=Math.max(board.y0+BOARDM, Math.min(sy,ty)-WIN), y1=Math.min(board.y1-BOARDM, Math.max(sy,ty)+WIN);
  const NX=Math.floor((x1-x0)/GRID)+1, NY=Math.floor((y1-y0)/GRID)+1, NL=2;
  const idx=(i,j,l)=>((l*NY+j)*NX+i);
  const cx=i=>x0+i*GRID, cy=j=>y0+j*GRID;
  const hw=(WIDTH[net]||6)/2;

  const blocked=new Uint8Array(NX*NY*NL);
  const viaBad=new Uint8Array(NX*NY);
  const paint=(px,py,w,h,rad,mark,markVia)=>{};
  for(const p of P){
    if(p.net===net) continue;
    const R=Math.max(p.hw,p.hh);
    const i0=Math.max(0,Math.floor((p.x-R-30-x0)/GRID)), i1=Math.min(NX-1,Math.ceil((p.x+R+30-x0)/GRID));
    const j0=Math.max(0,Math.floor((p.y-R-30-y0)/GRID)), j1=Math.min(NY-1,Math.ceil((p.y+R+30-y0)/GRID));
    for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){
      const d=ptRect(cx(i),cy(j),p);
      if(d < hw+TRK_CL){ blocked[idx(i,j,0)]=1; blocked[idx(i,j,1)]=1; }
      if(d < 12+PAD_VIA_CL) viaBad[i+j*NX]=1;
    }
  }
  for(const v of V){
    if(v.net===net) continue;
    const i0=Math.max(0,Math.floor((v.x-60-x0)/GRID)), i1=Math.min(NX-1,Math.ceil((v.x+60-x0)/GRID));
    const j0=Math.max(0,Math.floor((v.y-60-y0)/GRID)), j1=Math.min(NY-1,Math.ceil((v.y+60-y0)/GRID));
    for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){
      const d=Math.hypot(cx(i)-v.x,cy(j)-v.y);
      if(d < v.r+hw+TRK_CL){ blocked[idx(i,j,0)]=1; blocked[idx(i,j,1)]=1; }
      if(d < VIA_VIA_CL) viaBad[i+j*NX]=1;
    }
  }
  for(const s of L){
    if(s.net===net) continue;
    const pad=s.w/2+hw+TRK_CL+6;
    const i0=Math.max(0,Math.floor((Math.min(s.x1,s.x2)-pad-x0)/GRID)), i1=Math.min(NX-1,Math.ceil((Math.max(s.x1,s.x2)+pad-x0)/GRID));
    const j0=Math.max(0,Math.floor((Math.min(s.y1,s.y2)-pad-y0)/GRID)), j1=Math.min(NY-1,Math.ceil((Math.max(s.y1,s.y2)+pad-y0)/GRID));
    const li=s.layer===2?1:0;
    for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){
      if(segDist(cx(i),cy(j),s.x1,s.y1,s.x2,s.y2) < pad) blocked[idx(i,j,li)]=1;
    }
  }
  const openAround=(px,py,rad)=>{
    const i0=Math.max(0,Math.floor((px-rad-x0)/GRID)), i1=Math.min(NX-1,Math.ceil((px+rad-x0)/GRID));
    const j0=Math.max(0,Math.floor((py-rad-y0)/GRID)), j1=Math.min(NY-1,Math.ceil((py+rad-y0)/GRID));
    for(let i=i0;i<=i1;i++)for(let j=j0;j<=j1;j++){ if(Math.hypot(cx(i)-px,cy(j)-py)<=rad){ for(let l=0;l<2;l++) blocked[idx(i,j,l)]=0; } }
  };
  openAround(sx,sy,16); openAround(tx,ty,16);

  const si=Math.round((sx-x0)/GRID), sj=Math.round((sy-y0)/GRID);
  const ti=Math.round((tx-x0)/GRID), tj=Math.round((ty-y0)/GRID);
  if([si,sj,ti,tj].some(v=>v<0)) return null;

  const dist=new Float64Array(NX*NY*NL).fill(Infinity);
  const prev=new Int32Array(NX*NY*NL).fill(-1);
  const heap=[];
  const push=(c,n)=>{heap.push([c,n]);let k=heap.length-1;while(k>0){const p=(k-1)>>1;if(heap[p][0]<=heap[k][0])break;[heap[p],heap[k]]=[heap[k],heap[p]];k=p;}};
  const pop=()=>{const t=heap[0],last=heap.pop();if(heap.length){heap[0]=last;let k=0;for(;;){let a=2*k+1,b=2*k+2,m=k;if(a<heap.length&&heap[a][0]<heap[m][0])m=a;if(b<heap.length&&heap[b][0]<heap[m][0])m=b;if(m===k)break;[heap[m],heap[k]]=[heap[k],heap[m]];k=m;}}return t;};
  const hh=(i,j)=>Math.abs(i-ti)+Math.abs(j-tj);
  const sNode=idx(si,sj,0); dist[sNode]=0; push(hh(si,sj),sNode);
  const dirs=[[1,0],[-1,0],[0,1],[0,-1]];
  let goal=-1, guard=0;
  while(heap.length && guard++<500000){
    const [f,node]=pop();
    if(f>dist[node]+hh(Math.floor((node%(NX*NY))%NX),Math.floor((node%(NX*NY))/NX))+1e-6) continue;
    const l=Math.floor(node/(NX*NY)), rem=node%(NX*NY), j=Math.floor(rem/NX), i=rem%NX;
    if(i===ti&&j===tj){ goal=node; break; }
    for(const [di,dj] of dirs){
      const ni=i+di,nj=j+dj;
      if(ni<0||nj<0||ni>=NX||nj>=NY) continue;
      const nn=idx(ni,nj,l);
      if(blocked[nn]) continue;
      let add=0;
      if(l===0? dj!==0 : di!==0) add=LAYER_SW;
      const pv=prev[node];
      if(pv>=0){ const pl=Math.floor(pv/(NX*NY)), prem=pv%(NX*NY), pj=Math.floor(prem/NX), pi=prem%NX;
        if(pl===l && ((ni-pi)!==(i-pi) || (nj-pj)!==(j-pj))) add+=BEND_COST; }
      const nd=dist[node]+1+add;
      if(nd<dist[nn]-1e-9){ dist[nn]=nd; prev[nn]=node; push(nd+hh(ni,nj),nn); }
    }
    const ov=idx(i,j,l===0?1:0);
    if(!viaBad[i+j*NX] && !blocked[ov] && dist[node]+VIA_COST<dist[ov]-1e-9){
      dist[ov]=dist[node]+VIA_COST; prev[ov]=node; push(dist[ov]+hh(i,j),ov);
    }
  }
  if(goal<0) return null;
  const pts=[]; let cur=goal;
  while(cur>=0){ const l=Math.floor(cur/(NX*NY)), rem=cur%(NX*NY), j=Math.floor(rem/NX), i=rem%NX; pts.push({x:cx(i),y:cy(j),l}); cur=prev[cur]; }
  pts.reverse();
  const segs=[], vlist=[];
  let a=pts[0];
  for(let k=1;k<pts.length;k++){
    const b=pts[k];
    if(b.l!==a.l){ vlist.push({x:b.x,y:b.y}); a={x:b.x,y:b.y,l:b.l}; continue; }
    if(Math.hypot(b.x-a.x,b.y-a.y)>0){
      segs.push({layer:a.l+1,x1:a.x,y1:a.y,x2:b.x,y2:b.y}); a=b;
    }
  }
  // 合并同向共线段
  const out=[];
  for(const s of segs){
    const last=out[out.length-1];
    if(last && last.layer===s.layer){
      const d1x=s.x1-last.x2, d1y=s.y1-last.y2;
      if(Math.abs(d1x)<0.6&&Math.abs(d1y)<0.6){
        const v1x=last.x2-last.x1, v1y=last.y2-last.y1, v2x=s.x2-s.x1, v2y=s.y2-s.y1;
        if((v1x===0)=== (v2x===0) && (v1y===0)===(v2y===0)){ last.x2=s.x2; last.y2=s.y2; continue; }
      }
    }
    out.push({...s});
  }
  return {segs:out, vias:vlist};
}

const netPads=new Map();
for(const p of P){ if(!p.net) continue; if(!netPads.has(p.net)) netPads.set(p.net,[]); netPads.get(p.net).push(p); }

const report=[];
for(const [net,ps] of netPads){
  if(ps.length<2||net.startsWith('NC_')) continue;
  let added=0, fail=[];
  for(let pass=0;pass<MAXPASS;pass++){
    const groups=buildNet(net);
    if(groups.length<2) break;
    const main=groups[0];
    let src=null;
    for(let gi=groups.length-1; gi>=1 && !src; gi--){
      const pn=groups[gi].find(n=>n.kind==='p');
      if(pn) src={x:pn.p.x,y:pn.p.y};
      else src={x:(groups[gi][0].x1+groups[gi][0].x2)/2,y:(groups[gi][0].y1+groups[gi][0].y2)/2};
    }
    let best=null;
    for(const n of main){
      if(n.kind==='p'){ const d=Math.hypot(src.x-n.p.x,src.y-n.p.y); if(!best||d<best.d) best={d,x:n.p.x,y:n.p.y}; }
      else { const dx=n.x2-n.x1, dy=n.y2-n.y1, d2=dx*dx+dy*dy; let t=d2<1e-9?0:((src.x-n.x1)*dx+(src.y-n.y1)*dy)/d2; t=Math.max(0,Math.min(1,t));
        const x=n.x1+t*dx,y=n.y1+t*dy,d=Math.hypot(src.x-x,src.y-y); if(!best||d<best.d) best={d,x,y}; }
    }
    if(!best) break;
    const plan=astar(net,src.x,src.y,best.x,best.y);
    if(!plan){ fail.push({from:[Math.round(src.x),Math.round(src.y)],to:[Math.round(best.x),Math.round(best.y)],why:'no-path'}); break; }
    const bad=plan.segs.map(s=>validSeg(s,net)).find(Boolean);
    const badV=plan.vias.map(v=>validVia(v,net)).find(Boolean);
    if(bad||badV){ fail.push({from:[Math.round(src.x),Math.round(src.y)],to:[Math.round(best.x),Math.round(best.y)],why:'geom:'+(bad||badV)}); break; }
    const w=WIDTH[net]||6;
    for(const s of plan.segs){
      const r=await eda.pcb_PrimitiveLine.create(net,s.layer,s.x1,s.y1,s.x2,s.y2,w,false);
      const nid=(r&&(r.primitiveId||r.id))||null;
      if(nid) L.push({id:nid,net,layer:s.layer,x1:s.x1,y1:s.y1,x2:s.x2,y2:s.y2,w});
    }
    for(const v of plan.vias){
      const r=await eda.pcb_PrimitiveVia.create(net,v.x,v.y,VIA_HOLE,VIA_DIA,0,'',null,false);
      const nid=(r&&(r.primitiveId||r.id))||null;
      if(nid) V.push({id:nid,net,x:v.x,y:v.y,r:12});
    }
    added+=plan.segs.length+plan.vias.length;
    const g2=buildNet(net);
    if(g2.length>=groups.length) break;
  }
  if(added||fail.length) report.push({net,added,fail});
}
const stillSplit=[];
for(const [net,ps] of netPads){ if(ps.length<2) continue; const g=buildNet(net); if(g.length>=2) stillSplit.push({net,groups:g.length}); }
return {added:report.reduce((a,r)=>a+r.added,0), report:report.filter(r=>r.fail.length), stillSplit,
  lines:(await eda.pcb_PrimitiveLine.getAll()).length, vias:(await eda.pcb_PrimitiveVia.getAll()).length};
}
return main();