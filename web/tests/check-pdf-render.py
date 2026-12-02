"""Validate full font embedding and actual raster ink in a generated report."""
import re
import subprocess
import sys
import tempfile
import pathlib
import xml.etree.ElementTree as ET

path = sys.argv[1]
fonts = subprocess.check_output(['pdffonts', path], text=True)
rows = [line.split() for line in fonts.splitlines()[2:] if line.strip()]
assert rows, 'No embedded report fonts'
for row in rows:
    assert row[-5:-2] == ['yes', 'no', 'yes'], 'Expected fully embedded searchable font: ' + ' '.join(row)
# Render every page, not only the cover. Compare visible ink with independent
# Poppler text positions; a searchable but invisible CJK glyph is a failure.
def check_page_ink(index, page):
    words = page.findall('.//{*}word')
    with tempfile.TemporaryDirectory() as tmp:
        prefix = str(pathlib.Path(tmp) / 'page')
        subprocess.run(['pdftoppm','-f',str(index),'-l',str(index),'-r','144','-gray','-singlefile',path,prefix], check=True)
        raw = pathlib.Path(prefix+'.pgm').read_bytes()
        m = re.match(rb'P5\s+(\d+)\s+(\d+)\s+255\n',raw)
        assert m, 'Invalid grayscale raster'
        w,h = map(int,m.groups())
        pixels = raw[m.end():]
        assert len(pixels) == w*h
        sx,sy = w/float(page.attrib['width']),h/float(page.attrib['height'])
        checked = 0
        for word in words:
            label = ''.join(word.itertext()).strip()
            if len(label)<2 or not any(c.isalnum() for c in label):
                continue
            x0=max(0,int(float(word.attrib['xMin'])*sx))
            x1=min(w,int(float(word.attrib['xMax'])*sx+1))
            y0=max(0,int(float(word.attrib['yMin'])*sy))
            y1=min(h,int(float(word.attrib['yMax'])*sy+1))
            if x1<=x0 or y1<=y0:
                continue
            dark=sum(v<200 for y in range(y0,y1) for v in pixels[y*w+x0:y*w+x1])
            assert dark>=max(3,(x1-x0)*(y1-y0)*0.015), f'Missing rendered ink on page {index}: {label}'
            checked+=1
        assert checked>=5, f'Insufficient visible words checked on page {index}'
# Check every generated page for page bounds, text ink and page numbering.
all_bbox = subprocess.check_output(['pdftotext','-bbox',path,'-'])
all_pages = ET.fromstring(all_bbox).findall('.//{*}page')
assert all_pages, 'No report pages'
for index,p in enumerate(all_pages,1):
    words = p.findall('.//{*}word')
    assert len(words)>=12, f'Unexpected blank page {index}'
    if index==1: assert len(words)>=20, 'Expected report header and statistics'
    check_page_ink(index,p)
    pw,ph = float(p.attrib['width']),float(p.attrib['height'])
    for word in words:
        x0,y0,x1,y1 = (float(word.attrib[k]) for k in ['xMin','yMin','xMax','yMax'])
        assert x0>=30 and x1<=pw-30 and y0>=20 and y1<=ph-15, f'Text outside safe page area {index}: {"".join(word.itertext())}'
    page_text = subprocess.check_output(['pdftotext','-f',str(index),'-l',str(index),path,'-'],text=True)
    # Explicit glyph positioning may cause extractors to insert whitespace.
    # Normalize whitespace only; wrong Unicode characters still fail.
    normalized=re.sub(r'\s+','',page_text)
    assert f'{index}/{len(all_pages)}' in normalized, f'Missing or wrong page number {index}'
    assert 'TradeGo2.0' in normalized, f'Header/footer numeric character mapping failed on page {index}'
print('PASS: fully embedded Unicode font, rendered PDF text areas, all-page text bounds and page numbering')
