import Foundation
import AppKit
import WebKit

// A windowless system-WebKit host. No user document scripts or network requests.
final class Host: NSObject, WKNavigationDelegate {
    var web: WKWebView!
    var request: [String:Any] = [:]
    var complete = false
    var resized = false
    var output: [String:Any] = [:]
    var printWindow: NSWindow?
    var printJob: NSPrintOperation?
    func finish(_ value: [String:Any]) {
        guard !complete else { return }; complete = true
        if let data = try? JSONSerialization.data(withJSONObject: value, options: [.sortedKeys]), let s = String(data:data,encoding:.utf8) { print(s) }
        fflush(stdout); exit(value["ok"] as? Bool == true ? 0 : 1)
    }
    func start() throws {
        request = try JSONSerialization.jsonObject(with:Data(contentsOf:URL(fileURLWithPath:CommandLine.arguments[1]))) as! [String:Any]
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.defaultWebpagePreferences.allowsContentJavaScript = false
        let width = (request["width"] as? Double) ?? 794
        web = WKWebView(frame:NSRect(x:0,y:0,width:width,height:1123),configuration:config)
        web.navigationDelegate = self
        let rules = "[{\"trigger\":{\"url-filter\":\"^[a-z]+://\"},\"action\":{\"type\":\"block\"}}]"
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier:"COLiteOfflineCompiler",encodedContentRuleList:rules) { list,error in
            if let error = error { self.finish(["ok":false,"error":error.localizedDescription]);return }
            config.userContentController.add(list!)
            do { self.web.loadHTMLString(try String(contentsOfFile:self.request["html"] as! String,encoding:.utf8),baseURL:nil) }
            catch { self.finish(["ok":false,"error":error.localizedDescription]) }
        }
        DispatchQueue.main.asyncAfter(deadline:.now()+60) { self.finish(["ok":false,"error":"WebKit compilation timed out"]) }
    }
    func webView(_ webView:WKWebView,didFail navigation:WKNavigation!,withError error:Error) { finish(["ok":false,"error":error.localizedDescription]) }
    func webView(_ webView:WKWebView,didFailProvisionalNavigation navigation:WKNavigation!,withError error:Error) { finish(["ok":false,"error":error.localizedDescription]) }
    func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping(WKNavigationActionPolicy)->Void) {
        let scheme = action.request.url?.scheme ?? "about"
        decisionHandler(["about","data"].contains(scheme) ? .allow : .cancel)
    }
    func webView(_ webView:WKWebView,didFinish navigation:WKNavigation!) {
        // Isolated client-world JS is ours; document JavaScript remains disabled.
        let script = """
          await document.fonts.ready;
          await Promise.all(Array.from(document.images).map(i => i.complete ? Promise.resolve() : new Promise(r => {i.onload=r;i.onerror=r;})));
          const out={};
          for(const e of document.querySelectorAll('[data-colite-node]')) {
            const b=e.getBoundingClientRect(),s=getComputedStyle(e),style={};
            for(const k of ['font-family','font-size','font-weight','font-style','text-decoration-line','color','background-color','text-align','line-height','margin-top','margin-bottom','padding-top','padding-bottom','padding-left','padding-right','border-top-width','border-top-style','border-top-color','border-right-width','border-bottom-width','border-left-width','vertical-align','display','white-space','list-style-type','position','transform','filter','box-shadow','background-image','border-left-color','border-right-color','border-bottom-color']) style[k]=s.getPropertyValue(k).slice(0,512);
            out[e.dataset.coliteNode]={x:b.x,y:b.y,width:b.width,height:b.height,style};
          }
          return JSON.stringify({unsupported_styles:declarations.filter(d=>!CSS.supports(d.property,d.value)),failed_images:Array.from(document.images).filter(i=>!i.naturalWidth).map(i=>i.dataset.coliteNode),nodes:out,width:document.documentElement.scrollWidth,height:document.documentElement.scrollHeight});
        """
        webView.callAsyncJavaScript(script,arguments:["declarations":self.request["declarations"] ?? []],in:nil,in:WKContentWorld.defaultClient) { result in
            switch result {
            case .success(let value):
                if let text = value as? String, let data = text.data(using:.utf8), let layout = try? JSONSerialization.jsonObject(with:data) as? [String:Any] {
                    if !self.resized {
                        self.resized=true
                        let width=min(4096,max(webView.frame.width,(layout["width"] as? Double) ?? webView.frame.width))
                        let height=min(16384,max(webView.frame.height,(layout["height"] as? Double) ?? webView.frame.height))
                        if width != webView.frame.width || height != webView.frame.height {
                            webView.setFrameSize(NSSize(width:width,height:height))
                            DispatchQueue.main.async { self.webView(webView,didFinish:nil) }
                            return
                        }
                    }
                    self.output["layout"]=layout
                }
                self.rasters(Array(self.request["raster_ids"] as? [String] ?? []),0)
            case .failure(let error): self.finish(["ok":false,"error":"Layout: "+error.localizedDescription])
            }
        }
    }
    func rasters(_ ids:[String],_ index:Int) {
        if index >= ids.count { printOrFinish();return }
        let nodes=(output["layout"] as? [String:Any])?["nodes"] as? [String:Any] ?? [:]
        guard let node=nodes[ids[index]] as? [String:Any], let x=node["x"] as? Double,let y=node["y"] as? Double,let w=node["width"] as? Double,let h=node["height"] as? Double,w>0,h>0,w*h<16000000,x>=0,y>=0,x+w<=web.frame.width+1,y+h<=web.frame.height+1 else { rasters(ids,index+1);return }
        let config=WKSnapshotConfiguration();config.rect=NSRect(x:x,y:y,width:w,height:h);config.snapshotWidth=NSNumber(value:w*2)
        web.takeSnapshot(with:config) { image,error in
            if let data=image?.tiffRepresentation,let bitmap=NSBitmapImageRep(data:data),let png=bitmap.representation(using:.png,properties:[:]) {
                var images=self.output["rasters"] as? [String:String] ?? [:];images[ids[index]]=png.base64EncodedString();self.output["rasters"]=images
            }
            self.rasters(ids,index+1)
        }
    }
    func printOrFinish() {
        if let path=request["pdf"] as? String {
            let page=request["page"] as? [String:Any] ?? [:]
            let info=NSPrintInfo.shared.copy() as! NSPrintInfo
            info.paperSize=NSSize(width:(page["width"] as? Double) ?? 595.276,height:(page["height"] as? Double) ?? 841.89)
            info.topMargin=(page["top"] as? Double) ?? 36;info.bottomMargin=(page["bottom"] as? Double) ?? 36
            info.leftMargin=(page["left"] as? Double) ?? 36;info.rightMargin=(page["right"] as? Double) ?? 36
            info.horizontalPagination = .fit;info.verticalPagination = .automatic
            info.isHorizontallyCentered=false;info.isVerticallyCentered=false
            info.jobDisposition = .save
            info.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL]=URL(fileURLWithPath:path)
            let operation=web.printOperation(with:info)
            operation.showsPrintPanel=false;operation.showsProgressPanel=false
            self.printJob=operation
            let window=NSWindow(contentRect:NSRect(x:-10000,y:-10000,width:1,height:1),styleMask:[],backing:.buffered,defer:false)
            window.isReleasedWhenClosed=false;self.printWindow=window
            operation.runModal(for:window,delegate:self,didRun:#selector(printFinished(_:success:context:)),contextInfo:nil)
            return
        }
        finish(["ok":true,"result":output])
    }
    @objc func printFinished(_ operation:NSPrintOperation,success:Bool,context:UnsafeMutableRawPointer?) {
        guard success, let path=request["pdf"] as? String,FileManager.default.fileExists(atPath:path) else { finish(["ok":false,"error":"System WebKit PDF printing failed"]);return }
        finish(["ok":true,"result":output])
    }
}
if CommandLine.arguments.count<2 { print("{\"ok\":false,\"error\":\"A request JSON file is required\"}");exit(2) }
if CommandLine.arguments[1]=="--probe" { print("{\"ok\":true,\"spec_version\":\"1.0.0\",\"system_webkit\":true}");exit(0) }
let app=NSApplication.shared
app.setActivationPolicy(.accessory)
let host=Host()
do { try host.start();app.run() } catch { host.finish(["ok":false,"error":error.localizedDescription]) }
