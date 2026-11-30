const assert=require('node:assert/strict');
const G=require('../src/pdf-canvas/geometry.js');
const r=(id,x,y,width=10,height=10,rotation=0)=>({id,x,y,width,height,rotation});
const near=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,`${a} != ${b}`);
const page={width:200,height:300};
for(const scale of [.3,1,4]) {
 const s=G.snap(r('a',450+5/scale,60,100,20),[],{width:1000,height:300},{scale});near(s.rect.x,450);assert.equal(s.guides[0].kind,'page-center');
 const disabled=G.snap(r('a',450+5/scale,60,100,20),[],{width:1000,height:300},{scale,disabled:true});near(disabled.rect.x,450+5/scale);
}
let s=G.snap(r('a',32.5,10),[r('b',10,10),r('c',50,10)],page,{scale:2,margin:0});near(s.rect.x,30); // midpoint gives equal 10 mm gaps
assert.ok(s.guides.some(g=>g.kind==='spacing'));
s=G.snap(r('a',33,10),[r('b',10,10),r('c',50,10)],page,{scale:2});near(s.rect.x,30);
const latch=G.snap(r('a',91,80,20),[],page,{scale:1}).latch;
s=G.snap(r('a',97,80,20),[],page,{scale:1,latch});near(s.rect.x,90);
assert.equal(G.snap(r('a',100,80,20),[],page,{scale:1,latch}).rect.x,100);
s=G.snap(r('a',35.5,200),[r('b',36,10)],page,{scale:2});near(s.rect.x,35.5); // unrelated cross-axis geometry
const a=r('a',10,20,20,30,Math.PI/2);assert.ok(G.contains(a,{x:20,y:35}));assert.ok(!G.contains(a,{x:0,y:0}));
near(G.bounds([a]).width,30);near(G.bounds([a]).height,20);
const rows=[r('a',10,0),r('b',24,0,20),r('c',80,0)];
const d=G.distribute(rows,'x');near(d[1].x,40);near(d[0].x,10);near(d[2].x,80);
const aligned=G.align([a],'left',{x:0,y:0,width:200,height:300});near(G.bounds(aligned).x,0);
const resized=G.resize(r('a',10,20,20,10),'nw',{x:-20,y:-20},true);near(resized.width/resized.height,2);near(resized.x+resized.width,30);near(resized.y+resized.height,30);
const sr=G.snapResize(r('a',0,0,19,29),'se',[r('b',50,50,20,30)],page,{scale:3});near(sr.rect.width,20);near(sr.rect.height,30);
const gaps=G.distances(r('a',30,30),[r('b',10,30),r('c',60,30),r('d',30,10)]);assert.deepEqual(gaps.map(g=>g.gap),[10,20,10]);
console.log('Canvas geometry: zoom invariant snapping, Alt bypass, equal gaps, hysteresis, rotated bounds, distribution, proportional resize and size snapping passed');
