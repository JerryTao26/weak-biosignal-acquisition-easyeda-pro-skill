// connect_isolated.js —— 把每个网络的"小碎块"接到主块上（AI 自布线，非嘉立创自动布线）
// 规则：单层优先(顶层1)，正交 L/Z 走线，宽度 6mil，间距 ≥8mil，板边 ≥20mil
const CL = 6, W = 6, PADR = 12, TOUCH = 4, BOARDM = 20;
const LIMIT_PER_NET = 12;

async function main(){
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r=>setTimeout(r,1000));

const pads=(await eda.pcb_PrimitivePad.getAll())||[];
const lines=(await eda.pcb_PrimitiveLine.getAll())||[];
const vias=(await eda.pcb_PrimitiveVia.getAll())||[];
const board={x0:200,y0:842,x1:3100,y1:2340};

const P=pads.map(p=>({id:p.primitiveId,net:p.net||'',x:p.x,y:p.y,layer:p.layer}));
const V=vias.map(v=>({id:v.primitiveId,net:v.net||'',x:v.x,y:v.y}));
let L=lines.map(l=>({id:l.primitiveId,net:l.net||'',layer:l.layer,x1:l.startX,y1:l.startY,x2:l.endX,y2:l.endY,w:l.lineWidth||6}));
const LIVE=new Set(L.map(l=>l.id));

function segDist(px,py,x1,y1,x2,y2){
  const dx=x2-x1, dy=y2-y1, d2=dx*dx+dy*dy;
  if(d2<1e-9) return Math.hypot(px-x1,py-y1);
  let t=((px-x1)*dx+(py-y1)*dy)/d2; t=Math.max(0,Math.min(1,t));
  return Math.hypot(px-(x1+t*dx), py-(y1+t*dy));
}
function netOfPads(net){return P.filter(p=>p.net===net);}
function netOfLines(net){return L.filter(l=>l.net===net && LIVE.has(l.id));}

// 障碍：其它网络的焊盘/过孔/线段
function padsObs(net){return P.filter(p=>p.net!==net).map(p=>({x:p.x,y:p.y,r:PADR}))
  .concat(V.filter(v=>v.net!==net).map(v=>({x:v.x,y:v.y,r:14})));}
function segsObs(net,layer){return L.filter(l=>l.net!==net && l.layer===layer && LIVE.has(l.id));}

function segOK(x1,y1,x2,y2,net,layer,obs,sobs){
  // 板边
  for(const [x,y] of [[x1,y1],[x2,y2]]){
    if(x<board.x0+BOARDM||x>board.x1-BOARDM||y<board.y0+BOARDM||y>board.y1-BOARDM) return 'out';
  }
  const len=Math.hypot(x2-x1,y2-y1), n=Math.max(2,Math.ceil(len/4));
  for(let i=0;i<=n;i++){
    const x=x1+(x2-x1)*i/n, y=y1+(y2-y1)*i/n;
    for(const o of obs){ if(Math.hypot(x-o.x,y-o.y) < o.r + W/2 + CL) return 'pad'; }
    for(const s of sobs){ if(segDist(x,y,s.x1,s.y1,s.x2,s.y2) < s.w/2 + W/2 + CL) return 'seg'; }
  }
  return '';
}

// 并查集：连通性
function buildNet(net){
  const ps=netOfPads(net), ls=netOfLines(net);
  const nodes=ps.map(p=>({kind:'p',x:p.x,y:p.y,id:p.id,p}))
    .concat(ls.map(l=>({kind:'l',x1:l.x1,y1:l.y1,x2:l.x2,y2:l.y2,id:l.id,l})));
  const par=nodes.map((_,i)=>i);
  const find=i=>{while(par[i]!==i){par[i]=par[par[i]];i=par[i];}return i;};
  const uni=(a,b)=>{a=find(a);b=find(b);if(a!==b)par[b]=a;};
  const touch=(a,b)=>{
    if(a.kind==='p'&&b.kind==='p') return Math.hypot(a.x-b.x,a.y-b.y)<=PADR*2+TOUCH;
    if(a.kind==='p') return segDist(a.x,a.y,b.x1,b.y1,b.x2,b.y2)<=PADR+TOUCH;
    if(b.kind==='p') return segDist(b.x,b.y,a.x1,a.y1,a.x2,a.y2)<=PADR+TOUCH;
    const ends=[[a.x1,a.y1],[a.x2,a.y2]];
    for(const [x,y] of ends){ if(segDist(x,y,b.x1,b.y1,b.x2,b.y2)<=TOUCH) return true; }
    return segDist(b.x1,b.y1,a.x1,a.y1,a.x2,a.y2)<=TOUCH && segDist(b.x2,b.y2,a.x1,a.y1,a.x2,a.y2)<=TOUCH;
  };
  for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++) if(touch(nodes[i],nodes[j])) uni(i,j);
  const grp={};
  nodes.forEach((n,i)=>{const r=find(i);(grp[r]=grp[r]||[]).push(n);});
  return Object.values(grp).sort((a,b)=>b.length-a.length);
}

