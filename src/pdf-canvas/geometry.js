/* Deterministic canvas geometry. Coordinates are page millimetres, angles radians.
 * No DOM or PDF dependency: the same calculations run in the UI and workers. */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.COLiteGeometry = factory();
})(typeof globalThis === 'object' ? globalThis : this, function() {
  'use strict';
  const EPS = 1e-7;
  function corners(r) {
    const c = Math.cos(r.rotation || 0), s = Math.sin(r.rotation || 0);
    return [[0,0],[r.width,0],[r.width,r.height],[0,r.height]].map(([x,y]) => ({
      x:r.x+r.width/2+c*(x-r.width/2)-s*(y-r.height/2),
      y:r.y+r.height/2+s*(x-r.width/2)+c*(y-r.height/2)
    }));
  }
  function bounds(items) {
    const pts = items.flatMap(corners);
    if (!pts.length) return null;
    const x=Math.min(...pts.map(p=>p.x)), y=Math.min(...pts.map(p=>p.y));
    return {x,y,width:Math.max(...pts.map(p=>p.x))-x,height:Math.max(...pts.map(p=>p.y))-y,rotation:0};
  }
  function contains(r,p) {
    const c=Math.cos(r.rotation||0),s=Math.sin(r.rotation||0),dx=p.x-r.x-r.width/2,dy=p.y-r.y-r.height/2;
    return Math.abs(c*dx+s*dy)<=r.width/2+EPS && Math.abs(-s*dx+c*dy)<=r.height/2+EPS;
  }
  function intersects(a,b) { return a.x<=b.x+b.width && a.x+a.width>=b.x && a.y<=b.y+b.height && a.y+a.height>=b.y; }
  function transform(items, from, to) {
    const sx=to.width/Math.max(from.width,EPS),sy=to.height/Math.max(from.height,EPS);
    return items.map(r=>({...r,x:to.x+(r.x-from.x)*sx,y:to.y+(r.y-from.y)*sy,width:r.width*sx,height:r.height*sy}));
  }
  function resize(r,handle,delta,ratio) {
    let l=r.x,t=r.y,rr=r.x+r.width,b=r.y+r.height;
    if(handle.includes('w'))l+=delta.x;
    if(handle.includes('e'))rr+=delta.x;
    if(handle.includes('n'))t+=delta.y;
    if(handle.includes('s'))b+=delta.y;
    let width=Math.max(.2,rr-l),height=Math.max(.2,b-t);
    if(ratio) {
      const factor=handle==='n'||handle==='s'?height/r.height:handle==='w'||handle==='e'?width/r.width:
        Math.abs(width/r.width-1)>Math.abs(height/r.height-1)?width/r.width:height/r.height;
      width=r.width*factor;height=r.height*factor;
      if(handle.includes('w'))l=rr-width;
      if(handle.includes('n'))t=b-height;
    }
    return {...r,x:l,y:t,width,height};
  }
  function anchors(r,axis) { const p=axis==='x'?r.x:r.y,size=axis==='x'?r.width:r.height;return [p,p+size/2,p+size]; }
  // Candidate generation is independent per axis. Prefer nearby objects with
  // overlapping projections; distant unrelated geometry must not steal a snap.
  function snap(rect, others, page, options={}) {
    if(options.disabled)return {rect:{...rect},guides:[],latch:{}};
    const threshold=(options.thresholdPx||6)/Math.max(options.scale||1,EPS), result={...rect},guides=[],latch={};
    for(const axis of ['x','y']) {
      const size=axis==='x'?'width':'height',cross=axis==='x'?'y':'x',crossSize=axis==='x'?'height':'width';
      const source=anchors(rect,axis),candidates=[];
      function add(target, kind, ref, sourceIndex) {
        for(const i of sourceIndex===undefined?[0,1,2]:[sourceIndex]) {
          const d=target-source[i];
          if(Math.abs(d)<=threshold*1.5)candidates.push({axis,target,source:i,delta:d,kind,ref});
        }
      }
      for(const [i,p]of anchors({x:0,y:0,...page},axis).entries())add(p,i===1?'page-center':'page-edge');
      if(options.margin>0){add(options.margin,'margin');add(page[size]-options.margin,'margin');}
      for(const p of options.guides?.[axis]||[])add(p,'manual');
      const related=others.map(o=>({...o,...bounds([o])})).filter(o=>
        o[cross]<=rect[cross]+rect[crossSize]+threshold*8 && o[cross]+o[crossSize]>=rect[cross]-threshold*8);
      for(const o of related)for(const p of anchors(o,axis))add(p,'object',o.id);
      const sorted=related.slice().sort((a,b)=>a[axis]-b[axis]);
      // A moving object between neighbours, or after/before an equal-gap pair.
      for(let i=0;i<sorted.length-1;i++) {
        const a=sorted[i],b=sorted[i+1],gap=b[axis]-a[axis]-a[size];
        if(gap<0)continue;
        const between=(a[axis]+a[size]+b[axis]-rect[size])/2;
        if(between>=a[axis]+a[size])add(between,'spacing',{a,b,gap:(gap-rect[size])/2},0);
        add(b[axis]+b[size]+gap,'spacing',{a,b,gap},0);
        add(a[axis]-gap,'spacing',{a,b,gap},2);
      }
      let winner;
      const old=options.latch?.[axis];
      if(old)winner=candidates.find(c=>c.kind===old.kind&&c.source===old.source&&Math.abs(c.target-old.target)<EPS);
      if(!winner)winner=candidates.filter(c=>Math.abs(c.delta)<=threshold).sort((a,b)=>Math.abs(a.delta)-Math.abs(b.delta)||String(a.kind).localeCompare(b.kind)||a.target-b.target)[0];
      if(winner) {result[axis]+=winner.delta;latch[axis]=winner;guides.push(winner);}
    }
    return {rect:result,guides,latch};
  }
  function snapResize(rect,handle,others,page,options={}) {
    if(options.disabled)return {rect,guides:[],latch:{}};
    const threshold=(options.thresholdPx||6)/Math.max(options.scale||1,EPS), out={...rect},guides=[],latch={};
    for(const [axis,size,negative,positive]of [['x','width','w','e'],['y','height','n','s']]) {
      if(!handle.includes(negative)&&!handle.includes(positive))continue;
      const end=handle.includes(positive),edge=rect[axis]+(end?rect[size]:0),list=[];
      for(const p of [0,page[size]/2,page[size],...(options.guides?.[axis]||[])])list.push({target:p,kind:'edge'});
      if(options.margin>0)for(const p of [options.margin,page[size]-options.margin])list.push({target:p,kind:'margin'});
      for(const o of others) {
        for(const p of anchors(bounds([o]),axis))list.push({target:p,kind:'object',ref:o.id});
        list.push({target:end?rect[axis]+o[size]:rect[axis]+rect[size]-o[size],kind:'size',ref:o.id});
      }
      const candidates=list.map(c=>({...c,delta:c.target-edge,axis})),old=options.latch?.[axis];
      const held=old&&candidates.find(c=>c.kind===old.kind&&c.ref===old.ref&&Math.abs(c.target-old.target)<EPS&&Math.abs(c.delta)<=threshold*1.5);
      const best=held||candidates.filter(c=>Math.abs(c.delta)<=threshold).sort((a,b)=>Math.abs(a.delta)-Math.abs(b.delta))[0];
      if(best) {
        if(end)out[size]=Math.max(.2,out[size]+best.delta);
        else{out[axis]+=best.delta;out[size]=Math.max(.2,out[size]-best.delta);}
        guides.push(best);latch[axis]=best;
      }
    }
    return {rect:out,guides,latch};
  }
  function align(items,kind,reference) {
    if(!items.length)return [];
    const ref=reference||bounds(items);
    return items.map(r=>{const b=bounds([r]);let dx=0,dy=0;
      if(kind==='left')dx=ref.x-b.x;
      if(kind==='right')dx=ref.x+ref.width-b.x-b.width;
      if(kind==='center')dx=ref.x+ref.width/2-b.x-b.width/2;
      if(kind==='top')dy=ref.y-b.y;
      if(kind==='bottom')dy=ref.y+ref.height-b.y-b.height;
      if(kind==='middle')dy=ref.y+ref.height/2-b.y-b.height/2;
      return {...r,x:r.x+dx,y:r.y+dy};});
  }
  function distribute(items,axis) {
    if(items.length<3)return items.map(r=>({...r}));
    const size=axis==='x'?'width':'height', sorted=items.map(r=>({r,b:bounds([r])})).sort((a,b)=>a.b[axis]-b.b[axis]);
    const first=sorted[0].b,last=sorted.at(-1).b;
    const gap=(last[axis]+last[size]-first[axis]-sorted.reduce((v,o)=>v+o.b[size],0))/(sorted.length-1);
    let pos=first[axis];const output=new Map();
    for(const {r,b}of sorted){output.set(r.id,{...r,[axis]:r[axis]+pos-b[axis]});pos+=b[size]+gap;}
    return items.map(r=>output.get(r.id));
  }
  function distances(rect,others) {
    const output=[];
    for(const axis of ['x','y'])for(const sign of [-1,1]){
      const size=axis==='x'?'width':'height',cross=axis==='x'?'y':'x',crossSize=axis==='x'?'height':'width';
      const candidates=others.map(o=>bounds([o])).filter(o=>o[cross]<rect[cross]+rect[crossSize]&&o[cross]+o[crossSize]>rect[cross]).map(o=>({o,gap:sign<0?rect[axis]-o[axis]-o[size]:o[axis]-rect[axis]-rect[size]})).filter(o=>o.gap>=0).sort((a,b)=>a.gap-b.gap);
      if(!candidates.length)continue;const {o,gap}=candidates[0],q=(Math.max(rect[cross],o[cross])+Math.min(rect[cross]+rect[crossSize],o[cross]+o[crossSize]))/2;
      output.push({axis,gap,a:{[axis]:sign<0?o[axis]+o[size]:rect[axis]+rect[size],[cross]:q},b:{[axis]:sign<0?rect[axis]:o[axis],[cross]:q}});
    }
    return output;
  }
  return {corners,bounds,contains,intersects,transform,resize,snap,snapResize,align,distribute,distances};
});
