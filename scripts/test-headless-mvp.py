#!/usr/bin/env python3
"""End-to-end MVP checks against a packaged COLite executable (Python stdlib only).
All generated files are retained in a newly created --output directory.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import sys
import zipfile

REPO = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--binary', required=True, type=Path)
parser.add_argument('--output', required=True, type=Path)
args = parser.parse_args()
binary = args.binary.resolve()
root = args.output.resolve()
root.mkdir(parents=True, exist_ok=False)
checks = []


def check(name, condition):
    if not condition:
        raise AssertionError(name)
    checks.append(name)


def command(*argv, code=0, stdin=None, environment=None):
    env = dict(os.environ)
    if environment:
        env.update(environment)
    p = subprocess.run([str(binary), *map(str, argv)], input=stdin, text=True,
                       capture_output=True, timeout=180, env=env)
    if p.returncode != code:
        raise AssertionError(f'{argv}: exit {p.returncode}, expected {code}: {p.stdout}\n{p.stderr}')
    if p.stdout.strip():
        return json.loads(p.stdout)
    return json.loads(p.stderr)


def result(*argv, **kwargs):
    reply = command(*argv, **kwargs)
    check('success: ' + str(argv[0]), reply['ok'] and reply['schema_version'] == 1)
    return reply['result']


def rewrite(source, target, edits):
    with zipfile.ZipFile(source) as original, zipfile.ZipFile(target, 'w', zipfile.ZIP_DEFLATED) as out:
        for item in original.infolist():
            out.writestr(item.filename, edits.pop(item.filename, original.read(item.filename)))
        for name, data in edits.items():
            out.writestr(name, data)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


try:
    # The same DOCX exercises paragraph order, explicit page breaks, a table,
    # XML entities, heading metadata, CJK text, and font declarations.
    doc = root / 'report.docx'
    xml = '''<?xml version="1.0" encoding="UTF-8"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
<w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="Arial"/></w:rPr><w:t>COLite First page</w:t></w:r></w:p>
<w:p><w:r><w:t>中文 日本語 한국어 &amp; </w:t></w:r><w:r><w:t>ordered runs</w:t></w:r></w:p>
<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2400"/><w:gridCol w:w="2400"/></w:tblGrid><w:tr><w:tc><w:tcPr/><w:p><w:r><w:t>Cell A</w:t></w:r></w:p></w:tc><w:tc><w:tcPr/><w:p><w:r><w:t>Cell B</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
<w:p><w:r><w:br w:type="page"/><w:t>COLite Second page</w:t></w:r></w:p>
<w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr>
</w:body></w:document>'''
    rewrite(REPO / 'tests/corpus/cjk.docx', doc, {'word/document.xml': xml})
    missing = root / 'missing-font.docx'
    rewrite(doc, missing, {'word/document.xml': xml.replace('Arial', 'COLiteMissingFont987654321')})
    sheet = root / 'formulas.xlsx'
    subprocess.run([sys.executable, str(REPO / 'tests/harness/gen/mkxlsx.py'), str(sheet)], check=True)
    temp_sheet = root / 'sheet-temp.xlsx'
    sheet_xml = '''<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData><row r="1"><c r="A1"><v>2</v></c><c r="B1"><v>3</v></c><c r="C1"><f>A1*B1</f><v>6</v></c></row></sheetData></worksheet>'''
    rewrite(sheet, temp_sheet, {'xl/worksheets/sheet1.xml': sheet_xml})
    temp_sheet.replace(sheet)
    original = digest(doc)
    data = result('extract', doc, '--format', 'json')
    check('Word CJK, entities and run order', '中文 日本語 한국어 & ordered runs' in data['text'])
    check('Word heading', data['blocks'][0]['heading_level'] == 1)
    check('Word table', any(b['type'] == 'table' and 'Cell A' in json.dumps(b) for b in data['blocks']))
    cells = result('extract', sheet)['sheets'][0]['cells']
    check('Excel addresses, formula and cached value', any(c['address'] == 'C1' and c['formula'] == 'A1*B1' and c['value'] == 6 for c in cells))
    check('PPT slide structure', len(result('extract', REPO / 'tests/corpus/slides.pptx')['slides']) > 0)
    pdf = root / 'report.pdf'
    result('convert', doc, '--to', 'pdf', '-o', pdf)
    check('Office source preserved', digest(doc) == original)
    check('PDF header', pdf.read_bytes().startswith(b'%PDF-'))
    info = result('info', pdf)
    check('Exact PDF page count', info['page_count'] == 2)
    check('Office layout page count', result('info', doc, '--layout')['page_count'] == 2)
    page2 = result('extract', pdf, '--pages', '2')
    check('PDF text and page selection', len(page2['pages']) == 1 and 'Second page' in page2['text'] and 'First page' not in page2['text'])
    split = root / 'second.pdf'
    result('pdf', 'split', pdf, '--pages', '2', '-o', split)
    check('Split page count', result('info', split)['page_count'] == 1)
    check('Split page content', 'Second page' in result('extract', split)['text'])
    merged = root / 'merged.pdf'
    result('pdf', 'merge', split, pdf, '-o', merged)
    check('Merge page count', result('info', merged)['page_count'] == 3)
    merged_text = result('extract', merged)['text']
    check('Merge input order', merged_text.index('Second page') < merged_text.index('First page'))
    rendered = root / 'pages'
    images = result('render', doc, '--dpi', '150', '-o', rendered)
    pngs = sorted(rendered.glob('*.png'))
    check('Render all pages', len(pngs) == 2)
    check('150 DPI page dimensions', all(struct.unpack('>II', p.read_bytes()[16:24]) == (1275, 1650) for p in pngs))
    result('render', pdf, '--pages', '2', '--dpi', '72', '-o', root / 'selected-page')
    check('Render selected page', len(list((root / 'selected-page').glob('*.png'))) == 1)
    prior = digest(pdf)
    error = command('convert', doc, '--to', 'pdf', '-o', pdf, code=6)
    check('Existing output rejected', error['error']['code'] == 'OUTPUT_CONFLICT' and digest(pdf) == prior)
    result('convert', doc, '--to', 'pdf', '-o', pdf, '--overwrite')
    check('Explicit overwrite preserves input', digest(doc) == original)
    error = command('render', doc, '-o', rendered, code=6)
    check('Existing render directory rejected', error['error']['code'] == 'OUTPUT_CONFLICT' and len(pngs) == 2)
    for selection in ['0', '3', '2-1', '1,1', 'nope']:
        error = command('pdf', 'split', pdf, '--pages', selection, '-o', root / 'invalid.pdf', code=2)
        check('Invalid range: ' + selection, error['error']['code'] == 'INVALID_ARGUMENT' and not (root / 'invalid.pdf').exists())
    fonts = result('fonts', 'list', '--json')
    check('System fonts available', fonts['family_count'] > 0)
    fonts = result('fonts', 'inspect', missing)
    check('Missing font detected', 'COLiteMissingFont987654321' in json.dumps(fonts['missing_families']))
    check('Font substitution uncertainty preserved', fonts['actual_substitutions'] is None and fonts['glyph_coverage'] is None)
    check('Capabilities headless', result('capabilities')['headless'])
    check('Doctor healthy', result('doctor', environment={'PATH': '/usr/bin:/bin'})['healthy'])
    # A broken runtime must be reported, without ever trying to open a UI.
    check('Unavailable runtime capability', not result('capabilities', environment={'COLITE_NODE': str(root / 'absent-node')})['operations']['pdf_merge']['available'])
    error = command('info', pdf, environment={'COLITE_NODE': str(root / 'absent-node')}, code=4)
    check('Unavailable runtime error', error['error']['code'] == 'DEPENDENCY_UNAVAILABLE')
    error = command('unknown-command', code=2)
    check('Unknown command fails headlessly', error['error']['code'] == 'INVALID_ARGUMENT')
    broken = root / 'broken.docx'
    broken.write_text('not a zip')
    check('Malformed OOXML fails', command('extract', broken, code=3)['error']['code'] == 'INVALID_DOCUMENT')
    request = {'operation': 'extract', 'path': str(doc)}
    check('JSON request parity', result('request', '--input', '-', stdin=json.dumps(request)) == data)
    jobs = [request, {'operation': 'info', 'path': str(root / 'absent.docx')}, {'operation': 'info', 'path': str(pdf)}]
    batch = command('batch', '--input', '-', stdin=json.dumps(jobs), code=7)
    check('Batch continues after failure', len(batch['results']) == 3 and batch['results'][0]['ok'] and not batch['results'][1]['ok'] and batch['results'][2]['ok'])
    calls = [
        ('document_inspect', {'path': str(pdf)}),
        ('document_read', {'path': str(doc)}),
        ('document_convert', {'input': str(sheet), 'output': str(root / 'mcp-sheet.pdf')}),
        ('document_render', {'path': str(pdf), 'output': str(root / 'mcp-render'), 'pages': '1', 'dpi': 72}),
        ('pdf_merge', {'inputs': [str(split), str(split)], 'output': str(root / 'mcp-merge.pdf')}),
        ('pdf_extract', {'path': str(pdf), 'pages': '1', 'output': str(root / 'mcp-split.pdf')}),
        ('font_inspect', {'path': str(missing)}),
        ('fonts_list', {}),
        ('system_doctor', {}),
        ('system_capabilities', {}),
        ('document_read', {'path': str(root / 'absent.docx')}),
    ]
    messages = [
        {'jsonrpc': '2.0', 'id': 1, 'method': 'initialize', 'params': {'protocolVersion': '2025-11-25', 'capabilities': {}, 'clientInfo': {'name': 'mvp-test', 'version': '1'}}},
        {'jsonrpc': '2.0', 'method': 'notifications/initialized'},
        {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/list'},
    ]
    for i, (name, arguments) in enumerate(calls, 3):
        messages.append({'jsonrpc': '2.0', 'id': i, 'method': 'tools/call', 'params': {'name': name, 'arguments': arguments}})
    p = subprocess.run([str(binary), 'mcp', 'serve', '--stdio'], input=''.join(json.dumps(m) + '\n' for m in messages), text=True, capture_output=True, timeout=180)
    replies = [json.loads(line) for line in p.stdout.splitlines()]
    check('MCP stdout is only protocol', p.returncode == 0 and len(replies) == len(messages) - 1)
    tools = {t['name'] for t in replies[1]['result']['tools']}
    check('Semantic MCP tool discovery', {name for name, _ in calls}.issubset(tools))
    for reply, (name, _) in zip(replies[2:-1], calls[:-1]):
        check('MCP ' + name, not reply['result']['isError'] and reply['result']['structuredContent']['ok'])
    check('MCP/CLI structure parity', replies[3]['result']['structuredContent']['result'] == data)
    check('MCP structured error', replies[-1]['result']['isError'] and replies[-1]['result']['structuredContent']['error']['code'] == 'INPUT_ERROR')
    check('Legacy CLI inspect', command('inspect', doc)['format'] == 'docx')
    report = {'ok': True, 'checks_passed': len(checks), 'checks': checks, 'binary': str(binary), 'artifacts': str(root)}
except Exception as exc:
    report = {'ok': False, 'checks_passed': len(checks), 'checks': checks, 'error': str(exc), 'binary': str(binary), 'artifacts': str(root)}
(root / 'results.json').write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False, indent=2))
sys.exit(0 if report['ok'] else 1)
