#!/usr/bin/env python3
"""Run the packaged workbench in windowless system WebKit, driving real DOM controls.
The test IPC transport invokes the packaged CLI's shared core. Native file dialogs and
clipboard are represented by test selections; no desktop apps or user clipboard are controlled.
"""
import argparse,http.server,json,mimetypes,os,subprocess,sys,threading
from pathlib import Path
from urllib.parse import urlparse
parser=argparse.ArgumentParser(description=__doc__);parser.add_argument('--binary',required=True,type=Path);parser.add_argument('--output',required=True,type=Path);args=parser.parse_args()
binary=args.binary.resolve();root=args.output.resolve();root.mkdir(parents=True,exist_ok=False)
resources=binary.parents[1]/'Resources';state={'base_dir':str(resources/'compiler/examples'),'output_dir':str(root/'output'),'path':None};copies=[];commands=[]
def request(operation):
 p=subprocess.run([str(binary),'request','--input','-'],input=json.dumps(operation),text=True,capture_output=True,timeout=150)
 try:value=json.loads(p.stdout or p.stderr)
 except ValueError:raise RuntimeError(p.stderr or p.stdout)
 if value.get('result') is None:raise RuntimeError(value.get('error'))
 return value['result']
def tools():
 m=[{'jsonrpc':'2.0','id':1,'method':'initialize','params':{'protocolVersion':'2025-11-25'}},{'jsonrpc':'2.0','method':'notifications/initialized'},{'jsonrpc':'2.0','id':2,'method':'tools/list'}]
 p=subprocess.run([str(binary),'mcp','serve','--stdio'],input=''.join(json.dumps(v)+'\n' for v in m),capture_output=True,text=True,timeout=30)
 return json.loads(p.stdout.splitlines()[-1])['result']['tools']
def invoke(name,payload):
 if name!='compiler_action':commands.append({'name':name,'payload':payload});return None
 action=payload['action'];value=payload.get('payload') or {}
 if action=='spec':return request({'operation':'compile_spec','target':value.get('target')})
 if action=='example':
  v=request({'operation':'compile_spec','example':value['name']});state['base_dir']=v['base_dir'];state['path']=None;return {'html':v['html'],'context':dict(state)}
 if action=='preview':return request({'operation':'compiler_preview','html':value['html'],'base_dir':state['base_dir']})
 if action in ['pick_output','pick_base']:return dict(state)
 if action=='compile':return request({'operation':'compile','html':value['html'],'targets':value['targets'],'base_dir':state['base_dir'],'output_dir':state['output_dir'],'page':value['page'],'overwrite':value['overwrite']})
 if action=='save':
  state['path']=str(root/'saved.html');Path(state['path']).write_text(value['html']);return dict(state)
 if action=='automation':return {'executable':str(binary),'cli_installed':True,'mcp_config':{'mcpServers':{'colite':{'command':str(binary),'args':['mcp','serve','--stdio']}}},'tools':tools(),'doctor':request({'operation':'doctor'})}
 if action=='copy':copies.append(value['text']);return {'copied':True}
 if action in ['open_result','open_folder']:commands.append({'name':action,'payload':value});return {'opened':True}
 raise RuntimeError('Unexpected UI action '+action)
class Handler(http.server.BaseHTTPRequestHandler):
 def do_GET(self):
  relative=urlparse(self.path).path.lstrip('/');file=resources/relative
  try:
   if not file.resolve().is_relative_to(resources.resolve()):raise ValueError('Outside resources')
   data=file.read_bytes();self.send_response(200);self.send_header('Content-Type',(mimetypes.guess_type(file)[0]or'application/octet-stream')+'; charset=utf-8');self.end_headers();self.wfile.write(data)
  except Exception:self.send_error(404)
 def do_POST(self):
  try:
   message=json.loads(self.rfile.read(int(self.headers['Content-Length'])));value={'result':invoke(message['name'],message.get('parameters')or{})}
  except Exception as exc:value={'error':str(exc)}
  body=json.dumps(value,ensure_ascii=False).encode();self.send_response(200);self.send_header('Content-Type','application/json; charset=utf-8');self.send_header('Content-Length',str(len(body)));self.end_headers();self.wfile.write(body)
 def log_message(self,*args):pass
server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start()
try:
 helper=root/'gui-test';source=Path(__file__).with_suffix('.swift');subprocess.run(['xcrun','swiftc','-O',str(source),'-o',str(helper)],check=True,timeout=90)
 p=subprocess.run([str(helper),f'http://127.0.0.1:{server.server_address[1]}',str(root)],capture_output=True,text=True,timeout=240)
 (root/'native-output.txt').write_text(p.stdout+'\n'+p.stderr)
 report=json.loads((root/'gui-results.json').read_text())
 if report['ok']:
  assert len(copies)>=2 and 'data-colite-' in copies[0] and 'mcpServers' in copies[1]
  assert 'Edited in workbench' in (root/'saved.html').read_text()
  report['checks']+=['Copy for AI sends selected spec','MCP config uses packaged executable path','Saved HTML preserves edits'];report['checks_passed']=len(report['checks'])
 (root/'gui-results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');(root/'clipboard-records.json').write_text(json.dumps(copies,ensure_ascii=False,indent=2)+'\n');(root/'ipc-calls.json').write_text(json.dumps(commands,ensure_ascii=False,indent=2)+'\n');print(json.dumps(report,ensure_ascii=False,indent=2));sys.exit(0 if report['ok']else 1)
finally:server.shutdown()
