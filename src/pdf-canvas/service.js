/* Thin adapter over COLite's existing PDF editor. Never rasterizes page content. */
(function(root){
  'use strict';
  root.COLiteCanvasService = function(win) {
    const G=root.COLiteGeometry,api=win.Asc.editor,doc=api.getPDFDoc(),viewer=doc.Viewer;
    const session=Date.now().toString(36)+'-'+Math.random().toString(36).slice(2),locked=new Set(),groups=new Map();
    let revision=0,last='';
    const nativeLockCheck=doc.Document_Is_SelectionLocked;
    doc.Document_Is_SelectionLocked=function(...args){
      if(doc.GetController().selectedObjects.some(o=>locked.has(String(o.GetId()))))return true;
      return nativeLockCheck.apply(this,args);
    };
    const raw=id=>doc.drawings.find(o=>String(o.GetId())===String(id));
    function list(page=viewer.currentPage) {
      const objects=(doc.GetPageInfo(page)?.drawings||[]).filter(o=>o.spPr?.xfrm&&!o.bDeleted).map(o=>{
        const x=o.spPr.xfrm;
        return {id:String(o.GetId()),page,type:o.IsImage?.()?'image':o.GetDocContent?.()?'text':o.IsShape?.()?'shape':'complex',
          x:x.offX,y:x.offY,width:x.extX,height:x.extY,rotation:x.rot||0,locked:locked.has(String(o.GetId())),group:groups.get(String(o.GetId()))||null,
          editable:!!(o.IsShape?.()||o.IsImage?.())&&!o.group};
      });
      const fingerprint=JSON.stringify([page,objects,doc.History.Index]);
      if(fingerprint!==last){last=fingerprint;revision++;}
      return {session,revision,page,units:'mm',width:doc.GetPageWidthMM(page),height:doc.GetPageHeightMM(page),objects};
    }
    function resolve(ids,token,allowLocked=false) {
      const snapshot=list();
      if(token&&(token.session!==session||token.revision!==snapshot.revision))throw Error('STALE_OBJECTS');
      const rows=ids.map(id=>snapshot.objects.find(o=>o.id===id));
      if(!rows.length||rows.some(o=>!o||!o.editable||(!allowLocked&&o.locked)))throw Error('OBJECT_NOT_EDITABLE');
      return rows.map(o=>raw(o.id));
    }
    function transaction(ids,fn,token) {
      const objects=ids.length?resolve(ids,token):[];
      if(!doc.CanEdit()||api.canSave===false)throw Error('EDITOR_BUSY');
      if(doc.GetPageInfo(viewer.currentPage).IsDeleteLock())throw Error('PAGE_LOCKED');
      select(ids);
      if(doc.IsSelectionLocked(win.AscCommon.changestype_Drawing_Props))throw Error('OBJECT_NOT_EDITABLE');
      doc.StartAction(win.AscDFH.historydescription_Presentation_SetImageProps);
      try {fn(objects);objects.forEach(o=>{delete o.cachedImage;o.SetNeedRecalc(true);o.Recalculate();});}
      catch(e){doc.Action.CancelAction=true;throw e;}
      finally{doc.FinalizeAction(true);viewer.onUpdateOverlay();}
      return list();
    }
    function apply(changes,token) {
      if(new Set(changes.map(c=>c.id)).size!==changes.length)throw Error('DUPLICATE_OBJECT');
      for(const c of changes)for(const k of ['x','y','width','height','rotation'])if(!Number.isFinite(c[k])||((k==='width'||k==='height')&&c[k]<.2))throw Error('INVALID_GEOMETRY');
      return transaction(changes.map(c=>c.id),objects=>objects.forEach((o,i)=>{
        const c=changes[i],x=o.spPr.xfrm;
        x.setOffX(c.x);x.setOffY(c.y);x.setExtX(c.width);x.setExtY(c.height);x.setRot(c.rotation);
      }),token);
    }
    function select(ids) {
      const controller=doc.GetController();doc.BlurActiveObject();controller.resetSelection();
      for(const id of ids){const o=raw(id);if(o?.GetPage()===viewer.currentPage)o.select(controller,viewer.currentPage);}
      doc.UpdateInterface();viewer.onUpdateOverlay();
    }
    function expand(ids) {const set=new Set(ids);for(const id of ids){const group=groups.get(id);if(group)for(const [key,value]of groups)if(value===group)set.add(key);}return [...set];}
    function lock(ids,value) {resolve(ids,null,true);ids.forEach(id=>locked[value?'add':'delete'](id));return list();}
    function group(ids,value) {resolve(ids,null,true);const key=session+'-'+Date.now();ids.forEach(id=>value?groups.set(id,key):groups.delete(id));return list();}
    function copy(ids){const objects=resolve(ids);return win.AscFormat.ExecuteNoHistory(()=>objects.map(o=>o.copy()));}
    function paste(templates){if(!templates?.length)return [];let copies=[];transaction([],()=>{templates.forEach(o=>{const copy=o.copy();copy.setBDeleted(false);copy.spPr.xfrm.setOffX(o.spPr.xfrm.offX+3);copy.spPr.xfrm.setOffY(o.spPr.xfrm.offY+3);doc.AddDrawing(copy,viewer.currentPage);copy.SetNeedRecalc(true);copies.push(String(copy.GetId()));});});return copies;}
    function duplicate(ids) {return paste(copy(ids));}
    function remove(ids) {transaction(ids,objects=>objects.forEach(o=>doc.RemoveDrawing(o.GetId())));}
    function layer(ids,kind) {transaction(ids,objects=>{
      const page=doc.GetPageInfo(viewer.currentPage), selected=new Set(objects),before=page.drawings.slice();
      let target;
      if(kind==='front')target=before.filter(o=>!selected.has(o)).concat(before.filter(o=>selected.has(o)));
      else if(kind==='back')target=before.filter(o=>selected.has(o)).concat(before.filter(o=>!selected.has(o)));
      else {target=before.slice();if(kind==='up'){for(let i=target.length-2;i>=0;i--)if(selected.has(target[i])&&!selected.has(target[i+1]))[target[i],target[i+1]]=[target[i+1],target[i]];}
        else for(let i=1;i<target.length;i++)if(selected.has(target[i])&&!selected.has(target[i-1]))[target[i],target[i-1]]=[target[i-1],target[i]];}
      target.forEach((o,index)=>{if(page.drawings[index]!==o)doc.ChangeDrawingPosInPageTree(o,index);});
    });}
    function crop(id,values) {if(values.length!==4||values.some(v=>!Number.isFinite(v)||v<0||v>=100)||values[0]+values[2]>=100||values[1]+values[3]>=100)throw Error('INVALID_CROP');
      transaction([id],([o])=>{if(!o.IsImage())throw Error('IMAGE_REQUIRED');const fill=o.blipFill.createDuplicate(),r=new win.AscFormat.CSrcRect();[r.l,r.t,r.r,r.b]=[values[0],values[1],100-values[2],100-values[3]];fill.setSrcRect(r);o.setBlipFill(fill);});}
    async function replace(id,data,mode='fill') {
      resolve([id]);
      if(!/^data:image\/(png|jpeg|webp);base64,/.test(data)||data.length>40*1024*1024)throw Error('INVALID_IMAGE');
      const token=list();
      await new Promise((ok,fail)=>{const image=new win.Image();image.onload=ok;image.onerror=()=>fail(Error('INVALID_IMAGE'));image.src=data;});
      await new Promise(ok=>api.pre_Paste([],{'0':data},ok));
      transaction([id],([o])=>{if(!o.IsImage())throw Error('IMAGE_REQUIRED');
        // Rebind this instance's fill; never mutate a shared raster resource.
        o.setBlipFill(win.AscFormat.CreateBlipFillRasterImageId(data));
        if(mode==='fill')o.cropFill();else if(mode==='fit')o.cropFit();
      },token);
    }
    function point(page,x,y,inverse=false) {
      const tr=doc.GetPageTransform(page,true),m=inverse?tr.normal:tr.invert,k=25.4/72;
      if(!inverse){x/=k;y/=k;}
      return {x:m.TransformPointX(x,y)*(inverse?k:1),y:m.TransformPointY(x,y)*(inverse?k:1)};
    }
    return {session,api,doc,viewer,list,raw,apply,select,expand,lock,group,copy,paste,duplicate,remove,layer,crop,replace,point,
      align(ids,kind,toPage){const s=list(),rows=s.objects.filter(o=>ids.includes(o.id));return apply(G.align(rows,kind,toPage?{x:0,y:0,width:s.width,height:s.height}:null),s);},
      distribute(ids,axis){const s=list();return apply(G.distribute(s.objects.filter(o=>ids.includes(o.id)),axis),s);},
      async enableEditing(){
        if(doc.CanEdit())return;
        win.Common?.NotificationCenter?.trigger('pdf:mode-apply','edit');
        for(let i=0;i<60;i++){if(doc.CanEdit())return;await new Promise(r=>win.setTimeout(r,50));}
        throw Error('PAGE_LOCKED');
      },
      async prepare(){const page=viewer.currentPage;if(!doc.CanEdit())throw Error('PAGE_LOCKED');if(viewer.file.pages[page].isRecognized)return;
        if(doc.GetPageInfo(page).IsEditPageLock())throw Error('PAGE_LOCKED');
        const sourcePage=viewer.file.pages[page].originIndex;
        if(sourcePage===undefined)return list(); // Newly inserted blank page.
        const xmls=viewer.file.nativeFile.scanPage(sourcePage,1);
        if(!xmls.length||xmls.some(xml=>!/^\s*(?:<\?xml[^>]*>\s*)?<p:(?:sp|pic)\b/.test(xml)))throw Error('UNSUPPORTED_PAGE_OBJECTS');
        api.asc_EditPage();for(let i=0;i<600;i++){if(api.canSave!==false)return list();await new Promise(r=>win.setTimeout(r,50));}throw Error('EDITOR_BUSY');}
    };
  };
})(globalThis);
