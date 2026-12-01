import fs from 'node:fs/promises';
import {loadBridge, check, finish, projectRoot} from './bridge-test-harness.mjs';
const results=[];
const sample={file:{token:'doc-token',name:'sample.pptx'},installed:['Arial','PingFang SC'],missing:['Source Han Sans','Inter','FZYaYiHei GB18030L2 R'],references:[{family:'Source Han Sans'},{family:'Inter'},{family:'FZYaYiHei GB18030L2 R'},{family:'Arial'}]};
const calls=[]; let answer=sample, replaceAnswer={token:'copy-token',name:'sample-fonts.pptx'};
const env=await loadBridge({invoke:{document_font_report:()=>answer,replace_document_fonts:args=>{calls.push(args);if(replaceAnswer instanceof Error)throw replaceAnswer;return replaceAnswer;},open_in_new_window:args=>{calls.push(args);return 'opened';}}});
class Element {
 constructor(tag){this.tag=tag;this.children=[];this.events={};this.value='';this.open=false;this.hidden=false;}
 appendChild(child){this.children.push(child);return child;}
 set textContent(value){this.text=value;this.children=[];}
 get textContent(){return this.text||'';}
 setAttribute(key,value){this[key]=value;}
 addEventListener(name,fn){this.events[name]=fn;}
 showModal(){this.open=true;}
 close(){this.open=false;}
 click(){return this.events.click?.();}
}
const doc={head:new Element('head'),body:new Element('body'),createElement:tag=>new Element(tag)};
env.sandbox.document=doc;
env.sandbox._eoWaitForFonts=async()=>{};
env.sandbox._eoHasUnsavedChanges=()=>false;
env.run(await fs.readFile(`${projectRoot}/src/font-manager.js`,'utf8'));
const manager=env.sandbox.EoFontManager;
const dialog=()=>doc.body.children.find(el=>el.tag==='dialog');
const all=el=>[el,...el.children.flatMap(all)];
const findText=text=>all(dialog()).find(el=>el.textContent===text);
const chip=()=>doc.body.children.find(el=>el.tag==='button');
const selects=()=>all(dialog()).filter(el=>el.tag==='select');
const selectFirst=()=>{selects()[0].value='PingFang SC';selects()[0].events.change();};
await manager.check(false);
check(results,'opening a PPT with missing fonts automatically shows the dialog',dialog().open&&chip().textContent==='Missing fonts: 3');
check(results,'replacements list only installed fonts and keep unchanged by default',selects().length===4&&selects().every(el=>el.value==='')&&selects()[0].children.map(el=>el.value).join()===',Arial,PingFang SC');
check(results,'official download links and commercial vendor links are present',all(dialog()).filter(el=>el.tag==='a').map(el=>el.href).join().includes('github.com/adobe-fonts/source-han-sans/releases')&&all(dialog()).some(el=>el.href==='https://www.foundertype.com/index.php'));
check(results,'unknown font names cannot create a download URL',manager.sourceFor('https://evil.invalid/unknown')===null);
check(results,'a replacement cannot start without an explicit mapping',findText('Save replacement copy and open').disabled);
selectFirst();
env.sandbox._eoHasUnsavedChanges=()=>true;
await findText('Save replacement copy and open').click();
check(results,'unsaved edits block writing a copy',calls.length===0&&!!findText('Save your changes before creating a replacement copy.'));
env.sandbox._eoHasUnsavedChanges=()=>false;
replaceAnswer=null;
await findText('Save replacement copy and open').click();
check(results,'cancelling the save dialog opens nothing and keeps the font dialog',calls.length===1&&dialog().open);
replaceAnswer={token:'copy-token',name:'sample-fonts.pptx'};
await findText('Save replacement copy and open').click();
check(results,'replacement passes explicit mapping and opens the returned copy in a new window',JSON.stringify(calls[1])===JSON.stringify({token:'doc-token',replacements:{'Source Han Sans':'PingFang SC'}})&&calls[2].token==='copy-token'&&!dialog().open);
env.sandbox._eoCurrentLang='zh';
await manager.check(true);
check(results,'Chinese dialog explains replacement and provides official download actions',!!findText('字体检查与替换')&&!!findText('官方下载'));
replaceAnswer=new Error('font-save-first');selectFirst();
await findText('另存替换副本并打开').click();
check(results,'backend save guard errors are translated and leave the dialog available',!!findText('请先保存当前编辑，再生成字体替换副本。')&&dialog().open);
answer={...sample,missing:[]};dialog().close();
await manager.check(false);
check(results,'no missing fonts means no automatic dialog',!dialog().open&&chip().textContent==='字体');
let resolveOld; answer=new Promise(resolve=>{resolveOld=resolve;});
const old=manager.check(false);
await new Promise(resolve=>setTimeout(resolve,0));
answer={...sample,missing:[]};await manager.check(false);resolveOld(sample);await old;
check(results,'an old document check cannot overwrite the latest document result',chip().textContent==='字体'&&!dialog().open);
answer={...sample,installed:['Arial',...Array.from({length:100},(_,i)=>'Font'+String(i).padStart(3,'0'))]};
await manager.check(true);
check(results,'a large font library is capped at 40 menu results',selects()[0].children.length===41);
const search=all(dialog()).find(el=>el.tag==='input');
search.value='font099';search.events.input();
check(results,'search finds fonts beyond the initial menu results',selects()[0].children.some(el=>el.value==='Font099'));
selects()[0].value='Font099';selects()[0].events.change();search.value='';search.events.input();
check(results,'clearing a search preserves the selected replacement',selects()[0].value==='Font099'&&selects()[0].children.some(el=>el.value==='Font099'));
let callback; manager.attach({asc_registerCallback:(name,fn)=>{if(name==='asc_onDocumentContentReady')callback=fn;}});
check(results,'font checks attach to document readiness for every editor type',typeof callback==='function'&&chip().hidden);
env.stopTimers();finish(results);