// 目标点集合（主块上最近的落点）
function nearestOnMain(main,ax,ay){
  let best=null;
  for(const n of main){
    if(n.kind==='p'){
      const d=Math.hypot(ax-n.x,ay-n.y); if(!best||d<best.d) best={d,x:n.x,y:n.y};
    }else{
      const dx=n.x2-n.x1, dy=n.y2-n.y1, d2=dx*dx+dy*dy;
      let t=d2<1e-9?0:((ax-n.x1)*dx+(ay-n.y1)*dy)/d2; t=Math.max(0,Math.min(1,t));
      const x=n.x1+t*dx, y=n.y1+t*dy, d=Math.hypot(ax-x,ay-y);
      if(!best||d<best.d) best={d,x,y};
    }
  }
  return best;
}

function tryPaths(ax,ay,bx,by,net,layer){
  const obs=padsObs(net), sobs=segsObs(net,layer);
  const cands=[];
  // 直连
  cands.push([[ax,ay,bx,by]]);
  // 两个 L
  cands.push([[ax,ay,ax,by],[ax,by,bx,by]]);
  cands.push([[ax,ay,bx,ay],[bx,ay,bx,by]]);
  // 中点 Z
  const mx=(ax+bx)/2, my=(ay+by)/2;
  cands.push([[ax,ay,mx,ay],[mx,ay,mx,by],[mx,by,bx,by]]);
  cands.push([[ax,ay,ax,my],[ax,my,bx,my],[bx,my,bx,by]]);
  // 双拐正交（先横向到 x=bx 再纵向）
  for(const f of [0.25,0.5,0.75]){
    const yy=ay+(by-ay)*f;
    cands.push([[ax,ay,ax,yy],[ax,yy,bx,yy],[bx,yy,bx,by]]);
  }
  for(const f of [0.25,0.5,0.75]){
    const xx=ax+(bx-ax)*f;
    cands.push([[ax,ay,xx,ay],[xx,ay,xx,by],[xx,by,bx,by]]);
  }
  for(const segs of cands){
    let ok=true, why='';
    for(const s of segs){ why=segOK(s[0],s[1],s[2],s[3],net,layer,obs,sobs); if(why){ok=false;break;} }
    if(ok){
      const len=segs.reduce((a,s)=>a+Math.abs(s[2]-s[0])+Math.abs(s[3]-s[1]),0);
      return {segs,len};
    }
  }
  return null;
}

const report=[];
const nets=[...new Set(P.map(p=>p.net))].filter(n=>n&&n!=='');
for(const net of nets){
  let groups=buildNet(net);
  if(groups.length<2) continue;
  let added=0, failed=[];
  for(let guard=0; guard<LIMIT_PER_NET; guard++){
    groups=buildNet(net);
    if(groups.length<2) break;
    const main=groups[0];
    // 从最小碎块里挑一个焊盘/线段端点
    let src=null;
    for(let gi=groups.length-1; gi>=1 && !src; gi--){
      const g=groups[gi];
      const pnode=g.find(n=>n.kind==='p');
      src=pnode?{x:pnode.x,y:pnode.y,kind:'p'}:{x:g[0].x1!==undefined?g[0].x1:0,y:g[0].y1!==undefined?g[0].y1:0,kind:'l'};
      if(!pnode && g[0].kind==='l') src={x:(g[0].x1+g[0].x2)/2,y:(g[0].y1+g[0].y2)/2,kind:'l'};
    }
    if(!src) break;
    const tgt=nearestOnMain(main,src.x,src.y);
    if(!tgt) break;
    let plan=null, layer=1;
    for(const lay of [1,2]){
      const p=tryPaths(src.x,src.y,tgt.x,tgt.y,net,lay);
      if(p){ plan=p; layer=lay; break; }
    }
    if(!plan){ failed.push({from:[Math.round(src.x),Math.round(src.y)],to:[Math.round(tgt.x),Math.round(tgt.y)]}); break; }
    for(const s of plan.segs){
      const len=Math.hypot(s[2]-s[0],s[3]-s[1]); if(len<1) continue;
      const r=await eda.pcb_PrimitiveLine.create(net,layer,s[0],s[1],s[2],s[3],W,false);
      const nid=(r&&(r.primitiveId||r.id))||null;
      if(nid){ L.push({id:nid,net,layer,x1:s[0],y1:s[1],x2:s[2],y2:s[3],w:W}); LIVE.add(nid); }
      added++;
    }
    // 兜底：若创建后仍未连通，防死循环
    const g2=buildNet(net);
    if(g2.length>=groups.length){ failed.push({reason:'no-progress'}); break; }
  }
  report.push({net, groupsBefore:groups.length, added, failed});
}
const after=[];
for(const net of nets){ const g=buildNet(net); if(g.length>=2) after.push({net,groups:g.length}); }
return {added:report.reduce((a,r)=>a+r.added,0), report, stillSplit:after, lines:(await eda.pcb_PrimitiveLine.getAll()).length};
}
return main();
