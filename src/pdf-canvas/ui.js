(function(root) {
  'use strict';
  const G=root.COLiteGeometry,base=new URL('pdf-canvas/',root.document.baseURI).href;
  const words={
    en:['Canvas','Objects','Align','Settings','Smart snapping','Rulers','Guides','Margin (mm)','Edit page objects','Select objects, drag to move; double-click text to edit. Shift: multi-select / proportional resize. Alt: disable snapping. ⌘D: duplicate.','Page','Selection','Left','Center','Right','Top','Middle','Bottom','Horizontal spacing','Vertical spacing','Front','Back','Up','Down','Group','Ungroup','Lock','Unlock','Replace image','Crop (%)','Fit','Fill','Apply','Delete','Object conversion uses the existing PDF engine. Complex content may not be editable.','Cannot edit this object or page.','Preparing page objects…','Ready','Keep ratio','X','Y','Width','Height','Rotation','Workspace settings last for this editing session.','Native text editing: Esc returns to Canvas.','No objects selected','Copy','Paste','Undo','Redo','Clear guides'],
    zh:['画布','对象','对齐','设置','智能吸附','标尺','参考线','页边距（mm）','编辑页面对象','单击选择，拖动移动，双击编辑文字。Shift：多选／等比缩放；Alt：关闭吸附；⌘D：快速复制。','页面','所选对象','左对齐','水平居中','右对齐','顶部对齐','垂直居中','底部对齐','水平等间距','垂直等间距','置顶','置底','上移','下移','组合','取消组合','锁定','解锁','替换图片','裁剪（%）','适应','填充','应用','删除','使用现有 PDF 引擎转换页面对象；复杂内容可能无法编辑。','该对象或页面当前无法编辑。','正在准备页面对象…','就绪','等比例','X','Y','宽度','高度','旋转','工作空间设置在本次编辑会话内有效。','原生文字编辑中，按 Esc 返回画布。','未选择对象','复制','粘贴','撤销','重做','清除参考线'],
    'zh-tw':['畫布','物件','對齊','設定','智慧吸附','尺規','參考線','頁邊距（mm）','編輯頁面物件','點選選取，拖曳移動，連按兩下編輯文字。Shift：多選／等比縮放；Alt：關閉吸附；⌘D：快速複製。','頁面','所選物件','靠左對齊','水平置中','靠右對齊','頂端對齊','垂直置中','底端對齊','水平等間距','垂直等間距','置頂','置底','上移','下移','群組','取消群組','鎖定','解鎖','替換圖片','裁剪（%）','適應','填滿','套用','刪除','使用現有 PDF 引擎轉換頁面物件；複雜內容可能無法編輯。','目前無法編輯此物件或頁面。','正在準備頁面物件…','就緒','等比例','X','Y','寬度','高度','旋轉','工作空間設定在本次編輯階段內有效。','原生文字編輯中，按 Esc 返回畫布。','未選取物件','複製','貼上','復原','重做','清除參考線'],
    ja:['キャンバス','オブジェクト','整列','設定','スマートスナップ','ルーラー','ガイド','余白 (mm)','ページのオブジェクトを編集','クリックで選択、ドラッグで移動、ダブルクリックで文字編集。Shift：複数選択／縦横比固定。Alt：スナップ解除。⌘D：複製。','ページ','選択範囲','左揃え','左右中央','右揃え','上揃え','上下中央','下揃え','水平等間隔','垂直等間隔','最前面','最背面','前面へ','背面へ','グループ化','解除','ロック','ロック解除','画像を置換','トリミング (%)','フィット','塗りつぶし','適用','削除','既存の PDF エンジンで変換します。複雑な内容は編集できない場合があります。','このオブジェクトまたはページは編集できません。','準備中…','準備完了','縦横比固定','X','Y','幅','高さ','回転','設定は現在の編集セッションで有効です。','文字編集中。Esc でキャンバスに戻ります。','選択なし','コピー','貼り付け','元に戻す','やり直す','ガイドを消去'],
    ko:['캔버스','개체','정렬','설정','스마트 스냅','눈금자','안내선','여백 (mm)','페이지 개체 편집','클릭하여 선택, 드래그하여 이동, 두 번 클릭하여 텍스트 편집. Shift: 다중 선택 / 비율 유지. Alt: 스냅 끄기. ⌘D: 복제.','페이지','선택 영역','왼쪽','가운데','오른쪽','위쪽','세로 가운데','아래쪽','가로 등간격','세로 등간격','맨 앞으로','맨 뒤로','앞으로','뒤로','그룹','그룹 해제','잠금','잠금 해제','이미지 교체','자르기 (%)','맞춤','채우기','적용','삭제','기존 PDF 엔진으로 개체를 변환합니다. 복잡한 콘텐츠는 편집할 수 없을 수 있습니다.','이 개체 또는 페이지를 편집할 수 없습니다.','준비 중…','준비 완료','비율 유지','X','Y','너비','높이','회전','설정은 현재 편집 세션에 적용됩니다.','텍스트 편집 중. Esc로 캔버스로 돌아갑니다.','선택 없음','복사','붙여넣기','실행 취소','다시 실행','안내선 지우기']
  };
  root.COLiteCanvas={install(win) {
    if(win.document.__coliteCanvas)return;win.document.__coliteCanvas=true;
    let ticks=0;const timer=root.setInterval(()=>{
      if(win.closed||++ticks>1200){root.clearInterval(timer);return;}
      let ready=false;try{ready=!!win.Asc?.editor?.getPDFDoc?.()?.Viewer?.file?.pages?.length;}catch(e){return;}
      if(!ready)return;root.clearInterval(timer);try{mount(win);}catch(e){root.console.error('Canvas:',e);}
    },100);
  }};
  function mount(win) {
    const document=win.document,S=root.COLiteCanvasService(win),V=S.viewer;
    win.COLiteCanvas=S; // Session/version scoped, UI-independent object service.
    const locale=new URL(win.location.href).searchParams.get('lang')||'en',T=i=>(words[locale]||words[locale.split('-')[0]]||words.en)[i]||words.en[i];
    const typeNames=({en:{text:'Text',image:'Image',shape:'Shape',complex:'Complex object'},zh:{text:'文字',image:'图片',shape:'图形',complex:'复杂对象'},'zh-tw':{text:'文字',image:'圖片',shape:'圖形',complex:'複雜物件'},ja:{text:'テキスト',image:'画像',shape:'図形',complex:'複雑なオブジェクト'},ko:{text:'텍스트',image:'이미지',shape:'도형',complex:'복잡한 개체'}})[locale]||{text:'Text',image:'Image',shape:'Shape',complex:'Complex object'};
    const link=document.createElement('link');link.rel='stylesheet';link.href=base+'canvas.css';document.head.append(link);
    let active=false,textMode=false,ids=[],drag=null,clipboard=[],page=V.currentPage,frame=0,lastUI='',pending=null;
    const settings={snap:true,rulers:false,guides:true,margin:10,ratio:false},manual=new Map();
    try{settings.snap=root.localStorage.getItem('colite.canvas.snap')!=='false';}catch(e){}
    const workspace=()=>{const key=S.doc.GetPageInfo(page).GetId();if(!manual.has(key))manual.set(key,{x:[],y:[]});return manual.get(key);};
    const bar=document.createElement('div');bar.className='cl-canvas-toolbar';bar.setAttribute('aria-label',T(0));bar.setAttribute('oo_editor_input','true');
    // Respect the SDK's existing input-focus contract. Its hidden text area
    // otherwise takes focus back from this overlay and its property inputs.
    bar.addEventListener('pointerdown',()=>S.api.asc_enableKeyEvents(false,true),true);
    const toggle=document.createElement('button');toggle.textContent=T(0);toggle.id='cl-canvas-toggle';toggle.setAttribute('aria-pressed','false');bar.append(toggle);
    const status=document.createElement('div');status.className='cl-canvas-status';status.hidden=true;status.setAttribute('role','status');
    const overlay=document.createElement('div');overlay.className='cl-canvas-overlay';overlay.tabIndex=0;overlay.hidden=true;overlay.setAttribute('aria-label',T(0));
    overlay.setAttribute('oo_editor_input','true');
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),ghosts=document.createElement('div');overlay.append(ghosts,svg);
    document.body.append(overlay,bar,status);
    function notify(text){status.textContent=text;status.hidden=!text;win.clearTimeout(notify.timer);if(text)notify.timer=win.setTimeout(()=>status.hidden=true,6000);}
    function safe(fn){try{const result=fn();if(result?.catch)result.catch(e=>notify(T(35)+' '+e.message));return result;}catch(e){notify(T(35)+' '+e.message);}}
    function button(label,fn,parent=bar){const b=document.createElement('button');b.textContent=label;b.onclick=()=>safe(fn);parent.append(b);return b;}
    function detail(label){const d=document.createElement('details'),summary=document.createElement('summary'),panel=document.createElement('div');summary.textContent=label;panel.className='cl-canvas-panel';panel.setAttribute('oo_editor_input','true');d.append(summary,panel);bar.append(d);return panel;}
    function checkbox(parent,label,key){const l=document.createElement('label'),input=document.createElement('input');input.type='checkbox';input.checked=settings[key];l.append(label,input);parent.append(l);input.onchange=()=>{settings[key]=input.checked;if(key==='snap')try{root.localStorage.setItem('colite.canvas.snap',String(input.checked));}catch(e){}draw();};return input;}
    function number(parent,label,value,onchange){const l=document.createElement('label'),input=document.createElement('input');input.type='number';input.step='.1';input.value=value;input.setAttribute('aria-label',label);input.setAttribute('oo_editor_input','true');l.append(label,input);parent.append(l);input.onchange=()=>safe(()=>onchange(Number(input.value)));return input;}
    const props=detail(T(1)),fields={};
    for(const [key,label]of [['x',39],['y',40],['width',41],['height',42],['rotation',43]])fields[key]=number(props,T(label),0,value=>{
      if(!Number.isFinite(value))throw Error('INVALID_GEOMETRY');
      const s=S.list(),rows=selected(s),b=box(rows);
      if(!b)return;
      if(key==='rotation') {
        const delta=value*Math.PI/180-(rows.length===1?rows[0].rotation:0),cx=b.x+b.width/2,cy=b.y+b.height/2,c=Math.cos(delta),sn=Math.sin(delta);
        S.apply(rows.map(r=>{const dx=r.x+r.width/2-cx,dy=r.y+r.height/2-cy;return {...r,x:cx+c*dx-sn*dy-r.width/2,y:cy+sn*dx+c*dy-r.height/2,rotation:r.rotation+delta};}),s);
      }else {
        let to={...b,[key]:value};if((settings.ratio||rows.length>1&&rows.some(o=>Math.abs(o.rotation)>1e-7))&&(key==='width'||key==='height')){const other=key==='width'?'height':'width';to[other]=b[other]*value/b[key];}
        S.apply(rows.length===1?[{...rows[0],...to,rotation:rows[0].rotation}]:G.transform(rows,b,to),s);
      }refresh();
    });
    checkbox(props,T(38),'ratio');
    const objectActions=document.createElement('div');objectActions.className='cl-canvas-actions';props.append(objectActions);
    for(const [label,fn]of [[24,()=>S.group(ids,true)],[25,()=>S.group(ids,false)],[26,()=>S.lock(ids,true)],[27,()=>S.lock(ids,false)],[33,()=>{S.remove(ids);setSelection([]);}],[20,()=>S.layer(ids,'front')],[21,()=>S.layer(ids,'back')],[22,()=>S.layer(ids,'up')],[23,()=>S.layer(ids,'down')]])button(T(label),()=>{fn();refresh();},objectActions);
    const imagePanel=document.createElement('div');props.append(imagePanel);
    const mode=document.createElement('select');for(const [value,label]of [['fill',31],['fit',30]]){const o=document.createElement('option');o.value=value;o.textContent=T(label);mode.append(o);}imagePanel.append(mode);
    const file=document.createElement('input');file.type='file';file.accept='image/png,image/jpeg,image/webp';file.hidden=true;imagePanel.append(file);
    button(T(28),()=>file.click(),imagePanel);
    file.onchange=()=>safe(async()=>{const item=file.files[0],id=ids[0];if(!item)return;if(item.size>28*1024*1024)throw Error('INVALID_IMAGE');const data=await new Promise((ok,fail)=>{const reader=new win.FileReader();reader.onload=()=>ok(reader.result);reader.onerror=fail;reader.readAsDataURL(item);});await S.replace(id,data,mode.value);file.value='';refresh();});
    const cropInputs=['L','T','R','B'].map(label=>number(imagePanel,T(29)+' '+label,0,()=>{}));
    button(T(32),()=>{S.crop(ids[0],cropInputs.map(input=>Number(input.value)));refresh();},imagePanel);
    const alignPanel=detail(T(2)),reference=document.createElement('select');for(const [value,label]of [['selection',11],['page',10]]){const option=document.createElement('option');option.value=value;option.textContent=T(label);reference.append(option);}alignPanel.append(reference);
    const aligns=document.createElement('div');aligns.className='cl-canvas-actions';alignPanel.append(aligns);
    for(const [kind,label]of [['left',12],['center',13],['right',14],['top',15],['middle',16],['bottom',17]])button(T(label),()=>{S.align(ids,kind,reference.value==='page'||ids.length===1);refresh();},aligns);
    for(const [axis,label]of [['x',18],['y',19]])button(T(label),()=>{S.distribute(ids,axis);refresh();},aligns);
    const settingsPanel=detail(T(3));checkbox(settingsPanel,T(4),'snap');checkbox(settingsPanel,T(5),'rulers');checkbox(settingsPanel,T(6),'guides');
    number(settingsPanel,T(7),10,value=>{if(!Number.isFinite(value)||value<0)throw Error('INVALID_MARGIN');settings.margin=value;draw();});
    button(T(51),()=>{manual.delete(S.doc.GetPageInfo(page).GetId());draw();},settingsPanel);
    const hint=document.createElement('p');hint.className='cl-canvas-hint';hint.textContent=T(9)+' '+T(44);settingsPanel.append(hint);
    const layers=document.createElement('div');props.append(layers);
    const prepare=button(T(8),async()=>{notify(T(36));await S.prepare();notify(T(37));refresh();});prepare.title=T(34);
    const undo=button('↶',()=>{S.api.Undo();refresh();});undo.title=T(49);undo.setAttribute('aria-label',T(49));
    const redo=button('↷',()=>{S.api.Redo();refresh();});redo.title=T(50);redo.setAttribute('aria-label',T(50));
    toggle.onclick=()=>safe(async()=>{if(!active)await S.enableEditing();active=!active;textMode=false;toggle.setAttribute('aria-pressed',String(active));overlay.hidden=!active;if(active)overlay.focus();refresh();});
    function selected(s=S.list()){return s.objects.filter(o=>ids.includes(o.id));}
    function box(rows){return rows.length===1?{...rows[0]}:G.bounds(rows);}
    function setSelection(next){ids=[...new Set(next)];S.select(ids);refresh();}
    function viewport(){return V.canvas.getBoundingClientRect();}
    function screen(p){return S.point(page,p.x,p.y);}
    function logical(event){const r=viewport();return S.point(page,event.clientX-r.left,event.clientY-r.top,true);}
    function scale(){const a=screen({x:0,y:0}),b=screen({x:1,y:0});return Math.hypot(b.x-a.x,b.y-a.y);}
    function shape(tag,attrs){const n=document.createElementNS(svg.namespaceURI,tag);for(const [k,v]of Object.entries(attrs))n.setAttribute(k,v);svg.append(n);return n;}
    function line(a,b,className='cl-guide',extra={}){return shape('line',{x1:a.x,y1:a.y,x2:b.x,y2:b.y,class:className,...extra});}
    function label(point,text){const el=shape('text',{x:point.x+5,y:point.y-6,class:'cl-dimension'});el.textContent=text;}
    function polygon(row,extra={}){return shape('polygon',{points:G.corners(row).map(screen).map(p=>`${p.x},${p.y}`).join(' '),class:'cl-outline',...extra});}
    function draw(rows=pending||selected(),guides=[]) {
      svg.replaceChildren();if(!active||textMode)return;
      const s=S.list(),r=viewport();Object.assign(overlay.style,{left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'});
      if(settings.guides)for(const axis of ['x','y'])workspace()[axis].forEach((p,index)=>{
        const a=screen(axis==='x'?{x:p,y:0}:{x:0,y:p}),b=screen(axis==='x'?{x:p,y:s.height}:{x:s.width,y:p});
        line(a,b,'cl-manual',{'data-guide':axis,'data-index':index});
      });
      if(settings.rulers){
        shape('rect',{x:0,y:0,width:r.width,height:18,class:'cl-ruler','data-ruler':'horizontal'});
        shape('rect',{x:0,y:18,width:18,height:r.height,class:'cl-ruler','data-ruler':'vertical'});
        const a=screen({x:0,y:0}),b=screen({x:10,y:0}),horizontal=Math.abs(b.x-a.x)>Math.abs(b.y-a.y);
        for(const axis of ['x','y']){const limit=axis==='x'?s.width:s.height;for(let value=0;value<=limit;value+=10){const p=screen(axis==='x'?{x:value,y:0}:{x:0,y:value});const isH=(axis==='x')===horizontal;
          const text=shape('text',{x:isH?p.x+2:2,y:isH?12:p.y+11,class:'cl-ruler-text'});text.textContent=value;
          line(isH?{x:p.x,y:14}:{x:14,y:p.y},isH?{x:p.x,y:18}:{x:18,y:p.y},'cl-guide');}}
      }
      for(const g of guides){const a=screen(g.axis==='x'?{x:g.target,y:0}:{x:0,y:g.target}),b=screen(g.axis==='x'?{x:g.target,y:s.height}:{x:s.width,y:g.target});line(a,b);
        if(g.kind==='spacing'){const ref=g.ref;const horizontal=g.axis==='x',size=horizontal?'width':'height',cross=horizontal?'y':'x';
          const objects=[ref.a,ref.b,...rows.map(o=>G.bounds([o]))].sort((a,b)=>a[g.axis]-b[g.axis]);
          for(let i=0;i<objects.length-1;i++){const a=objects[i],b=objects[i+1],gap=b[g.axis]-a[g.axis]-a[size];if(gap>=0){const p1={[g.axis]:a[g.axis]+a[size],[cross]:a[cross]-3},p2={[g.axis]:b[g.axis],[cross]:a[cross]-3};line(screen(p1),screen(p2));label(screen({[g.axis]:(p1[g.axis]+p2[g.axis])/2,[cross]:p1[cross]}),gap.toFixed(1)+' mm');}}
        }
      }
      rows.forEach(row=>polygon(row,{'stroke-opacity':'.55'}));
      if(drag?.kind==='marquee'){polygon(drag.marquee,{fill:'var(--cl-accent)','fill-opacity':'.08','stroke-dasharray':'4 3'});return;}
      const b=box(rows);if(!b)return;
      if(drag?.moved&&(drag.kind==='move'||drag.kind==='resize'))for(const d of G.distances(G.bounds(rows),s.objects.filter(o=>!ids.includes(o.id)))){
        line(screen(d.a),screen(d.b));label(screen({x:(d.a.x+d.b.x)/2,y:(d.a.y+d.b.y)/2}),d.gap.toFixed(1)+' mm');
      }
      polygon(b);const c=G.corners(b).map(screen),mid=(a,b)=>({x:(a.x+b.x)/2,y:(a.y+b.y)/2});
      const points=[c[0],mid(c[0],c[1]),c[1],mid(c[1],c[2]),c[2],mid(c[2],c[3]),c[3],mid(c[3],c[0])];
      const names=['nw','n','ne','e','se','s','sw','w'];
      if(rows.every(o=>o.editable&&!o.locked)){
        points.forEach((p,i)=>shape('rect',{x:p.x-3.5,y:p.y-3.5,width:7,height:7,class:'cl-handle','data-handle':names[i],style:`cursor:${names[i]}-resize`}));
        const top=mid(c[0],c[1]),center=mid(c[0],c[2]),length=Math.hypot(top.x-center.x,top.y-center.y)||1,rotation={x:top.x+24*(top.x-center.x)/length,y:top.y+24*(top.y-center.y)/length};
        line(top,rotation);shape('circle',{cx:rotation.x,cy:rotation.y,r:4,class:'cl-handle cl-rotate','data-handle':'rotate'});
      }
      if(drag?.kind==='resize')label(c[2],`${b.width.toFixed(1)} × ${b.height.toFixed(1)} mm`);
    }
    function refresh(){if(!document.contains(bar))return;
      const s=S.list();if(page!==s.page){page=s.page;ids=[];cancel();}
      ids=ids.filter(id=>s.objects.some(o=>o.id===id));const rows=selected(s),b=box(rows);
      prepare.hidden=!active||!!V.file.pages[page].isRecognized;props.parentElement.hidden=alignPanel.parentElement.hidden=!active;
      if(!b){for(const input of Object.values(fields))input.disabled=true;}
      else for(const [key,input]of Object.entries(fields)){input.disabled=rows.some(o=>o.locked||!o.editable);if(document.activeElement!==input)input.value=(key==='rotation'?(rows.length===1?rows[0].rotation*180/Math.PI:0):b[key]).toFixed(2);}
      imagePanel.hidden=rows.length!==1||rows[0]?.type!=='image';
      if(!imagePanel.hidden){const src=S.raw(rows[0].id).blipFill?.srcRect;const vals=src?[src.l,src.t,100-src.r,100-src.b]:[0,0,0,0];cropInputs.forEach((input,i)=>{if(document.activeElement!==input)input.value=vals[i];});}
      const sig=JSON.stringify([s.objects.map(o=>[o.id,o.type,o.locked,o.group]),ids]);
      if(lastUI!==sig){lastUI=sig;layers.replaceChildren();s.objects.slice().reverse().forEach((o,index)=>{const row=document.createElement('div');row.className='cl-canvas-layer';
        const b=button(`${s.objects.length-index} · ${typeNames[o.type]}${o.group?' ◫':''}`,()=>{setSelection(S.expand([o.id]));overlay.focus();},row);b.disabled=!o.editable;
        button(o.locked?'🔒':'◇',()=>{S.lock([o.id],!o.locked);refresh();},row).setAttribute('aria-label',T(o.locked?27:26));layers.append(row);});}
      if(!drag)draw();
    }
    function cancel(){drag=null;pending=null;ghosts.replaceChildren();if(active)draw();}
    function preview(rows){ghosts.replaceChildren();rows.forEach(o=>{try{const data=S.raw(o.id).getBase64Img();if(!data)return;const img=document.createElement('img');img.src=data;img.className='cl-canvas-ghost';img.dataset.id=o.id;ghosts.append(img);}catch(e){}});}
    function moveGhosts(rows){for(const img of ghosts.children){const row=rows.find(o=>o.id===img.dataset.id);if(!row)continue;const p=screen({x:row.x+row.width/2,y:row.y+row.height/2}),k=scale();const a=screen({x:0,y:0}),b=screen({x:1,y:0}),angle=Math.atan2(b.y-a.y,b.x-a.x)+row.rotation;Object.assign(img.style,{left:(p.x-row.width*k/2)+'px',top:(p.y-row.height*k/2)+'px',width:row.width*k+'px',height:row.height*k+'px',transform:`rotate(${angle}rad)`});}}
    overlay.addEventListener('pointerdown',event=>safe(()=>{
      if(event.button!==0||!active)return;event.preventDefault();event.stopPropagation();overlay.focus();
      const p=logical(event),s=S.list(),handle=event.target.getAttribute('data-handle'),guide=event.target.getAttribute('data-guide'),ruler=event.target.getAttribute('data-ruler');
      if(guide||ruler){const origin=screen({x:0,y:0}),x=screen({x:1,y:0});const horizontal=Math.abs(x.x-origin.x)>Math.abs(x.y-origin.y);
        const axis=guide||(ruler==='horizontal'?(horizontal?'y':'x'):(horizontal?'x':'y'));const index=guide?Number(event.target.getAttribute('data-index')):workspace()[axis].length;if(!guide)workspace()[axis].push(p[axis]);drag={kind:'guide',axis,index};
      }else if(handle){const rows=selected(s);if(rows.some(o=>!o.editable||o.locked))return;const b=box(rows);drag={kind:handle==='rotate'?'rotate':'resize',handle,start:p,rows,box:b,token:s,latch:{}};
      }else {
        const hit=s.objects.slice().reverse().find(o=>o.editable&&G.contains(o,p));
        if(hit){const expanded=S.expand([hit.id]);if(event.shiftKey){setSelection(ids.includes(hit.id)?ids.filter(id=>!expanded.includes(id)):ids.concat(expanded));return;}
          if(!ids.includes(hit.id))setSelection(expanded);
          const rows=selected(s);if(rows.some(o=>o.locked))return;
          drag={kind:'move',start:p,rows,box:box(rows),token:S.list(),latch:{}};
        }else {if(!event.shiftKey)setSelection([]);drag={kind:'marquee',start:p,previous:ids.slice(),marquee:{x:p.x,y:p.y,width:0,height:0}};}
      }
      overlay.setPointerCapture(event.pointerId);
    }));
    overlay.addEventListener('pointermove',event=>{
      if(!drag)return;event.preventDefault();const p=logical(event); // coalesce to one paint per frame
      drag.event={p,alt:event.altKey,shift:event.shiftKey};if(frame)return;frame=win.requestAnimationFrame(()=>{frame=0;safe(updateDrag);});
    });
    function updateDrag(){if(!drag?.event)return;const {p,alt,shift}=drag.event,delta={x:p.x-drag.start?.x,y:p.y-drag.start?.y};
      if(drag.kind==='guide'){workspace()[drag.axis][drag.index]=p[drag.axis];draw();return;}
      if(drag.kind==='marquee'){drag.marquee={x:Math.min(p.x,drag.start.x),y:Math.min(p.y,drag.start.y),width:Math.abs(delta.x),height:Math.abs(delta.y)};draw();return;}
      if(Math.hypot(delta.x,delta.y)*scale()<2&&!drag.moved)return;
      if(!drag.moved){drag.moved=true;preview(drag.rows);}
      const s=S.list(),other=s.objects.filter(o=>!ids.includes(o.id)),options={scale:scale(),disabled:alt||!settings.snap,margin:settings.margin,guides:settings.guides?workspace():{},latch:drag.latch};let guides=[];
      if(drag.kind==='move'){
        const moved={...drag.box,x:drag.box.x+delta.x,y:drag.box.y+delta.y},aabb=G.bounds([moved]),snapped=G.snap(aabb,other,{width:s.width,height:s.height},options);
        drag.latch=snapped.latch;guides=snapped.guides;const dx=delta.x+snapped.rect.x-aabb.x,dy=delta.y+snapped.rect.y-aabb.y;
        pending=drag.rows.map(o=>({...o,x:o.x+dx,y:o.y+dy}));
      }else if(drag.kind==='resize'){
        const rotated=drag.rows.length===1&&Math.abs(drag.box.rotation)>1e-7;
        const c=Math.cos(drag.box.rotation||0),sn=Math.sin(drag.box.rotation||0),local=rotated?{x:c*delta.x+sn*delta.y,y:-sn*delta.x+c*delta.y}:delta;
        const ratio=shift||settings.ratio||drag.rows.length>1&&drag.rows.some(o=>Math.abs(o.rotation)>1e-7);let to=G.resize(drag.box,drag.handle,local,ratio);
        if(rotated){const b=drag.box,dx=to.x+to.width/2-b.x-b.width/2,dy=to.y+to.height/2-b.y-b.height/2;to.x=b.x+b.width/2+c*dx-sn*dy-to.width/2;to.y=b.y+b.height/2+sn*dx+c*dy-to.height/2;}
        else {const snap=G.snapResize(to,drag.handle,other,{width:s.width,height:s.height},options);drag.latch=snap.latch;
          if(!ratio){to=snap.rect;guides=snap.guides;}
          else if(snap.guides.length){const g=snap.guides.slice().sort((a,b)=>Math.abs(a.delta)-Math.abs(b.delta))[0],factor=g.axis==='x'?snap.rect.width/drag.box.width:snap.rect.height/drag.box.height;
            to=G.resize(drag.box,drag.handle,{x:(factor-1)*drag.box.width*(drag.handle.includes('w')?-1:1),y:(factor-1)*drag.box.height*(drag.handle.includes('n')?-1:1)},true);guides=[g];}
        }
        pending=drag.rows.length===1?[{...drag.rows[0],...to}]:G.transform(drag.rows,drag.box,to);
      }else if(drag.kind==='rotate'){
        const cx=drag.box.x+drag.box.width/2,cy=drag.box.y+drag.box.height/2;let angle=Math.atan2(p.y-cy,p.x-cx)-Math.atan2(drag.start.y-cy,drag.start.x-cx);
        if(shift)angle=Math.round(angle/(Math.PI/12))*Math.PI/12;
        const c=Math.cos(angle),sn=Math.sin(angle);pending=drag.rows.map(o=>{const dx=o.x+o.width/2-cx,dy=o.y+o.height/2-cy;return {...o,x:cx+c*dx-sn*dy-o.width/2,y:cy+sn*dx+c*dy-o.height/2,rotation:o.rotation+angle};});
      }
      moveGhosts(pending);draw(pending,guides);
    }
    overlay.addEventListener('pointerup',event=>safe(()=>{
      if(!drag)return;event.preventDefault();if(frame){win.cancelAnimationFrame(frame);frame=0;}drag.event={p:logical(event),alt:event.altKey,shift:event.shiftKey};updateDrag();const d=drag;
      if(d.kind==='guide'){const r=viewport();if(event.clientX-r.left<18||event.clientY-r.top<18||event.clientX>r.right||event.clientY>r.bottom)workspace()[d.axis].splice(d.index,1);}
      else if(d.kind==='marquee'){const rows=S.list().objects.filter(o=>o.editable&&!o.locked&&G.intersects(G.bounds([o]),d.marquee));setSelection(d.previous.concat(S.expand(rows.map(o=>o.id))));}
      else if(pending&&d.moved){const changes=pending;cancel();S.apply(changes,d.token);}
      cancel();refresh();
    }));
    overlay.addEventListener('pointercancel',cancel);overlay.addEventListener('lostpointercapture',()=>{if(drag)cancel();});
    overlay.addEventListener('dblclick',event=>safe(()=>{
      const p=logical(event),hit=S.list().objects.slice().reverse().find(o=>o.editable&&!o.locked&&G.contains(o,p));
      if(!hit||hit.type!=='text')return;setSelection([hit.id]);textMode=true;overlay.hidden=true;S.doc.SetMouseDownObject(S.raw(hit.id),false);S.doc.GetController().startEditTextCurrentShape();S.doc.GetController().updateSelectionState();win.AscCommon.g_inputContext?.HtmlArea?.focus();notify(T(45));
    }));
    document.addEventListener('keydown',event=>{
      if(!active)return;
      if(textMode){if(event.key==='Escape'){textMode=false;overlay.hidden=false;S.doc.BlurActiveObject();overlay.focus();refresh();}return;}
      if(event.target.closest('input,textarea,select')||event.target.isContentEditable)return;
      if(event.target!==overlay&&!overlay.contains(event.target)&&!bar.contains(event.target))return;
      const mod=event.metaKey||event.ctrlKey,key=event.key.toLowerCase();let fn;
      if(key==='escape')fn=()=>{cancel();setSelection([]);};
      else if(mod&&key==='a')fn=()=>setSelection(S.list().objects.filter(o=>o.editable&&!o.locked).map(o=>o.id));
      else if(mod&&key==='z')fn=()=>{cancel();S.api[event.shiftKey?'Redo':'Undo']();refresh();};
      else if(mod&&key==='y')fn=()=>{cancel();S.api.Redo();refresh();};
      else if(mod&&key==='d')fn=()=>setSelection(S.duplicate(ids));
      else if(mod&&key==='c')fn=()=>{clipboard=S.copy(ids);};
      else if(mod&&key==='v')fn=()=>setSelection(S.paste(clipboard));
      else if(mod&&key==='s')fn=()=>S.api[event.shiftKey?'asc_DownloadAs':'asc_Save']();
      else if(key==='delete'||key==='backspace')fn=()=>{S.remove(ids);setSelection([]);};
      else if(key.startsWith('arrow'))fn=()=>{const amount=(event.shiftKey?10:1)*25.4/72,s=S.list();S.apply(selected(s).map(o=>({...o,x:o.x+(key==='arrowleft'?-amount:key==='arrowright'?amount:0),y:o.y+(key==='arrowup'?-amount:key==='arrowdown'?amount:0)})),s);refresh();};
      if(fn){event.preventDefault();event.stopImmediatePropagation();safe(fn);}
    },true);
    // Wheel events continue through the native scroll machinery. Page rendering
    // is never called from pointermove; only this editor overlay is repainted.
    overlay.addEventListener('wheel',event=>{event.preventDefault();cancel();V.onMouseWhell(event);},{passive:false});
    const watch=win.setInterval(()=>{if(!document.contains(bar)){win.clearInterval(watch);return;}if(!drag)refresh();},200);
    win.addEventListener('resize',()=>{cancel();refresh();});
    win.addEventListener('blur',cancel);refresh();
    S.workspace={settings,manual};S.ui={get active(){return active;},get selected(){return ids.slice();},select:setSelection,refresh,cancel};
  }
})(globalThis);
