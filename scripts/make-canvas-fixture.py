"""Mixed native PDF objects with one reused image and four page rotations."""
from pathlib import Path
from io import BytesIO
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.lib.utils import ImageReader
from PIL import Image, ImageDraw
from pypdf import PdfReader, PdfWriter
import sys
out=Path(sys.argv[1]);out.mkdir(parents=True,exist_ok=True)
repo=Path(__file__).resolve().parents[1]
pdfmetrics.registerFont(TTFont('CanvasTest',str(repo/'src/fonts/LiberationSans-Regular.ttf')))
image=Image.new('RGB',(240,160),'#345dd9');d=ImageDraw.Draw(image);d.ellipse((60,20,180,140),fill='#f3ca6b');image.save(out/'image.png')
replacement=Image.new('RGB',(200,200),'#e34d6b');ImageDraw.Draw(replacement).rectangle((45,45,155,155),fill='#172c49');replacement.save(out/'replacement.png')
data=BytesIO();c=canvas.Canvas(data,pagesize=(612,792))
for page in range(5):
 c.setFont('CanvasTest',24);c.drawString(64,710,'Canvas PDF verification')
 c.setFont('CanvasTest',12);c.drawString(64,675,'Original editable text - page '+str(page+1))
 for x in [64,240,416]:
  c.setFillColorRGB(.88,.91,.98);c.rect(x,500,100,90,fill=1,stroke=0)
  c.setFillColorRGB(.12,.2,.4);c.drawString(x+10,535,'Object '+str(x))
 c.drawImage(ImageReader(image),64,300,width=144,height=96)
 c.drawImage(ImageReader(image),304,300,width=144,height=96)
 c.setFont('CanvasTest',11);c.drawString(64,250,'Reused image instances must remain independent.')
 c.showPage()
c.save();reader=PdfReader(data);writer=PdfWriter()
for i,p in enumerate(reader.pages):
 if i>1:p.rotate((i-1)*90)
 writer.add_page(p)
writer.write(out/'mixed-objects.pdf')
