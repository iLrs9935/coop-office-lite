// A development-only, windowless WebKit test of the packaged workbench files.
// This is not included in the application and never controls a user's desktop.
import AppKit
import WebKit
import Foundation
final class TestHost:NSObject,WKNavigationDelegate{
 var web:WKWebView!
 let origin=CommandLine.arguments[1],out=CommandLine.arguments[2]
 func finish(_ value:[String:Any]){let data=try! JSONSerialization.data(withJSONObject:value,options:[.prettyPrinted,.sortedKeys]);try! data.write(to:URL(fileURLWithPath:out+"/gui-results.json"));print(String(data:data,encoding:.utf8)!);exit(value["ok"] as? Bool == true ? 0:1)}
 func start(){let config=WKWebViewConfiguration();config.websiteDataStore = .nonPersistent()
 let stub="""
 window._eoSystemLocales=['zh-CN'];
 window.__TAURI__={core:{invoke:async(name,parameters)=>{
 const response=await fetch('/invoke',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name,parameters})});const value=await response.json();if(value.error)throw new Error(value.error);return value.result;
 }},event:{listen:async()=>()=>{}},dialog:{confirm:async()=>true}};
 """
 config.userContentController.addUserScript(WKUserScript(source:stub,injectionTime:.atDocumentStart,forMainFrameOnly:true))
 web=WKWebView(frame:NSRect(x:0,y:0,width:1440,height:1000),configuration:config);web.navigationDelegate=self;web.load(URLRequest(url:URL(string:origin+"/compiler/workbench.html")!));DispatchQueue.main.asyncAfter(deadline:.now()+180){self.finish(["ok":false,"error":"GUI test timed out"])}
 }
 func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!){
 let script="""
 const checks=[];const $=id=>document.getElementById(id);
 const wait=async(test)=>{for(let i=0;i<1200;i++){if(test())return;await new Promise(r=>setTimeout(r,100));}throw Error('UI condition timed out: '+$('status').textContent)};
 const check=(name,value)=>{if(!value)throw Error(name);checks.push(name)};
 await wait(()=>$('source').value.includes('运营报告')&&$('preview').srcdoc.includes('运营报告'));
 check('Packaged template loads with preview',true);check('Chinese shell locale',$('compile').textContent==='编译并导出');
 check('Syntax highlighting escapes HTML',$('highlight').querySelector('.tag')&&$('highlight').textContent.includes('<h1>'));
 const language=$('language');language.value='ja';language.dispatchEvent(new Event('change'));check('Japanese selection',$('compile').textContent==='コンパイルして出力');
 language.value='ko';language.dispatchEvent(new Event('change'));check('Korean selection',$('compile').textContent==='컴파일 및 내보내기');
 language.value='zh-tw';language.dispatchEvent(new Event('change'));check('Traditional Chinese selection',$('compile').textContent==='編譯並匯出');
 language.value='zh';language.dispatchEvent(new Event('change'));
 const theme=$('theme');for(const mode of ['light','dark','system']){theme.value=mode;theme.dispatchEvent(new Event('change'));check('Appearance '+mode,document.documentElement.dataset.theme===(mode==='system'?(matchMedia('(prefers-color-scheme:dark)').matches?'dark':'light'):mode));}
 $('example').value='comprehensive';$('load').click();await wait(()=>$('source').value.includes('COLiteDemo')&&document.querySelectorAll('#formats input:checked').length===5);
 check('Comprehensive template loads',true);
 const original=$('source').value;$('source').value=original+'<p>PreviewMarker</p><script>window.parent.__untrustedRan=true</script>';$('source').dispatchEvent(new Event('input',{bubbles:true}));await wait(()=>$('preview').srcdoc.includes('PreviewMarker')&&!$('preview').srcdoc.includes('window.parent.__untrustedRan'));
 check('Preview strips untrusted script',!window.__untrustedRan);check('Preview sandbox has no script capability',$('preview').getAttribute('sandbox')==='');
 $('output').click();await wait(()=>$('outputPath').textContent!=='—');
 $('compile').click();await wait(()=>document.querySelectorAll('.result').length===5&&!$('compile').disabled);
 check('Multi-format GUI export',[...document.querySelectorAll('.result')].every(e=>!e.classList.contains('failed')));
 $('spec').click();await wait(()=>$('guideContent').textContent.includes('spec')||$('guideContent').textContent.includes('1.0.0'));check('Guide opens in app',$('guide').open);
 $('specTarget').value='xlsx';$('specTarget').dispatchEvent(new Event('change'));await wait(()=>$('guideContent').textContent.includes('Typed native cells'));
 $('copyAI').click();await wait(()=>$('status').textContent==='已复制');check('Copy for AI status',$('status').textContent==='已复制');
 $('guide').close();$('saveAs').click();await wait(()=>$('name').textContent.includes('saved.html')&&!$('name').textContent.startsWith('●'));
 check('Save as completes',true);
 $('source').value+='<p>Edited in workbench</p>';$('source').dispatchEvent(new Event('input',{bubbles:true}));$('save').click();await wait(()=>!$('name').textContent.startsWith('●'));check('Edit and save completes',true);
 $('automation').click();await wait(()=>$('automationContent').textContent.includes('document_compile'));check('CLI/MCP actual configuration shown',$('automationContent').textContent.includes('mcpServers')&&$('automationContent').textContent.includes('COLite.app'));
 $('copyConfig').click();await wait(()=>$('status').textContent==='已复制');check('MCP config copy status',$('status').textContent==='已复制');$('automationDialog').close();
 return JSON.stringify({ok:true,checks_passed:checks.length,checks,source_length:$('source').value.length,preview_length:$('preview').srcdoc.length,results:[...document.querySelectorAll('.result strong')].map(e=>e.textContent)});
 """
 webView.callAsyncJavaScript(script,arguments:[:],in:nil,in:.page){result in
  switch result{case .success(let value):
   guard let text=value as? String,let data=text.data(using:.utf8),let object=try? JSONSerialization.jsonObject(with:data) as? [String:Any] else {self.finish(["ok":false,"error":"Invalid UI test result"]);return}
   let config=WKSnapshotConfiguration();config.rect=webView.bounds;webView.takeSnapshot(with:config){image,error in
    if let data=image?.tiffRepresentation,let bitmap=NSBitmapImageRep(data:data),let png=bitmap.representation(using:.png,properties:[:]){try? png.write(to:URL(fileURLWithPath:self.out+"/workbench.png"))};self.finish(object)
   }
  case .failure(let error):self.finish(["ok":false,"error":error.localizedDescription])}
 }
 }
}
NSApplication.shared.setActivationPolicy(.accessory);let host=TestHost();host.start();NSApplication.shared.run()
