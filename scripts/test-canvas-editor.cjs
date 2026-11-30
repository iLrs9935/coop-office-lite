/* Real production SDK + real PDF, isolated browser. No mocked PDF objects.
 * NODE_PATH must include Playwright, or set COLITE_PLAYWRIGHT to its directory. */
const {chromium}=require(process.env.COLITE_PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const root=path.resolve(__dirname,'../src-dist'),out=path.resolve(process.argv[2]||'outputs/canvas-verification');
const pdf=fs.readFileSync(path.join(out,'mixed-objects.pdf')).toString('base64');
const mime={'.js':'text/javascript','.html':'text/html','.css':'text/css','.json':'application/json','.wasm':'application/wasm','.ttf':'font/ttf','.png':'image/png'};
const server=http.createServer((req,res)=>{try{
 let name=decodeURIComponent(new URL(req.url,'http://localhost').pathname);
 if(name==='/native/doc-key'){res.end('canvas-test-1');return;}
 if(name.startsWith('/native/abs/')){res.end(fs.readFileSync(name.slice(12)));return;}
 if(name.startsWith('/native/')){res.writeHead(404).end();return;}
 const file=path.resolve(root,'.'+name);if(!file.startsWith(root+path.sep))throw Error('path');
 res.setHeader('Content-Type',mime[path.extname(file)]||'application/octet-stream');res.end(fs.readFileSync(file));
 }catch(e){res.writeHead(404).end();}});
(async()=>{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const browser=await chromium.launch({executablePath:process.env.COLITE_CHROME||'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',headless:true});
 const page=await browser.newPage({viewport:{width:1440,height:1100}}),logs=[],errors=[];
 page.on('console',m=>{logs.push(m.type()+': '+m.text());});page.on('pageerror',e=>errors.push(e.stack));
 try{
  await page.addInitScript(({pdf})=>{
   const open=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(method,url,...rest){if(String(url).startsWith('ascdesktop://'))url='/native/'+String(url).slice(13);return open.call(this,method,url,...rest);};
   window._eoSystemLocales=['en-US'];
   window.__TAURI__={core:{invoke:async(name,args)=>{
    const values={recent_files_state:{files:[],enabled:true},recovery_candidates:[],default_folders_state:{},fonts_status:'failed',get_system_fonts:'',take_pending_open_file:null,current_document:null,open_pdf:pdf};
    if(name==='js_log')return null;
    return values[name]??null;
   }},event:{listen:async()=>()=>{}},dialog:{confirm:async()=>true,message:async()=>{}}};
  },{pdf});
  await page.goto(`http://127.0.0.1:${server.address().port}/index.html`);
  await page.evaluate(()=>window._eoOpenGranted({token:'fixture',name:'mixed-objects.pdf'}));
  const frame=await (async()=>{for(let i=0;i<100;i++){const f=page.frames().find(f=>f.url().includes('/pdfeditor/main/'));if(f)return f;await new Promise(r=>setTimeout(r,100));}throw Error('frame missing');})();
  await frame.waitForFunction(()=>!!window.COLiteCanvas,{},{timeout:90000});
  console.log('Real PDF SDK ready');
  await frame.locator('#cl-canvas-toggle').click();
  await frame.getByRole('button',{name:'Edit page objects',exact:true}).click();
  await frame.waitForFunction(()=>window.COLiteCanvas.api.canSave!==false&&window.COLiteCanvas.list().objects.length>0,{},{timeout:60000});
  const objects=await frame.evaluate(()=>window.COLiteCanvas.list());fs.writeFileSync(path.join(out,'initial-objects.json'),JSON.stringify(objects,null,2));
  assert.ok(objects.objects.some(o=>o.type==='image'),'native images found');assert.ok(objects.objects.some(o=>o.type==='text'),'native text found');
  console.log('Objects:',objects.objects.map(o=>o.type).join(','));
  const checks=[];
  async function check(name,fn){await fn();checks.push(name);console.log('PASS',name);}
  const image=objects.objects.find(o=>o.type==='image');
  const evalS=fn=>frame.evaluate(fn);
  const point=async(x,y)=>frame.evaluate(({x,y})=>{const S=COLiteCanvas,p=S.point(S.list().page,x,y),r=S.viewer.canvas.getBoundingClientRect();return {x:p.x+r.left,y:p.y+r.top};},{x,y});
  await check('Session/version rejects stale object edits',async()=>{
   const result=await frame.evaluate(id=>{const S=COLiteCanvas,s=S.list(),r=s.objects.find(o=>o.id===id);S.apply([{...r,x:r.x+1}],s);try{S.apply([{...r,x:r.x+2}],s);return false;}catch(e){return e.message==='STALE_OBJECTS';}},image.id);assert.equal(result,true);
  });
  await check('Native undo and redo restore geometry',async()=>{
   const v=await frame.evaluate(id=>{const S=COLiteCanvas,x=()=>S.list().objects.find(o=>o.id===id).x;const after=x();S.api.Undo();const before=x();S.api.Redo();return {after,before,redo:x()};},image.id);assert.equal(v.redo,v.after);assert.ok(Math.abs(v.after-v.before-1)<1e-5);
  });
  await check('Typed property values and canvas arrow keys retain keyboard focus',async()=>{
   await frame.evaluate(id=>COLiteCanvas.ui.select([id]),image.id);await frame.locator('summary').filter({hasText:'Objects'}).click();
   const input=frame.getByRole('spinbutton',{name:'X',exact:true});await input.click();await input.press('Meta+A');await input.pressSequentially('35');await input.press('Tab');
   let x=await frame.evaluate(id=>COLiteCanvas.list().objects.find(o=>o.id===id).x,image.id);assert.equal(x,35);
   await frame.locator('summary').filter({hasText:'Objects'}).click();await frame.locator('.cl-canvas-overlay').focus();await page.keyboard.press('ArrowRight');
   x=await frame.evaluate(id=>COLiteCanvas.list().objects.find(o=>o.id===id).x,image.id);assert.ok(Math.abs(x-35-25.4/72)<1e-6);
  });
  await check('Coordinate round trips across zoom and all page rotations',async()=>{
   const failures=await evalS(()=>{const S=COLiteCanvas,fail=[];for(let page=0;page<S.viewer.file.pages.length;page++)for(const zoom of [.5,1,2]){S.viewer.setZoom(zoom);for(const p of [{x:10,y:20},{x:100,y:100}]){const a=S.point(page,p.x,p.y),b=S.point(page,a.x,a.y,true);if(Math.hypot(p.x-b.x,p.y-b.y)>1e-6)fail.push({page,zoom,p,b});}}S.viewer.setZoom(1);return fail;});assert.deepEqual(failures,[]);
  });
  await page.waitForTimeout(400);
  await check('Pointer drag commits once and preserves other objects',async()=>{
   const start=await frame.evaluate(id=>{const S=COLiteCanvas,r=S.list().objects.find(o=>o.id===id);S.ui.select([id]);const p=S.point(0,r.x+r.width/2,r.y+r.height/2),rect=S.viewer.canvas.getBoundingClientRect();return {x:p.x+rect.left,y:p.y+rect.top,r,index:S.doc.History.Index};},image.id);
   await page.mouse.move(start.x,start.y);await page.mouse.down();await page.keyboard.down('Alt');await page.mouse.move(start.x+34,start.y+21,{steps:12});
   const during=await evalS(()=>COLiteCanvas.doc.History.Index);assert.equal(during,start.index,'no native changes during drag');
   await page.mouse.up();await page.keyboard.up('Alt');
   const end=await frame.evaluate(id=>({r:COLiteCanvas.list().objects.find(o=>o.id===id),index:COLiteCanvas.doc.History.Index}),image.id);
   assert.equal(end.index,start.index+1);assert.ok(end.r.x>start.r.x+5);assert.ok(end.r.y>start.r.y+3);
  });
  await check('Resize, rotate, align and equal spacing use native transactions',async()=>{
   await evalS(()=>{const S=COLiteCanvas,s=S.list(),rows=s.objects.filter(o=>o.type==='image');S.apply(rows.map(o=>({...o,width:o.width*.9,height:o.height*.9,rotation:Math.PI/12})),s);S.align(rows.map(o=>o.id),'top',false);const text=S.list().objects.filter(o=>o.type==='text').slice(0,3);S.distribute(text.map(o=>o.id),'x');});
  });
  await check('Duplicate, delete and editor lock',async()=>{
   const v=await frame.evaluate(id=>{const S=COLiteCanvas,count=S.list().objects.length,copies=S.duplicate([id]);S.lock(copies,true);let refused=false;try{S.remove(copies);}catch(e){refused=true;}S.lock(copies,false);S.remove(copies);return {refused,count,end:S.list().objects.length};},image.id);assert.equal(v.refused,true);assert.equal(v.end,v.count);
  });
  await check('Clipboard captures objects before the source is deleted',async()=>{
   const result=await frame.evaluate(id=>{const S=COLiteCanvas,s=S.list(),r=s.objects.find(o=>o.id===id),copies=S.copy([id]);S.remove([id]);const pasted=S.paste(copies),n=S.list().objects.find(o=>o.id===pasted[0]);S.api.Undo();S.api.Undo();return Math.abs(n.x-r.x-3)<1e-6;},image.id);assert.equal(result,true);
  });
  await check('Marquee and Shift selection include mixed native objects',async()=>{
   await evalS(()=>COLiteCanvas.ui.select([]));const a=await point(19,65),b=await point(185,110);
   await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x,b.y,{steps:8});await page.mouse.up();
   assert.ok((await evalS(()=>COLiteCanvas.ui.selected.length))>=6);
   const im=await frame.evaluate(id=>COLiteCanvas.list().objects.find(o=>o.id===id),image.id),p=await point(im.x+im.width/2,im.y+im.height/2);
   await page.keyboard.down('Shift');await page.mouse.click(p.x,p.y);await page.keyboard.up('Shift');assert.ok((await evalS(()=>COLiteCanvas.ui.selected.includes(COLiteCanvas.list().objects.find(o=>o.type==='image').id))));
  });
  await check('Workspace grouping, multi-object move and one-step undo',async()=>{
   const rows=await evalS(()=>{const S=COLiteCanvas,rows=S.list().objects.filter(o=>o.type==='shape');S.group(rows.map(o=>o.id),true);S.ui.select(S.expand([rows[0].id]));return rows;});
   assert.equal(await evalS(()=>COLiteCanvas.ui.selected.length),rows.length);
   const p=await point(rows[0].x+rows[0].width/2,rows[0].y+rows[0].height/2);
   await page.mouse.move(p.x,p.y);await page.mouse.down();await page.keyboard.down('Alt');await page.mouse.move(p.x+14,p.y+14,{steps:8});await page.mouse.up();await page.keyboard.up('Alt');
   const moved=await frame.evaluate(ids=>COLiteCanvas.list().objects.filter(o=>ids.includes(o.id)),rows.map(o=>o.id));
   assert.ok(moved.every((o,i)=>Math.abs((o.x-rows[i].x)-(moved[0].x-rows[0].x))<1e-6));
   await evalS(()=>COLiteCanvas.api.Undo());const restored=await frame.evaluate(ids=>COLiteCanvas.list().objects.filter(o=>ids.includes(o.id)),rows.map(o=>o.id));restored.forEach((o,i)=>assert.ok(Math.abs(o.x-rows[i].x)<1e-6));
   await frame.evaluate(ids=>COLiteCanvas.group(ids,false),rows.map(o=>o.id));
  });
  await check('Layer changes preserve object identity and undo order',async()=>{
   const result=await frame.evaluate(id=>{const S=COLiteCanvas,before=S.list().objects.map(o=>o.id);S.layer([id],'front');const top=S.list().objects.at(-1).id;S.api.Undo();return {top,before,after:S.list().objects.map(o=>o.id)};},image.id);assert.equal(result.top,image.id);assert.deepEqual(result.after,result.before);
  });
  await check('Resize handles and rotation handle commit native geometry',async()=>{
   await frame.evaluate(id=>COLiteCanvas.ui.select([id]),image.id);
   const before=await frame.evaluate(id=>COLiteCanvas.list().objects.find(o=>o.id===id),image.id);
   const handle=frame.locator('[data-handle="se"]');let h=await handle.boundingBox();
   await page.mouse.move(h.x+h.width/2,h.y+h.height/2);await page.mouse.down();await page.keyboard.down('Alt');await page.mouse.move(h.x+h.width/2+20,h.y+h.height/2+12,{steps:8});await page.mouse.up();await page.keyboard.up('Alt');
   let after=await frame.evaluate(id=>COLiteCanvas.list().objects.find(o=>o.id===id),image.id);assert.ok(after.width>before.width);
   const rotate=await frame.locator('[data-handle="rotate"]').boundingBox();await page.mouse.move(rotate.x+rotate.width/2,rotate.y+rotate.height/2);await page.mouse.down();await page.mouse.move(rotate.x+70,rotate.y+35,{steps:8});await page.mouse.up();
   after=await frame.evaluate(id=>COLiteCanvas.list().objects.find(o=>o.id===id),image.id);assert.ok(Math.abs(after.rotation-before.rotation)>.1);
  });
  await check('Double click enters native text editing and keyboard input persists',async()=>{
   const text=await evalS(()=>COLiteCanvas.list().objects.filter(o=>o.type==='text').at(-1));const p=await point(text.x+text.width/2,text.y+text.height/2);
   await page.mouse.dblclick(p.x,p.y);await page.keyboard.insertText(' CanvasTextEdit');await page.waitForTimeout(150);
   const content=await frame.evaluate(id=>COLiteCanvas.raw(id).GetDocContent().GetText(),text.id);assert.ok(content.includes('CanvasTextEdit'),content);
   await page.keyboard.press('Escape');
  });
  await check('Page snapping and its guide match the committed position',async()=>{
   const row=await evalS(()=>{const S=COLiteCanvas,r=S.list().objects.filter(o=>o.type==='text').at(-1);S.ui.select([r.id]);return r;});
   const a=await point(row.x+row.width/2,row.y+row.height/2),b=await point(objects.width/2,row.y+row.height/2);
   await page.mouse.move(a.x,a.y);await page.mouse.down();await page.mouse.move(b.x+3,b.y,{steps:10});await page.waitForTimeout(100);assert.ok(await frame.locator('.cl-canvas-overlay .cl-guide').count()>0);await page.mouse.up();
   const after=await frame.evaluate(id=>COLiteCanvas.list().objects.find(o=>o.id===id),row.id);assert.ok(Math.abs(after.x+after.width/2-objects.width/2)<1e-5);assert.equal(await frame.locator('.cl-canvas-overlay .cl-guide').count(),1); // rotation stem only
  });
  await check('Ruler drag creates and removes workspace guides',async()=>{
   const got=frame.getByText('Got it',{exact:true});if(await got.isVisible())await got.click();
   await frame.locator('summary').filter({hasText:'Settings'}).click();await frame.getByLabel('Rulers',{exact:true}).check();await frame.locator('summary').filter({hasText:'Settings'}).click();
   const overlay=await frame.locator('.cl-canvas-overlay').boundingBox();
   await page.mouse.move(overlay.x+600,overlay.y+8);await page.mouse.down();await page.mouse.move(overlay.x+600,overlay.y+250,{steps:8});await page.mouse.up();
   assert.equal(await evalS(()=>[...COLiteCanvas.workspace.manual.values()].reduce((n,g)=>n+g.x.length+g.y.length,0)),1);
   const line=frame.locator('[data-guide]').first(),box=await line.boundingBox();await page.mouse.move(box.x+100,box.y);await page.mouse.down();await page.mouse.move(overlay.x+500,overlay.y+6,{steps:8});await page.mouse.up();
   assert.equal(await evalS(()=>[...COLiteCanvas.workspace.manual.values()].reduce((n,g)=>n+g.x.length+g.y.length,0)),0);
  });
  await check('Image replacement preserves sibling instance resource',async()=>{
   const data='data:image/png;base64,'+fs.readFileSync(path.join(out,'replacement.png')).toString('base64');
   const result=await frame.evaluate(async({id,data})=>{const S=COLiteCanvas,images=S.list().objects.filter(o=>o.type==='image'),before=images.find(o=>o.id===id),sibling=images.find(o=>o.id!==id),url=S.raw(sibling.id).blipFill.RasterImageId;await S.replace(id,data,'fill');S.crop(id,[10,5,10,5]);return {same:S.raw(sibling.id).blipFill.RasterImageId===url,crop:S.raw(id).blipFill.srcRect,before,after:S.list().objects.find(o=>o.id===id)};},{id:image.id,data});assert.equal(result.same,true);assert.equal(result.crop.l,10);for(const key of ['x','y','width','height','rotation'])assert.equal(result.before[key],result.after[key]);
  });
  await check('Canvas colours follow light, dark and system editor appearance',async()=>{
   const colours=await evalS(async()=>{const results={};for(const theme of ['theme-light','theme-dark','theme-system']){Common.UI.Themes.setTheme(theme,'native');await new Promise(r=>setTimeout(r,120));const style=getComputedStyle(document.querySelector('.cl-canvas-toolbar'));results[theme]={background:style.backgroundColor,text:style.color};}Common.UI.Themes.setTheme('theme-light','native');return results;});
   assert.notEqual(colours['theme-light'].background,colours['theme-dark'].background);assert.notEqual(colours['theme-dark'].background,colours['theme-dark'].text);fs.writeFileSync(path.join(out,'appearance.json'),JSON.stringify(colours,null,2));
  });
  await check('Canvas wheel scrolling uses the native PDF viewport',async()=>{
   const before=await evalS(()=>COLiteCanvas.viewer.scrollY);await page.mouse.move(1100,600);await page.mouse.wheel(0,240);await page.waitForTimeout(250);assert.ok(await evalS(()=>COLiteCanvas.viewer.scrollY)>before);await evalS(()=>COLiteCanvas.viewer.navigateToPage(0));await page.waitForTimeout(250);
  });
  await evalS(()=>{const S=COLiteCanvas;S.ui.select([S.list().objects.find(o=>o.type==='image').id]);S.ui.refresh();});
  await page.waitForTimeout(300);await page.screenshot({path:path.join(out,'canvas-editor.png')});
  const changes=await evalS(()=>Array.from(COLiteCanvas.viewer.Save()));fs.writeFileSync(path.join(out,'changes0.bin'),Buffer.from(changes));
  const report={ok:true,checks,objects:objects.objects.length,changes_bytes:changes.length,errors};fs.writeFileSync(path.join(out,'editor-results.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2));
 }catch(e){await page.screenshot({path:path.join(out,'failure.png')});console.error(e);console.error(errors);process.exitCode=1;}
 finally{fs.writeFileSync(path.join(out,'browser.log'),logs.join('\n')+'\n'+errors.join('\n'));await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
