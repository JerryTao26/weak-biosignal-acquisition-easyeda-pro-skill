// connect_isolated.js v2 —— 矩形焊盘真实几何 + AI 正交/逃逸走线补齐碎网
// 规则：顶层优先，宽 6mil，间距 6mil，板边 20mil，焊盘按 getState_Pad 真实轮廓参与间距判定
const CL = 6, W = 6, TOUCH = 4, BOARDM = 20, MAXNET = 14;

async function main(){
const pcbs = await eda.dmt_Pcb.getAllPcbsInfo();
const tab = await eda.dmt_EditorControl.openDocument(pcbs[0].uuid);
await eda.dmt_EditorControl.waitForDocumentReady(tab);
await new Promise(r=>setTimeout(r,1000));

const pads=(await eda.pcb_PrimitivePad.getAll())||[];
const lines=(await eda.pcb_PrimitiveLine.getAll())||[];
const vias=(await eda.pcb_PrimitiveVia.getAll())||[];
const board={x0:200,y0:842,x1:3100,y1:2340};

const P=pads.map(p=>{
  let sh=[ 'RECT',20,20,0 ];
  try{ const s=p.getState_Pad(); if(Array.isArray(s)&&s.length>=3) sh=s; }catch(e){}
  const shape=String(sh[0]||'RECT').toUpperCase();
  const w=Number(sh[1])||20, h=Number(sh[2])||20;
  const rot=(p.rotation||0)*Math.PI/180;
  return {id:p.primitiveId,net:p.net||'',x:p.x,y:p.y,layer:p.layer,shape,hw:(shape==='ELLIPSE'||shape==='CIRCLE')?w/2:w/2,hh:(shape==='ELLIPSE'||shape==='CIRCLE')?w/2:h/2,rot,round:(shape==='ELLIPSE'||shape==='CIRCLE')};
});
const V=vias.map(v=>({id:v.primitiveId,net:v.net||'',x:v.x,y:v.y,r:12}));
let L=lines.map(l=>({id:l.primitiveId,net:l.net||'',layer:l.layer,x1:l.startX,y1:l.startY,x2:l.endX,y2:l.endY,w:l.lineWidth||6}));
const LIVE=new Set(L.map(l=>l.id));

function ptRect(px,py,p){
  const dx0=px-p.x, dy0=py-p.y, c=Math.cos(-p.rot), s=Math.sin(-p.rot);
  const lx=dx0*c-dy0*s, ly=dx0*s+dy0*c;
  if(p.round) return Math.max(0,Math.hypot(lx,ly)-p.hw);
  const dx=Math.max(0,Math.abs(lx)-p.hw), dy=Math.max(0,Math.abs(ly)-p.hh);
  return Math.hypot(dx,dy);
}
function segDist(px,py,x1,y1,x2,y2){
  const dx=x2-x1, dy=y2-y1, d2=dx*dx+dy*dy;
  if(d2<1e-9) return Math.hypot(px-x1,py-y1);
  let t=((px-x1)*dx+(py-y1)*dy)/d2; t=Math.max(0,Math.min(1,t));
  return Math.hypot(px-(x1+t*dx),py-(y1+t*dy));
}
const segsObs=(net,layer)=>L.filter(l=>l.net!==net&&l.layer===layer&&LIVE.has(l.id));
const padsObs=net=>P.filter(p=>p.net!==net).concat(V.filter(v=>v.net!==net));

function segOK(x1,y1,x2,y2,net,layer){
  for(const [x,y] of [[x1,y1],[x2,y2]]){
    if(x<board.x0+BOARDM||x>board.x1-BOARDM||y<board.y0+BOARDM||y>board.y1-BOARDM) return 'out';
  }
  const len=Math.hypot(x2-x1,y2-y1), n=Math.max(2,Math.ceil(len/3));
  const obs=padsObs(net), sobs=segsObs(net,layer);
  for(let i=0;i<=n;i++){
    const x=x1+(x2-x1)*i/n, y=y1+(y2-y1)*i/n;
    for(const o of obs){
      const d=o.round? Math.max(0,Math.hypot(x-o.x,y-o.y)-o.r): ptRect(x,y,o);
      if(d < W/2 + CL) return 'pad';
    }
    for(const s of sobs){ if(segDist(x,y,s.x1,s.y1,s.x2,s.y2) < s.w/2 + W/2 + CL) return 'seg'; }
  }
  return '';
}

function buildNet(net){
  const ps=P.filter(p=>p.net===net), ls=L.filter(l=>l.net===net&&LIVE.has(l.id));
  const nodes=ps.map(p=>({kind:'p',x:p.x,y:p.y,id:p.id,p}))
    .concat(ls.map(l=>({kind:'l',x1:l.x1,y1:l.y1,x2:l.x2,y2:l.y2,id:l.id,l})));
  const par=nodes.map((_,i)=>i);
  const find=i=>{while(par[i]!==i){par[i]=par[par[i]];i=par[i];}return i;};
  const uni=(a,b)=>{a=find(a);b=find(b);if(a!==b)par[b]=a;};
  const touchP=(p,l)=>segDist(p.x,p.y,l.x1,l.y1,l.x2,l.y2)<=p.hw+TOUCH;
  const touch=(a,b)=>{
    if(a.kind==='p'&&b.kind==='p') return Math.hypot(a.x-b.x,a.y-b.y) <= Math.max(a.p.hw,a.p.hh)+Math.max(b.p.hw,b.p.hh)+TOUCH;
    if(a.kind==='p') return touchP(a.p,b);
    if(b.kind==='p') return touchP(b.p,a);
    return segDist(a.x1,a.y1,b.x1,b.y1,b.x2,b.y2)<=TOUCH || segDist(a.x2,a.y2,b.x1,b.y1,b.x2,b.y2)<=TOUCH
        || segDist(b.x1,b.y1,a.x1,a.y1,a.x2,a.y2)<=TOUCH || segDist(b.x2,b.y2,a.x1,a.y1,a.x2,a.y2)<=TOUCH;
  };
  for(let i=0;i<nodes.length;i++)for(let j=i+1;j<nodes.length;j++) if(touch(nodes[i],nodes[j])) uni(i,j);
  const g={}; nodes.forEach((n,i)=>{const r=find(i);(g[r]=g[r]||[]).push(n);});
  return Object.values(g).sort((a,b)=>b.length-a.length);
}

function nearestOnMain(main,ax,ay){
  let best=null;
  for(const n of main){
    if(n.kind==='p'){ const d=Math.hypot(ax-n.p.x,ay-n.p.y); if(!best||d<best.d) best={d,x:n.p.x,y:n.p.y}; }
    else{
      const dx=n.x2-n.x1, dy=n.y2-n.y1, d2=dx*dx+dy*dy;
      let t=d2<1e-9?0:((ax-n.x1)*dx+(ay-n.y1)*dy)/d2; t=Math.max(0,Math.min(1,t));
      const x=n.x1+t*dx, y=n.y1+t*dy, d=Math.hypot(ax-x,ay-y);
      if(!best||d<best.d) best={d,x,y};
    }
  }
  return best;
}

// 候选路径：先做逃逸段，再 L/Z
function tryPaths(ax,ay,bx,by,net,layer,ext){
  const cands=[];
  const stubs=[[ext,0],[-ext,0],[0,ext],[0,-ext]];
  const add=(polys)=>{ for(const poly of polys) cands.push(poly); };
  const route=(sx,sy)=>{
    add([[[sx,sy,bx,by]], [[sx,sy,sx,by],[sx,by,bx,by]], [[sx,sy,bx,sy],[bx,sy,bx,by]]]);
    const mx=(sx+bx)/2, my=(sy+by)/2;
    add([[[sx,sy,mx,sy],[mx,sy,mx,by],[mx,by,bx,by]],
         [[sx,sy,sx,my],[sx,my,bx,my],[bx,my,bx,by]]]);
    for(const f of [0.3,0.5,0.7]){
      const yy=sy+(by-sy)*f, xx=sx+(bx-sx)*f;
      add([[[sx,sy,sx,yy],[sx,yy,bx,yy],[bx,yy,bx,by]],
           [[sx,sy,xx,sy],[xx,sy,xx,by],[xx,by,bx,by]]]);
    }
  };
  for(const [dx,dy] of stubs){
    const sx=ax+dx, sy=ay+dy;
    if(Math.abs(dx)+Math.abs(dy)>0){
      if(segOK(ax,ay,sx,sy,net,layer)!=='') continue;
      const base=[[ax,ay,sx,sy]];
      const before=cands.length;
      route(sx,sy);
      for(let i=before;i<cands.length;i++) cands[i]=base.concat(cands[i]);
    } else route(ax,ay);
  }
  for(const segs of cands){
    let ok=true;
    for(const s of segs){ if(segOK(s[0],s[1],s[2],s[3],net,layer)!==''){ ok=false; break; } }
    if(ok) return {segs,len:segs.reduce((a,s)=>a+Math.abs(s[2]-s[0])+Math.abs(s[3]-s[1]),0)};
  }
  return null;
}

const report=[];
const nets=[...new Set(P.map(p=>p.net))].filter(n=>n&&n!=='');
for(const net of nets){
  let added=0, fails=[];
  const g0=buildNet(net); if(g0.length<2) continue;
  for(let guard=0; guard<MAXNET; guard++){
    const groups=buildNet(net);
    if(groups.length<2) break;
    const main=groups[0];
    let src=null, srcPad=null;
    for(let gi=groups.length-1; gi>=1 && !src; gi--){
      const g=groups[gi];
      const pn=g.find(n=>n.kind==='p');
      if(pn){ src={x:pn.p.x,y:pn.p.y}; srcPad=pn.p; }
      else if(g[0].kind==='l'){ src={x:(g[0].x1+g[0].x2)/2,y:(g[0].y1+g[0].y2)/2}; }
    }
    if(!src) break;
    const tgt=nearestOnMain(main,src.x,src.y);
    if(!tgt) break;
    let plan=null, layer=1;
    for(const lay of [1,2]){
      plan=tryPaths(src.x,src.y,tgt.x,tgt.y,net,lay,Math.round((srcPad?Math.max(srcPad.hw,srcPad.hh):10)+6));
      if(plan){ layer=lay; break; }
    }
    if(!plan){ fails.push({from:[Math.round(src.x),Math.round(src.y)],to:[Math.round(tgt.x),Math.round(tgt.y)],why:'no-path'}); break; }
    for(const s of plan.segs){
      if(Math.hypot(s[2]-s[0],s[3]-s[1])<1) continue;
      const r=await eda.pcb_PrimitiveLine.create(net,layer,s[0],s[1],s[2],s[3],W,false);
      const nid=(r&&(r.primitiveId||r.id))||null;
      if(nid){ L.push({id:nid,net,layer,x1:s[0],y1:s[1],x2:s[2],y2:s[3],w:W}); LIVE.add(nid); }
      added++;
    }
    const g2=buildNet(net);
    if(g2.length>=groups.length){ fails.push({why:'stuck'}); break; }
  }
  report.push({net,added,fails});
}
const stillSplit=[];
for(const net of nets){ const g=buildNet(net); if(g.length>=2) stillSplit.push({net,groups:g.length}); }
return {added:report.reduce((a,r)=>a+r.added,0), failures:report.filter(r=>r.fails.length), stillSplit, lines:(await eda.pcb_PrimitiveLine.getAll()).length};
}
return main();