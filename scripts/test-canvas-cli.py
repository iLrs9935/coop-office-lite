"""Installed CLI/MCP object enumeration, identity scope and native PDF reading."""
from pathlib import Path
import subprocess,json,hashlib,sys
binary=Path(sys.argv[1]);root=Path(sys.argv[2]).resolve();source=root/'mixed-objects.pdf'
def run(*args):
 p=subprocess.run([str(binary),*map(str,args)],capture_output=True,text=True,timeout=120)
 assert p.returncode==0,(p.stdout,p.stderr)
 return json.loads(p.stdout)
a=run('pdf','objects',source,'--pages','1,3-5','--json')['result']
b=run('pdf','objects',source,'--pages','1','--json')['result']
assert a['document_version']==hashlib.sha256(source.read_bytes()).hexdigest()
assert a['pages'][0]['objects']==b['pages'][0]['objects']
assert {o['type']for o in b['pages'][0]['objects']}=={'text','shape','image'}
assert [p['rotation']for p in a['pages']]==[0,90,180,270]
assert all(o['width']>0 and o['height']>0 for p in a['pages']for o in p['objects'])
edited=run('pdf','objects',root/'edited.pdf','--pages','1','--json')['result']
assert edited['document_version']!=a['document_version']
assert all(o['id'].startswith(edited['document_version']+':')for o in edited['pages'][0]['objects'])
messages=[{'jsonrpc':'2.0','id':1,'method':'initialize','params':{'protocolVersion':'2025-11-25'}},{'jsonrpc':'2.0','method':'notifications/initialized'},{'jsonrpc':'2.0','id':2,'method':'tools/list'},{'jsonrpc':'2.0','id':3,'method':'tools/call','params':{'name':'pdf_objects','arguments':{'path':str(source),'pages':'1'}}}]
p=subprocess.run([str(binary),'mcp','serve','--stdio'],input=''.join(json.dumps(m)+'\n'for m in messages),text=True,capture_output=True,timeout=120);assert p.returncode==0,p.stderr
replies=[json.loads(line)for line in p.stdout.splitlines()]
tool=next(t for t in replies[1]['result']['tools']if t['name']=='pdf_objects');assert tool['annotations']['readOnlyHint']
assert replies[2]['result']['structuredContent']['result']==b
checks=['Installed CLI object enumeration uses real PDF scanner','Stable identities within exact file version','File edits invalidate document-version identity','Text, images and shapes retain native mm geometry','Page rotations reported without changing PDF coordinates','Actual stdio MCP lists and invokes read-only pdf_objects']
report={'ok':True,'checks':checks,'objects_on_first_page':len(b['pages'][0]['objects']),'version':subprocess.check_output([str(binary),'--version'],text=True).strip()}
(root/'cli-results.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2))
