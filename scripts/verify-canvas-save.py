"""Apply the editor's real binary change stream with the shipped x2t and inspect PDF content."""
from pathlib import Path
from xml.sax.saxutils import escape
from pypdf import PdfReader
from PIL import Image,ImageChops
import shutil,subprocess,json,sys
root=Path(sys.argv[1]).resolve();resources=Path(sys.argv[2] if len(sys.argv)>2 else '/Applications/COLite.app/Contents/Resources')
work=root/'save';work.mkdir(exist_ok=True);(work/'changes').mkdir(exist_ok=True)
shutil.copyfile(root/'mixed-objects.pdf',work/'source.pdf');shutil.copyfile(root/'changes0.bin',work/'changes/changes0.bin')
binary=resources/'binaries/x2t';output=root/'edited.pdf'
params=work/'apply.xml';params.write_text(f'''<TaskQueueDataConvert>
<m_sFileFrom>{escape(str(work/'source.pdf'))}</m_sFileFrom>
<m_sFileTo>{escape(str(output))}</m_sFileTo>
<m_nFormatFrom>513</m_nFormatFrom><m_nFormatTo>513</m_nFormatTo>
<m_bFromChanges>true</m_bFromChanges><m_bDontSaveAdditional>true</m_bDontSaveAdditional>
<m_bEmbeddedFonts>true</m_bEmbeddedFonts><m_sFontDir>{escape(str(resources/'binaries/fonts'))}</m_sFontDir>
<m_sAllFontsPath>{escape(str(resources/'binaries/AllFonts.js'))}</m_sAllFontsPath>
<m_sTempDir>{escape(str(work))}</m_sTempDir>
<options><allowNetworkRequest>false</allowNetworkRequest><allowPrivateIP>false</allowPrivateIP></options>
</TaskQueueDataConvert>''')
run=subprocess.run([str(binary),str(params)],cwd=binary.parent,text=True,capture_output=True,timeout=120)
(work/'converter.log').write_text(run.stdout+'\n'+run.stderr)
assert run.returncode==0,run
original=PdfReader(root/'mixed-objects.pdf');edited=PdfReader(output)
assert len(edited.pages)==len(original.pages)==5
checks=['Saved PDF reopens with five pages']
for i in range(5):
 text=edited.pages[i].extract_text()
 assert 'Canvas PDF verification' in text and 'Original editable text' in text,(i,text)
checks.append('Original text remains selectable on edited and untouched pages')
assert 'CanvasTextEdit' in edited.pages[0].extract_text()
checks.append('Keyboard text edit survives save and reopen')
def image_streams(node,seen=None):
 seen=seen or set();count=0
 if hasattr(node,'get_object'):node=node.get_object()
 key=id(node)
 if key in seen:return 0
 seen.add(key)
 if isinstance(node,dict):
  if node.get('/Subtype')=='/Image':count+=1
  for value in node.values():count+=image_streams(value,seen)
 elif isinstance(node,list):
  for value in node:count+=image_streams(value,seen)
 return count
assert image_streams(edited.pages[0]['/Resources'])>=2
checks.append('Edited page retains independent native image objects')
assert not edited.pages[0].get('/Annots')
checks.append('Selection handles and workspace guides create no PDF annotations')
for i in range(1,5):
 assert original.pages[i].get_contents().get_data()==edited.pages[i].get_contents().get_data(),i
 assert [im.data for im in original.pages[i].images]==[im.data for im in edited.pages[i].images],i
checks.append('All untouched page content streams and image bytes preserved')
for name in ['mixed-objects','edited']:
 subprocess.run(['pdftoppm','-scale-to','1200','-png',str(root/(name+'.pdf')),str(root/name)],check=True,capture_output=True,timeout=60)
for i in range(2,6):
 a=Image.open(root/f'mixed-objects-{i}.png').convert('RGB');b=Image.open(root/f'edited-{i}.png').convert('RGB');assert ImageChops.difference(a,b).getbbox()is None,i
checks.append('Untouched pages render identically including 90/180/270 degree pages')
report={'ok':True,'checks':checks,'output':str(output),'bytes':output.stat().st_size}
(root/'save-results.json').write_text(json.dumps(report,indent=2));print(json.dumps(report,indent=2))
