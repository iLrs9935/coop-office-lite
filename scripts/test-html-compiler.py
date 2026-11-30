#!/usr/bin/env python3
"""Packaged HTML compiler acceptance. Python stdlib only; generated files are retained."""
import argparse, hashlib, http.server, json, os, subprocess, sys, threading, unicodedata, zipfile
from pathlib import Path
from xml.etree import ElementTree as ET
p=argparse.ArgumentParser(description=__doc__);p.add_argument('--binary',required=True,type=Path);p.add_argument('--output',required=True,type=Path);args=p.parse_args()
binary=args.binary.resolve();root=args.output.resolve();root.mkdir(parents=True,exist_ok=False);checks=[]
NS={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main','p':'http://schemas.openxmlformats.org/presentationml/2006/main','a':'http://schemas.openxmlformats.org/drawingml/2006/main','s':'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
def check(name,value):
 if not value:raise AssertionError(name)
 checks.append(name)
def run(*arguments,code=0,stdin=None,env=None):
 process=subprocess.run([str(binary),*map(str,arguments)],input=stdin,capture_output=True,text=True,timeout=180,env={**os.environ,**(env or {})})
 if process.returncode!=code:raise AssertionError(f'{arguments}: exit={process.returncode} expected={code} stdout={process.stdout[:1200]} stderr={process.stderr[:1200]}')
 return json.loads(process.stdout or process.stderr)
def result(*arguments,**kwargs):
 value=run(*arguments,**kwargs);check('success: '+str(arguments[0]),value['ok']);return value['result']
def xml(package,name):return ET.fromstring(package.read(name))
def sha(file):return hashlib.sha256(file.read_bytes()).hexdigest()
server=None
try:
 resources=binary.parents[1]/'Resources/compiler/examples'
 check('Installed spec/templates/font license',all((resources/name).is_file() for name in ['comprehensive.html','assets/mark.svg','assets/demo-font.ttf','assets/FONT-LICENSE.txt']))
 spec=run('spec','--target','pptx','--format','json');check('Versioned target spec',spec['version']=='1.0.0' and spec['target']=='pptx' and 'minimal_html' in spec['capabilities'])
 example=resources/'comprehensive.html';original=sha(example)
 data=result('compile',example,'--to','pdf,docx,pptx,xlsx,md','--output-dir',root/'compiled','--json',env={'PATH':'/usr/bin:/bin'})
 check('Five formats succeed from packaged resources',data['succeeded']==5 and data['failed']==0 and data['status']=='success')
 outputs={item['target']:Path(item['path']) for item in data['results']};check('Source preserved',sha(example)==original)
 check('All artifacts valid size',all(path.is_file() and path.stat().st_size>100 for path in outputs.values()))
 check('PDF header',outputs['pdf'].read_bytes().startswith(b'%PDF-'))
 pdf=result('info',outputs['pdf']);check('Multi-page PDF',pdf['page_count']>=2)
 text=result('extract',outputs['pdf'])['text'];text=unicodedata.normalize('NFKC',text)
 check('Searchable multilingual PDF',all(value in text for value in ['运营报告','日本語','한국어','Business Report']))
 check('Per-target PDF selection', 'Native editable shapes' not in text and '可编辑的内容与数据' not in text)
 with zipfile.ZipFile(outputs['docx']) as z:
  doc=xml(z,'word/document.xml');check('Native Word paragraphs and text',len(doc.findall('.//w:p',NS))>=15 and '运营报告' in ''.join(doc.itertext()))
  check('Word heading levels',len(doc.findall('.//w:outlineLvl',NS))>=2)
  check('Native Word tables',len(doc.findall('.//w:tbl',NS))>=3)
  check('Word merged cells',len(doc.findall('.//w:gridSpan',NS))>=1)
  check('Word lists and breaks',bool(doc.findall('.//w:numPr',NS)) and bool(doc.findall('.//w:br',NS)))
  check('Word images stay local illustrations',len(doc.findall('.//w:drawing',NS))>=1 and len(doc.findall('.//w:t',NS))>len(doc.findall('.//w:drawing',NS)))
  check('Word native hyperlinks',bool(doc.findall('.//w:hyperlink',NS)))
  check('Word package rels',all(v in z.namelist() for v in ['word/styles.xml','word/numbering.xml','word/_rels/document.xml.rels']))
 with zipfile.ZipFile(outputs['pptx']) as z:
  presentation=xml(z,'ppt/presentation.xml');slides=[name for name in z.namelist() if name.startswith('ppt/slides/slide') and name.endswith('.xml')]
  check('Two native slides',len(slides)==2 and len(presentation.findall('.//p:sldId',NS))==2)
  trees=[xml(z,name) for name in slides];check('Native PPT text boxes',sum(len(tree.findall('.//p:sp',NS)) for tree in trees)>=4)
  check('Native PPT tables',sum(len(tree.findall('.//a:tbl',NS)) for tree in trees)>=1)
  check('PPT images only local elements',sum(len(tree.findall('.//p:pic',NS)) for tree in trees)>=1 and sum(len(tree.findall('.//a:t',NS)) for tree in trees)>6)
  check('Explicit slide canvas',presentation.find('p:sldSz',NS).get('cx')==str(960*9525))
 with zipfile.ZipFile(outputs['xlsx']) as z:
  workbook=xml(z,'xl/workbook.xml');sheets=workbook.findall('.//s:sheet',NS);check('Worksheet names', [v.get('name') for v in sheets]==['预算','计划'])
  budget=xml(z,'xl/worksheets/sheet1.xml');schedule=xml(z,'xl/worksheets/sheet2.xml')
  check('Native Excel formulas', [v.text for v in budget.findall('.//s:f',NS)]==['B2*C2','B3*C3','SUM(D2:D3)'])
  numeric=budget.find('.//s:c[@r="B2"]',NS);check('Numbers are not strings',numeric.get('t') is None and numeric.find('s:v',NS).text=='3')
  check('Native booleans',schedule.find('.//s:c[@r="C2"]',NS).get('t')=='b' and schedule.find('.//s:c[@r="C2"]/s:v',NS).text=='1')
  check('Date serial and format',schedule.find('.//s:c[@r="A2"]',NS).get('t') is None and 'yyyy-mm-dd' in z.read('xl/styles.xml').decode())
  check('Native worksheet merges',bool(budget.findall('.//s:mergeCell',NS)))
 md=outputs['md'].read_text();check('Markdown semantics', '# 2026' in md and '**COLite**' in md and '| 项目 |' in md and 'https://example.com' in md)
 check('SVG fallback is explicitly reported',any(item['target']=='docx' and item['elements']['rasterized'] for item in data['results']))
 check('Local font embedding limit reported',any(w['code']=='LOCAL_FONT_NOT_EMBEDDED' for w in data['warnings']))
 # Existing core must be able to read and lay out every generated Office format.
 for target in ['docx','pptx','xlsx']:
  check('Existing extractor reads '+target,bool(result('extract',outputs[target])['text']))
  out=root/(target+'-layout.pdf');result('convert',outputs[target],'--to','pdf','-o',out)
  check('Existing converter renders '+target,result('info',out)['page_count']>=1)
 result('render',outputs['pptx'],'--pages','1','--dpi','96','-o',root/'ppt-preview')
 result('render',outputs['docx'],'--pages','1','--dpi','96','-o',root/'doc-preview')
 check('Existing page renderer',len(list((root/'ppt-preview').glob('*.png')))==1 and len(list((root/'doc-preview').glob('*.png')))==1)
 plain='<h1>Plain document</h1><p>No spreadsheet table</p>'
 partial=run('compile','-','--to','md,xlsx','--output-dir',root/'partial',stdin=plain,code=7)
 check('Partial failures keep successful output',not partial['ok'] and partial['result']['succeeded']==1 and partial['result']['failed']==1 and (root/'partial/document.md').is_file() and not(root/'partial/document.xlsx').exists())
 check('XLSX failure is explicit',partial['result']['results'][1]['error']['code']=='UNSUPPORTED_FORMAT')
 conflict=run('compile',example,'--to','md','-o',outputs['md'],code=6);check('No implicit overwrite',conflict['result']['results'][0]['error']['code']=='OUTPUT_CONFLICT')
 result('compile','-','--to','md','-o',outputs['md'],'--overwrite',stdin=plain);check('Explicit overwrite', 'Plain document' in outputs['md'].read_text())
 # Plain standard HTML; CSS classes, multiple types, SVG, recovery warnings, invalid inputs.
 simple='''<!doctype html><style>.unsupported{transform:rotate(5deg);filter:blur(1px)}td{border:1px solid blue}</style><h1>Plain HTML</h1><p class="unsupported">Style downgrade</p><blockquote>Quoted <code>inline</code></blockquote><pre><code>console.log("local")</code></pre><table data-colite-sheet="Values"><tr><td data-colite-type="date">2026-12-01</td><td data-colite-type="boolean">true</td><td>42</td></tr></table>'''
 simple_result=result('compile','-','--to','docx,xlsx,md','--output-dir',root/'plain',stdin=simple)
 check('CSS class downgrade reported',any(w['code']=='STYLE_DOWNGRADED' for w in simple_result['warnings']))
 simple_md=(root/'plain/document.md').read_text();check('Markdown code and quote', '```' in simple_md and '> Quoted' in simple_md and '` inline `' in simple_md)
 # Typed caches, precision, native styles and anonymous HTML text are independent of templates.
 edge_html='''<!doctype html><style>td{border:1px solid blue;vertical-align:top}p::before{content:"Generated"}.unsupported{colite-unknown-property:42}</style><p class="unsupported" data-colite-future="ignored">Edge cases</p><table><tr><td data-colite-type="text" data-colite-formula='"cached"' data-colite-value="cached">cached</td><td data-colite-type="boolean" data-colite-formula="1=1" data-colite-value="true">true</td><td data-colite-type="date" data-colite-formula="DATE(2026,12,1)" data-colite-value="2026-12-01">2026-12-01</td><td>123456789012345678</td></tr></table>'''
 edge=result('compile','-','--to','docx,xlsx,md','--output-dir',root/'edge',stdin=edge_html)
 with zipfile.ZipFile(root/'edge/document.xlsx') as z:
  sheet=xml(z,'xl/worksheets/sheet1.xml');cells=sheet.findall('.//s:c',NS)
  check('Typed formula caches',[c.get('t') for c in cells[:3]]==['str','b',None] and cells[0].find('s:v',NS).text=='cached' and cells[1].find('s:v',NS).text=='1')
  check('Long identifiers preserve precision',cells[3].get('t')=='inlineStr' and '123456789012345678' in ET.tostring(cells[3],encoding='unicode'))
  styles=z.read('xl/styles.xml').decode();check('Native cell border color and alignment','FF0000FF' in styles and 'vertical="top"' in styles)
 with zipfile.ZipFile(root/'edge/document.docx') as z:
  check('Word cell borders are not duplicated as paragraph borders',not xml(z,'word/document.xml').findall('.//w:tc/w:p/w:pPr/w:pBdr',NS))
 codes={w['code'] for w in edge['warnings']};check('Unknown CSS and extension warnings',{'CSS_UNSUPPORTED','UNKNOWN_EXTENSION','GENERATED_CONTENT_OMITTED','LONG_NUMBER_AS_TEXT'}.issubset(codes))
 result('compile','-','--to','pptx','--output-dir',root/'anonymous',stdin='Bare text <strong>inline text</strong><p>Wrapped paragraph</p>Trailing text')
 anonymous=result('extract',root/'anonymous/document.pptx')['text'];check('Anonymous HTML text remains editable','Bare text' in anonymous and 'inline text' in anonymous and 'Trailing text' in anonymous)
 invalid=run('compile','-','--to','xlsx','--output-dir',root/'invalid-date',stdin='<table><tr><td data-colite-type="date">2026-02-30</td></tr></table>',code=5)
 check('Invalid calendar date fails explicitly',not invalid['ok'] and 'Invalid calendar date' in invalid['result']['results'][0]['error']['message'])
 bad=run('compile','-','--to','pdf','-o',root/'bad.pdf',stdin=' ',code=2);check('Empty HTML errors',bad['error']['code']=='INVALID_ARGUMENT')
 bad=run('compile','-','--to','nope','-o',root/'bad.nope',stdin=plain,code=2);check('Unknown target errors',bad['error']['code']=='INVALID_ARGUMENT')
 (root/'invalid.html').write_bytes(b'\xff\xfe\x00');check('Invalid UTF8 errors',run('compile',root/'invalid.html','--to','md',code=3)['error']['code']=='INVALID_DOCUMENT')
 # No JavaScript, network or files outside the explicitly authorized resource root.
 hits=[]
 class Handler(http.server.BaseHTTPRequestHandler):
  def do_GET(self):hits.append(self.path);self.send_response(200);self.end_headers();self.wfile.write(b'blocked')
  def log_message(self,*args):pass
 server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler);threading.Thread(target=server.serve_forever,daemon=True).start();port=server.server_address[1]
 assets=root/'security';assets.mkdir();secret=root/'secret.svg';secret.write_text('<svg xmlns="http://www.w3.org/2000/svg"><text>PRIVATE SENTINEL</text></svg>');(assets/'escape.svg').symlink_to(secret)
 unsafe=f'''<!doctype html><h1>Safe document</h1><p id="text">Original content</p><script>document.getElementById('text').textContent='SCRIPT EXECUTED';fetch('http://127.0.0.1:{port}/script')</script><img src="http://127.0.0.1:{port}/image"><img src="../secret.svg"><img src="escape.svg"><img src="file:///etc/passwd"><link rel="stylesheet" href="http://127.0.0.1:{port}/style"><p onclick="alert(1)">Inert event</p>'''
 security=result('compile','-','--base-dir',assets,'--to','pdf,docx,md','--output-dir',root/'safe-output',stdin=unsafe)
 safe_text=unicodedata.normalize('NFKC',result('extract',root/'safe-output/document.pdf')['text'])
 check('Document scripts never execute','Original content' in safe_text and 'SCRIPT EXECUTED' not in safe_text)
 check('Network is never contacted',hits==[])
 check('Out-of-scope resources rejected',sum(w['code']=='RESOURCE_BLOCKED' for w in security['warnings'])>=4)
 check('Blocked content reported',any(w['code']=='ELEMENT_REMOVED' for w in security['warnings']) and any(w['code']=='STYLESHEET_BLOCKED' for w in security['warnings']))
 # MCP stdio, real protocol with structured spec/compile/read operations.
 calls=[('document_compile_spec',{'target':'xlsx'}),('document_compile',{'html':'<h1>MCP compiled</h1><table><tr><td data-colite-type="number">7</td></tr></table>','targets':['docx','xlsx','md'],'output_dir':str(root/'mcp')}),('document_compile',{'html':plain,'targets':['md','xlsx'],'output_dir':str(root/'mcp-partial')}),('document_inspect',{'path':str(root/'mcp/document.docx')})]
 messages=[{'jsonrpc':'2.0','id':1,'method':'initialize','params':{'protocolVersion':'2025-11-25','capabilities':{},'clientInfo':{'name':'compiler-test','version':'1'}}},{'jsonrpc':'2.0','method':'notifications/initialized'},{'jsonrpc':'2.0','id':2,'method':'tools/list'}]
 messages += [{'jsonrpc':'2.0','id':i+3,'method':'tools/call','params':{'name':name,'arguments':arguments}}for i,(name,arguments)in enumerate(calls)]
 process=subprocess.run([str(binary),'mcp','serve','--stdio'],input=''.join(json.dumps(m)+'\n' for m in messages),capture_output=True,text=True,timeout=180)
 replies=[json.loads(line)for line in process.stdout.splitlines()];check('MCP protocol stdout',process.returncode==0 and len(replies)==len(messages)-1)
 tools={v['name']for v in replies[1]['result']['tools']};check('Compiler tools discovered',{'document_compile','document_compile_spec'}.issubset(tools))
 check('MCP target spec',replies[2]['result']['structuredContent']['result']['target']=='xlsx')
 check('MCP compilation succeeds',not replies[3]['result']['isError'] and replies[3]['result']['structuredContent']['result']['succeeded']==3)
 check('MCP partial failure preserves result',replies[4]['result']['isError'] and replies[4]['result']['structuredContent']['result']['status']=='partial')
 check('MCP output inspected',replies[5]['result']['structuredContent']['result']['format']=='docx')
 (root/'mcp-results.json').write_text(json.dumps(replies,ensure_ascii=False,indent=2)+'\n')
 # Every advertised built-in example is executable for its declared formats.
 for name,target in [('report','pdf'),('document','docx'),('presentation','pptx'),('spreadsheet','xlsx'),('markdown','md')]:
  value=result('compile',resources/(name+'.html'),'--to',target,'--output-dir',root/'examples'/name);check('Packaged example: '+name,value['succeeded']==1)
 capabilities=result('capabilities');check('Compiler capability advertised',capabilities['operations']['compile']['pdf_available'] and capabilities['operations']['compile']['spec_version']=='1.0.0')
 check('Packaged doctor healthy',result('doctor',env={'PATH':'/usr/bin:/bin'})['healthy'])
 report={'ok':True,'checks_passed':len(checks),'checks':checks,'binary':str(binary),'artifacts':str(root)}
except Exception as error:report={'ok':False,'checks_passed':len(checks),'checks':checks,'error':str(error),'binary':str(binary),'artifacts':str(root)}
finally:
 if server:server.shutdown()
(root/'results.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n');print(json.dumps(report,ensure_ascii=False,indent=2));sys.exit(0 if report['ok']else 1)
