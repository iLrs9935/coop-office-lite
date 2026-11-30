// Local host for the PDF engine already shipped with the editor.
// One request per isolated process. stdout contains exactly one JSON result.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { performance } = require('node:perf_hooks');
const { createHash } = require('node:crypto');

// The scanner is the existing editor's native PDF object recognizer. IDs refer
// to this exact file version and scan, never to a mutable PDF object number.
function pageObjects(xmls, version, page) {
  const attr=(tag,key)=>{const m=new RegExp('\\b'+key+'="([^"]*)"').exec(tag||'');return m?Number(m[1]):0;};
  return xmls.map((xml,index)=>{
    const name=/^\s*(?:<\?xml[^>]*>\s*)?<([\w:]+)/.exec(xml)?.[1];
    const transform=/<a:xfrm\b[\s\S]*?<\/a:xfrm>/.exec(xml)?.[0]||'';
    const off=/<a:off\b[^>]*>/.exec(transform)?.[0],ext=/<a:ext\b[^>]*>/.exec(transform)?.[0];
    return {id:`${version}:${page+1}:${index}`,page:page+1,scan_index:index,
      type:name==='p:pic'?'image':name==='p:sp'?(xml.includes('<a:t>')?'text':'shape'):'complex',
      x:attr(off,'x')/36000,y:attr(off,'y')/36000,width:attr(ext,'cx')/36000,height:attr(ext,'cy')/36000,
      rotation:attr(transform.split('>')[0],'rot')/60000,
      editable:name==='p:sp'||name==='p:pic',
      text:[...xml.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map(m=>m[1].replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&')).join('')};
  });
}

function badSelection(message) {
  const error = new Error(message);
  error.code = "INVALID_ARGUMENT";
  return error;
}

function selectPages(selection, count) {
  if (!count) throw new Error('PDF contains no pages');
  if (selection === undefined || selection === null) return Array.from({ length: count }, (_, index) => index);
  const pages = [];
  for (const range of selection.split(',')) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(range);
    if (!match) throw badSelection('Pages must use numbers and ranges such as 1,3-5');
    const first = Number(match[1]);
    const last = Number(match[2] || match[1]);
    if (first < 1 || last < first || last > count) throw badSelection('Page range is outside the document');
    for (let page = first - 1; page < last; page++) {
      if (pages.includes(page)) throw badSelection('Page selections must not repeat pages');
      pages.push(page);
    }
  }
  return pages;
}

async function loadEngine(root) {
  let finish;
  const ready = new Promise((resolve) => { finish = resolve; });
  const context = {
    console: { log() {}, warn() {}, error: (...args) => process.stderr.write(args.join(' ') + '\n') },
    WebAssembly, TextDecoder, TextEncoder, Uint8Array, Uint8ClampedArray, Int8Array,
    Int16Array, Int32Array, Uint16Array, Uint32Array, Float32Array, Float64Array,
    ArrayBuffer, DataView, Promise, setTimeout, clearTimeout, performance, Response,
    fetch: async (name) => {
      if (String(name) !== 'drawingfile.wasm') throw new Error('Unexpected PDF engine resource');
      return new Response(fs.readFileSync(path.join(root, 'drawingfile.wasm')), {
        headers: { 'Content-Type': 'application/wasm' },
      });
    },
    AscViewer: { onLoadModule: () => finish() },
    navigator: { userAgent: 'colite-headless' },
    location: { protocol: 'https:' },
  };
  context.window = context;
  context.self = context;
  vm.createContext(context);
  vm.runInContext(`
    String.prototype.toUtf8 = function() {
      return new TextEncoder().encode(String(this) + '\\0');
    };
    String.prototype.fromUtf8 = function(bytes, start, length) {
      return new TextDecoder().decode(bytes.subarray(start, start + length));
    };
  `, context);
  vm.runInContext(fs.readFileSync(path.join(root, 'drawingfile.js'), 'utf8'), context, {
    filename: 'drawingfile.js', timeout: 15000,
  });
  let timer;
  try {
    await Promise.race([ready, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('PDF engine initialization timed out')), 15000);
    })]);
  } finally {
    clearTimeout(timer);
  }
  return context;
}

async function main() {
  const request = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const context = await loadEngine(request.engine);
  if (request.operation === "probe") {
    process.stdout.write(JSON.stringify({ ok: true, result: { ready: true } }) + "\n");
    return;
  }
  const document = new context.AscViewer.CDrawingFile();
  try {
    const inputBytes=fs.readFileSync(request.inputs[0]);
    const error = document.loadFromData(inputBytes);
    if (error) throw new Error(error === 4 ? 'Encrypted PDF requires a password' : 'Could not open PDF (engine error ' + error + ')');
    if (request.operation === 'merge') {
      for (const input of request.inputs.slice(1)) {
        if (!document.MergePages(fs.readFileSync(input), document.StartID, 'colite_')) {
          throw new Error('The PDF engine could not append ' + input);
        }
      }
    }
    const pages = document.getPagesInfo();
    const selected = selectPages(request.pages, pages.length);
    if (request.output) {
      const bytes = document.SplitPages(selected);
      if (!bytes || bytes.length < 8 || Buffer.from(bytes.subarray(0, 5)).toString() !== '%PDF-') {
        throw new Error('The PDF engine did not produce a PDF');
      }
      fs.writeFileSync(request.output, bytes, { flag: 'wx' });
    }
    const result = {
      page_count: pages.length,
      properties: document.getDocumentInfo(),
      pages: selected.map((index) => ({
        page: index + 1, width_points: pages[index].W * 72 / pages[index].Dpi,
        height_points: pages[index].H * 72 / pages[index].Dpi, rotation: pages[index].Rotate,
      })),
    };
    if (request.operation === 'objects') {
      const version=createHash('sha256').update(inputBytes).digest('hex');
      result.document_version=version;result.units='mm';result.rotation_units='degrees';
      result.scope='native_engine_recognition';result.headless_editing=false;
      result.pages.forEach(page=>{page.objects=pageObjects(document.scanPage(page.page-1,1),version,page.page-1);});
    }
    if (request.operation === 'read') {
      result.pages.forEach((page) => {
        page.xml_fragments = document.scanPage(page.page - 1, 0);
      });
      result.outline = document.getStructure();
    }
    process.stdout.write(JSON.stringify({ ok: true, result }) + '\n');
  } finally {
    document.close();
  }
}

main().catch((error) => {
  process.stdout.write(JSON.stringify({ ok: false, code: error.code || 'INVALID_DOCUMENT', error: String(error.message || error) }) + '\n');
  process.exitCode = 1;
});
