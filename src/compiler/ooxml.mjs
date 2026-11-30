import fs from 'node:fs';
import path from 'node:path';
import { attr, setAttr, children, text, elements, all, esc, length, color, warn, visible } from './policy.mjs';
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main',
  R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships',
  A = 'http://schemas.openxmlformats.org/drawingml/2006/main',
  P = 'http://schemas.openxmlformats.org/presentationml/2006/main',
  S = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const declaration = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const relation = (id, type, target, external = false) => `<Relationship Id="${id}" Type="${R}/${type}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ''}/>`;
const rels = list => declaration + `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.join('')}</Relationships>`;
const px = n => length(n.computed?.['font-size'], 16);
const family = n => (n.computed?.['font-family'] || 'Arial').split(',')[0].trim().replace(/["']/g, '').replace(/^monospace$/i, 'Courier New').replace(/^serif$/i, 'Times New Roman').replace(/^(system-ui|sans-serif|-apple-system|BlinkMacSystemFont)$/i, 'Arial');
function eastAsianFamily(n) {
  const declared = (n.computed?.['font-family'] || '').split(',').map(v => v.trim().replace(/["']/g, ''));
  const content = text(n);
  if (/[\uac00-\ud7af]/.test(content) && declared.includes('AppleGothic')) return 'AppleGothic';
  if (/[\u2e80-\u9fff\uf900-\ufaff]/.test(content) && declared.includes('PingFang SC')) return 'PingFang SC';
  return family(n);
}
const bold = n => /bold|[6-9]00/.test(n.computed?.['font-weight'] || '');
const italic = n => n.computed?.['font-style'] === 'italic';
function rawParts(ctx, type) {
  const parts = {};
  parts['_rels/.rels'] = rels([relation('rId1', 'officeDocument', type === 'docx' ? 'word/document.xml' : type === 'xlsx' ? 'xl/workbook.xml' : 'ppt/presentation.xml'), relation('rId2', 'extended-properties', 'docProps/app.xml'), '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>']);
  parts['docProps/core.xml'] = declaration + `<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${esc(ctx.title)}</dc:title><dc:creator>COLite</dc:creator></cp:coreProperties>`;
  parts['docProps/app.xml'] = declaration + `<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>COLite</Application></Properties>`;
  return parts;
}
function finish(parts, overrides) {
  parts['[Content_Types].xml'] = declaration + `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>${Object.entries(overrides).map(([part, type]) => `<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`).join('')}</Types>`;
  return parts;
}
function sourceImage(ctx, n) {
  const id = attr(n, 'data-colite-node');
  let src = attr(n, 'src');
  if (n.tagName === 'svg' || attr(n, 'data-colite-raster') !== undefined || src && !/^data:image\/(png|jpeg);/i.test(src)) {
    const value = ctx.rasters?.[id];
    if (value) {
      src = 'data:image/png;base64,' + value;
      ctx.rasterized.add(id);
    } else {
      warn(ctx, 'IMAGE_UNAVAILABLE', 'Could not rasterize this image or visual element', n, ctx.target);
      return null;
    }
  }
  if (!src) return null;
  const m = /^data:image\/(png|jpeg);base64,([\s\S]+)$/i.exec(src);
  if (!m) {
    warn(ctx, 'IMAGE_UNAVAILABLE', 'Only PNG/JPEG native image payloads are available', n, ctx.target);
    return null;
  }
  return {
    extension: m[1].toLowerCase() === 'jpeg' ? 'jpg' : 'png',
    base64: m[2]
  };
}
function imageRelationship(ctx, n, parts, relationships, folder) {
  const image = sourceImage(ctx, n);
  if (!image) return null;
  const name = `image${ctx.imageIndex++}.${image.extension}`,
    id = 'rId' + (relationships.length + 1);
  parts[`${folder}/media/${name}`] = {
    base64: image.base64
  };
  relationships.push(relation(id, 'image', 'media/' + name));
  return id;
}
function fontW(n) {
  const s=n.computed||{}, size=Math.max(2,Math.round(px(n)*1.5));
  return `<w:rPr><w:rFonts w:ascii="${esc(family(n))}" w:hAnsi="${esc(family(n))}" w:eastAsia="${esc(eastAsianFamily(n))}"/>${bold(n)?'<w:b/>':''}${italic(n)?'<w:i/>':''}${/line-through/.test(s['text-decoration-line']||'')?'<w:strike/>':''}<w:color w:val="${color(s.color)}"/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${/underline/.test(s['text-decoration-line']||'')?'<w:u w:val="single"/>':''}${s['background-color']&&color(s['background-color'],'')?`<w:shd w:fill="${color(s['background-color'])}"/>`:''}</w:rPr>`;
}

function runW(value, n) {
  return `<w:r>${fontW(n)}${String(value).split('\n').map((v, i) => (i ? '<w:br/>' : '') + `<w:t xml:space="preserve">${esc(v)}</w:t>`).join('')}</w:r>`;
}
function ownRows(table) {
  return elements(table, 'tr').filter(n => {
    let p = n.parentNode;
    while (p && p !== table) {
      if (p.tagName === 'table') return false;
      p = p.parentNode;
    }
    return true;
  });
}
export function tableGrid(table) {
  const grid = [],
    anchors = [];
  ownRows(table).forEach((row, y) => {
    grid[y] ??= [];
    let x = 0;
    children(row).filter(n => ['td', 'th'].includes(n.tagName)).forEach(cell => {
      while (grid[y][x]) x++;
      const cs = Math.max(1, Math.min(256, +attr(cell, 'colspan') || 1)),
        rs = Math.max(1, Math.min(10000, +attr(cell, 'rowspan') || 1));
      const anchor = {
        cell,
        x,
        y,
        cs,
        rs
      };
      anchors.push(anchor);
      for (let yy = y; yy < y + rs; yy++) {
        grid[yy] ??= [];
        for (let xx = x; xx < x + cs; xx++) grid[yy][xx] = anchor;
      }
      x += cs;
    });
  });
  return {
    grid,
    anchors,
    rows: ownRows(table),
    columns: Math.max(0, ...grid.map(r => r.length))
  };
}
export function docx(ctx) {
  ctx.target = 'docx';
  ctx.imageIndex = 1;
  ctx.rasterized = new Set();
  const parts = rawParts(ctx, 'docx'),
    relationships = [relation('rId1', 'styles', 'styles.xml'), relation('rId2', 'numbering', 'numbering.xml')];
  let drawing = 0,
    numCounter = 2;
  const nums = [];
  function picture(n) {
    const id = imageRelationship(ctx, n, parts, relationships, 'word');
    if (!id) return '';
    const max = (ctx.page.width - ctx.page.left - ctx.page.right) * 4 / 3;
    let w = Math.min(max, n.box?.width || 320),
      h = (n.box?.height || 200) * w / (n.box?.width || 320);
    const cx = Math.round(w * 9525),
      cy = Math.round(h * 9525),
      index = ++drawing;
    return `<w:r><w:drawing><wp:inline xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${index}" name="Image ${index}" descr="${esc(attr(n, 'alt') || '')}"/><a:graphic xmlns:a="${A}"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="Image ${index}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }
  function inline(n, parent) {
    if (n.nodeName === '#text') {
      const value = parent.computed?.['white-space']?.startsWith('pre') ? n.value : n.value.replace(/\s+/g, ' ');
      return runW(value, parent);
    }
    if (!n.tagName || !visible(n, 'docx') || ['ul', 'ol', 'style'].includes(n.tagName)) return '';
    if (n.tagName === 'br') return '<w:r><w:br/></w:r>';
    if (n.tagName === 'img' || n.tagName === 'svg' || attr(n, 'data-colite-raster') !== undefined) return picture(n);
    const content = children(n).map(c => inline(c, n)).join('');
    if (n.tagName === 'a' && attr(n, 'href')) {
      const href = attr(n, 'href');
      if (href.startsWith('#')) return `<w:hyperlink w:anchor="${esc(href.slice(1).replace(/[^\w]/g, '_'))}">${content}</w:hyperlink>`;
      const id = 'rId' + (relationships.length + 1);
      relationships.push(relation(id, 'hyperlink', href, true));
      return `<w:hyperlink r:id="${id}">${content}</w:hyperlink>`;
    }
    return content;
  }
  function paragraph(n, extra = '') {
    const s = n.computed || {};
    const heading = /^h[1-6]$/.test(n.tagName) ? +n.tagName[1] : 0;
    const align={left:'left',right:'right',center:'center',justify:'both'}[s['text-align']];
    const borders=['td','th'].includes(n.tagName)?[]:['top','left','bottom','right'].filter(side=>length(s[`border-${side}-width`]));
    const prop=(heading?`<w:pStyle w:val="Heading${heading}"/>`:'')+extra+
      (borders.length?`<w:pBdr>${borders.map(side=>`<w:${side} w:val="single" w:sz="${Math.max(1,Math.round(length(s[`border-${side}-width`])*6))}" w:color="${color(s[`border-${side}-color`])}"/>`).join('')}</w:pBdr>`:'')+
      (s['background-color']&&color(s['background-color'],'')?`<w:shd w:fill="${color(s['background-color'])}"/>`:'')+
      `<w:spacing w:before="${Math.max(0,Math.round(length(s['margin-top'])*15))}" w:after="${Math.max(0,Math.round(length(s['margin-bottom'])*15))}"${length(s['line-height'])?` w:line="${Math.round(length(s['line-height'])*15)}" w:lineRule="atLeast"`:''}/>`+
      (align?`<w:jc w:val="${align}"/>`:'')+(heading?`<w:outlineLvl w:val="${heading-1}"/>`:'');
    const before = ['before', 'true', 'both', ''].includes(attr(n, 'data-colite-page-break')) || /break-before\s*:\s*(page|always)|page-break-before\s*:\s*always/.test(attr(n, 'style') || '');
    const after = ['after', 'both'].includes(attr(n, 'data-colite-page-break'));
    const bookmark = attr(n, 'id');
    return (before ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : '') + `<w:p><w:pPr>${prop}</w:pPr>${bookmark ? `<w:bookmarkStart w:id="${10000 + ctx.bookmarks++}" w:name="${esc(bookmark.replace(/[^\w]/g, '_'))}"/>` : ''}${children(n).map(c => inline(c, n)).join('')}${bookmark ? `<w:bookmarkEnd w:id="${9999 + ctx.bookmarks}"/>` : ''}</w:p>` + (after ? '<w:p><w:r><w:br w:type="page"/></w:r></w:p>' : '');
  }
  function table(n) {
    const {
        grid,
        columns
      } = tableGrid(n),
      width = Math.round(Math.min(n.box?.width || 640, (ctx.page.width - ctx.page.left - ctx.page.right) * 4 / 3) * 15);
    if(!columns){warn(ctx,'EMPTY_TABLE_OMITTED','Empty table omitted',n,'docx');return '';}
    let rows = '';
    for (let y = 0; y < grid.length; y++) {
      let cells = '';
      for (let x = 0; x < columns; x++) {
        const a = grid[y][x];
        if (a && x !== a.x) continue;
        const c = a?.cell || n,
          style = c.computed || {};
        const span = a?.cs || 1,
          merge = a?.rs > 1 ? `<w:vMerge w:val="${y === a.y ? 'restart' : 'continue'}"/>` : '';
        cells += `<w:tc><w:tcPr><w:tcW w:w="${Math.round(width / columns * span)}" w:type="dxa"/>${span > 1 ? `<w:gridSpan w:val="${span}"/>` : ''}${merge}<w:tcBorders>${['top', 'left', 'bottom', 'right'].map(side => `<w:${side} w:val="${length(style[`border-${side}-width`]) ? 'single' : 'nil'}" w:sz="${Math.max(1, Math.round(length(style[`border-${side}-width`]) * 6))}" w:color="${color(style[`border-${side}-color`] || style['border-top-color'], 'CBD5E1')}"/>`).join('')}</w:tcBorders><w:shd w:fill="${color(style['background-color'], 'FFFFFF')}"/><w:tcMar>${['top', 'left', 'bottom', 'right'].map(side => `<w:${side} w:w="${Math.max(0, Math.round(length(style[`padding-${side}`]) * 15))}" w:type="dxa"/>`).join('')}</w:tcMar></w:tcPr>${a && a.y === y ? blocks(c) || '<w:p/>' : '<w:p/>'}</w:tc>`;
      }
      rows += `<w:tr>${cells}</w:tr>`;
    }
    ctx.counts.tables++;
    return `<w:tbl><w:tblPr><w:tblW w:w="${width}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr><w:tblGrid>${Array.from({
      length: columns
    }, () => `<w:gridCol w:w="${Math.round(width / columns)}"/>`).join('')}</w:tblGrid>${rows}</w:tbl>`;
  }
  function list(n, depth = 0) {
    const ordered = n.tagName === 'ol';
    const id = ordered ? ++numCounter : 1;
    if (ordered) nums.push(`<w:num w:numId="${id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="${Math.min(depth, 8)}"><w:startOverride w:val="${Number(attr(n, 'start')) || 1}"/></w:lvlOverride></w:num>`);
    return children(n).filter(c => c.tagName === 'li').map(li => paragraph(li, `<w:numPr><w:ilvl w:val="${Math.min(depth, 8)}"/><w:numId w:val="${id}"/></w:numPr>`) + children(li).filter(c => ['ul', 'ol'].includes(c.tagName)).map(c => list(c, depth + 1)).join('')).join('');
  }
  function blocks(n) {
    let out = '',
      inlineNodes = [];
    function flush() {
      if (inlineNodes.length) {
        const fake = {
          ...n,
          childNodes: inlineNodes
        };
        out += paragraph(fake);
        ctx.counts.paragraphs++;
        inlineNodes = [];
      }
    }
    for (const c of children(n)) {
      if (c.tagName && !visible(c, 'docx')) continue;
      if (c.nodeName === '#text' && !c.value.trim()) continue;
      if (c.tagName === 'table') {
        flush();
        out += table(c);
      } else if (['ul', 'ol'].includes(c.tagName)) {
        flush();
        out += list(c);
      } else if (/^h[1-6]$/.test(c.tagName || '') || ['p', 'pre', 'blockquote', 'hr'].includes(c.tagName)) {
        flush();
        out += paragraph(c);
        ctx.counts.paragraphs++;
      } else if (['div', 'section', 'article', 'main', 'header', 'footer', 'figure', 'td', 'th'].includes(c.tagName) && attr(c, 'data-colite-raster') === undefined) {
        flush();
        const before = ['before', 'true', 'both', ''].includes(attr(c, 'data-colite-page-break'));
        if (before) out += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
        out += blocks(c);
        if (['after', 'both'].includes(attr(c, 'data-colite-page-break'))) out += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
      } else if (!['style', 'head'].includes(c.tagName)) inlineNodes.push(c);
    }
    flush();
    return out;
  }
  ctx.bookmarks = 0;
  ctx.counts = {
    paragraphs: 0,
    tables: 0
  };
  const body = blocks(ctx.body);
  const pg = ctx.page;
  parts['word/document.xml'] = declaration + `<w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}<w:sectPr><w:pgSz w:w="${Math.round(pg.width * 20)}" w:h="${Math.round(pg.height * 20)}"${pg.width > pg.height ? ' w:orient="landscape"' : ''}/><w:pgMar w:top="${Math.round(pg.top * 20)}" w:right="${Math.round(pg.right * 20)}" w:bottom="${Math.round(pg.bottom * 20)}" w:left="${Math.round(pg.left * 20)}" w:header="360" w:footer="360" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  parts['word/styles.xml'] = declaration + `<w:styles xmlns:w="${W}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:eastAsia="PingFang SC"/><w:sz w:val="24"/></w:rPr></w:rPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${Array.from({
    length: 6
  }, (_, i) => `<w:style w:type="paragraph" w:styleId="Heading${i + 1}"><w:name w:val="heading ${i + 1}"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="${i}"/></w:pPr></w:style>`).join('')}</w:styles>`;
  parts['word/numbering.xml'] = declaration + `<w:numbering xmlns:w="${W}">${[0, 1].map(id => `<w:abstractNum w:abstractNumId="${id}"><w:multiLevelType w:val="multilevel"/>${Array.from({
    length: 9
  }, (_, i) => `<w:lvl w:ilvl="${i}"><w:start w:val="1"/><w:numFmt w:val="${id ? 'decimal' : 'bullet'}"/><w:lvlText w:val="${id ? `%${i + 1}.` : '•'}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(i + 1) * 720}" w:hanging="360"/></w:pPr></w:lvl>`).join('')}</w:abstractNum>`).join('')}<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${nums.join('')}</w:numbering>`;
  parts['word/_rels/document.xml.rels'] = rels(relationships);
  ctx.counts.images = drawing;
  return finish(parts, {
    'word/document.xml': 'wordprocessingml.document.main',
    'word/styles.xml': 'wordprocessingml.styles',
    'word/numbering.xml': 'wordprocessingml.numbering'
  });
}
const address = (x, y) => {
  let c = '';
  for (let i = x + 1; i; i = Math.floor((i - 1) / 26)) c = String.fromCharCode(65 + (i - 1) % 26) + c;
  return c + (y + 1);
};
function excelDate(value,ref){
 if(!/^\d{4}-\d{2}-\d{2}(?:T.*)?$/.test(value)||!Number.isFinite(Date.parse(value)))throw new Error(`Invalid ISO date at ${ref}`);
 const ms=Date.parse(value);if(value.length===10&&new Date(ms).toISOString().slice(0,10)!==value)throw new Error(`Invalid calendar date at ${ref}`);
 return (ms-Date.UTC(1899,11,30))/86400000-(ms<Date.UTC(1900,2,1)?1:0);
}
export function xlsx(ctx) {
  ctx.target = 'xlsx';
  ctx.rasterized = new Set();
  ctx.counts = {
    sheets: 0,
    cells: 0,
    formulas: 0,
    merges: 0
  };
  const parts = rawParts(ctx, 'xlsx'),
    overrides = {
      'xl/workbook.xml': 'spreadsheetml.sheet.main',
      'xl/styles.xml': 'spreadsheetml.styles'
    };
  let containers = all(ctx.body, n => attr(n, 'data-colite-sheet') !== undefined && visible(n, 'xlsx'));
  let sheets = containers.map(n => ({
    node: n,
    name: attr(n, 'data-colite-sheet') || attr(n, 'id') || ''
  }));
  if (!sheets.length) sheets = elements(ctx.body, 'table').filter(n => visible(n, 'xlsx') && !anc(n, 'table')).map(n => ({
    node: n,
    name: attr(n, 'data-colite-sheet') || text(elements(n, 'caption')[0] || {}).trim()
  }));
  if (!sheets.length) throw Object.assign(new Error('XLSX requires an HTML table or data-colite-sheet containing a table'), {
    code: 'NO_STRUCTURED_DATA'
  });
  const styles = [],
    styleKeys = new Map(),
    formats = new Map(),
    names = new Set();
  function styleId(n, type) {
    const s = n.computed || {},
      format = attr(n, 'data-colite-cell-format') || (type === 'date' ? 'yyyy-mm-dd' : '');
    const v = {
      family: eastAsianFamily(n),
      size: px(n) * .75,
      bold: bold(n),
      italic: italic(n),
      color: color(s.color),
      fill: color(s['background-color'], 'FFFFFF'),
      align: {
        left: 'left',
        right: 'right',
        center: 'center',
        justify: 'justify'
      }[s['text-align']] || 'general',
      border: Object.fromEntries(['left','right','top','bottom'].map(side=>[side,length(s[`border-${side}-width`])>0?color(s[`border-${side}-color`],'CBD5E1'):null])),
      vertical: {top:'top',middle:'center',bottom:'bottom'}[s['vertical-align']] || 'center',
      wrap: s['white-space'] !== 'nowrap',
      format
    };
    const key = JSON.stringify(v);
    if (!styleKeys.has(key)) {
      styleKeys.set(key, styles.length);
      styles.push(v);
      if (format && !formats.has(format)) formats.set(format, 164 + formats.size);
    }
    return styleKeys.get(key);
  }
  // Style zero is always a valid default.
  styleId({
    computed: {
      'font-family': 'Arial',
      'font-size': '16px'
    }
  }, 'text');
  const workbookRels = [];
  sheets.forEach((entry, index) => {
    let name = (entry.name || `Sheet${index + 1}`).replace(/[\\/*?:\[\]]/g, ' ').slice(0, 31).replace(/^'|'$/g, '').trim() || `Sheet${index + 1}`;
    const base = name;
    let suffix = 1;
    while (names.has(name.toLowerCase())) name = base.slice(0, 26) + ' ' + ++suffix;
    names.add(name.toLowerCase());
    entry.name = name;
    const tables = entry.node.tagName === 'table' ? [entry.node] : elements(entry.node, 'table').filter(n => !ancBetween(n, 'table', entry.node));
    if (!tables.length) throw Object.assign(new Error(`Worksheet ${name} contains no HTML table`), {
      code: 'NO_STRUCTURED_DATA'
    });
    let rowOffset = 0,
      rowsXml = [],
      merges = [],
      widths = [];
    for (const table of tables) {
      const g = tableGrid(table),
        rows = new Map();
      if(!g.anchors.length)throw Object.assign(new Error('A worksheet table contains no cells'),{code:'NO_STRUCTURED_DATA'});
      for (const a of g.anchors) {
        const n = a.cell;
        let value = text(n).trim(),
          type = attr(n, 'data-colite-type') || '';
        const formula = attr(n, 'data-colite-formula');
        if (!type) type = /^(true|false)$/i.test(value) ? 'boolean' : /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(value) ? 'number' : 'text';
        if(type==='number'&&attr(n,'data-colite-type')===undefined&&/^-?\d{16,}$/.test(value)){type='text';warn(ctx,'LONG_NUMBER_AS_TEXT','Long integer preserved as text to avoid Excel numeric precision loss',n,'xlsx');}
        if (!['text', 'number', 'date', 'boolean', 'string'].includes(type)) throw new Error(`Unsupported cell type ${type}`);
        const style = styleId(n, type),
          ref = address(a.x, a.y + rowOffset);
        let cell = '';
        if (formula !== undefined) {
          const f = formula.replace(/^=/, '');
          if (!f || /[\[\]|]|:\/\//.test(f) || /\b(WEBSERVICE|RTD|DDE|CALL|REGISTER\.ID)\s*\(/i.test(f)) throw new Error(`External or unsafe formula at ${ref} is not supported`);
          const cached=attr(n,'data-colite-value')??value;
          let kind='',cache='0';
          if(type==='boolean') {kind=' t="b"';if(cached&&!/^(true|false|0|1)$/i.test(cached))throw new Error(`Invalid boolean cache at ${ref}`);cache=/^(true|1)$/i.test(cached)?'1':'0';}
          else if(type==='text'||type==='string'){kind=' t="str"';cache=esc(cached);}
          else if(type==='date'&&cached){cache=String(excelDate(cached,ref));}
          else if(cached){if(!Number.isFinite(Number(cached)))throw new Error(`Invalid formula cache at ${ref}`);cache=String(Number(cached));}
          cell=`<c r="${ref}" s="${style}"${kind}><f>${esc(f)}</f><v>${cache}</v></c>`;
          ctx.counts.formulas++;
          warn(ctx, 'FORMULA_NOT_RECALCULATED', 'Formulas are native; supplied caches are preserved. Missing caches use zero/empty values. Recalculation is requested when opened', null, 'xlsx');
        } else if (type === 'number') {
          if (!value || !Number.isFinite(Number(value))) throw new Error(`Invalid number at ${ref}`);
          cell = `<c r="${ref}" s="${style}"><v>${Number(value)}</v></c>`;
        } else if (type === 'boolean') {
          if (!/^(true|false|0|1)$/i.test(value)) throw new Error(`Invalid boolean at ${ref}`);
          cell = `<c r="${ref}" s="${style}" t="b"><v>${/^(true|1)$/i.test(value) ? 1 : 0}</v></c>`;
        } else if (type === 'date') {
          cell = `<c r="${ref}" s="${style}"><v>${excelDate(value,ref)}</v></c>`;
        } else cell = `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${esc(value)}</t></is></c>`;
        if (!rows.has(a.y + rowOffset)) rows.set(a.y + rowOffset, []);
        rows.get(a.y + rowOffset).push(cell);
        if (a.cs > 1 || a.rs > 1) merges.push(`${ref}:${address(a.x + a.cs - 1, a.y + rowOffset + a.rs - 1)}`);
        widths[a.x] = Math.max(widths[a.x] || 0, (n.box?.width || 100) / a.cs);
        ctx.counts.cells++;
      }
      for (const [y, cells] of rows) {
        const height = Math.min(409, Math.max(15, (g.rows[y - rowOffset]?.box?.height || 28) * .75));
        rowsXml.push(`<row r="${y + 1}" ht="${height}" customHeight="1">${cells.join('')}</row>`);
      }
      rowOffset += g.grid.length + 2;
    }
    ctx.counts.merges += merges.length;
    const namePart = `xl/worksheets/sheet${index + 1}.xml`;
    overrides[namePart] = 'spreadsheetml.worksheet';
    parts[namePart] = declaration + `<worksheet xmlns="${S}"><cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.min(100, Math.max(3, (w - 5) / 7)).toFixed(2)}" customWidth="1"/>`).join('')}</cols><sheetData>${rowsXml.join('')}</sheetData>${merges.length ? `<mergeCells count="${merges.length}">${merges.map(ref => `<mergeCell ref="${ref}"/>`).join('')}</mergeCells>` : ''}</worksheet>`;
    workbookRels.push(relation(`rId${index + 1}`, 'worksheet', `worksheets/sheet${index + 1}.xml`));
  });
  parts['xl/workbook.xml'] = declaration + `<workbook xmlns="${S}" xmlns:r="${R}"><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1" forceFullCalc="1"/></workbook>`;
  workbookRels.push(relation(`rId${sheets.length + 1}`, 'styles', 'styles.xml'));
  parts['xl/_rels/workbook.xml.rels'] = rels(workbookRels);
  parts['xl/styles.xml'] = declaration + `<styleSheet xmlns="${S}"><numFmts count="${formats.size}">${[...formats].map(([format, id]) => `<numFmt numFmtId="${id}" formatCode="${esc(format)}"/>`).join('')}</numFmts><fonts count="${styles.length}">${styles.map(s => `<font><sz val="${s.size}"/><name val="${esc(s.family)}"/><color rgb="FF${s.color}"/>${s.bold ? '<b/>' : ''}${s.italic ? '<i/>' : ''}</font>`).join('')}</fonts><fills count="${styles.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${styles.map(s => `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills><borders count="${styles.length+1}"><border><left/><right/><top/><bottom/><diagonal/></border>${styles.map(s=>`<border>${['left','right','top','bottom'].map(side=>s.border[side]?`<${side} style="thin"><color rgb="FF${s.border[side]}"/></${side}>`:`<${side}/>`).join('')}<diagonal/></border>`).join('')}</borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${styles.length}">${styles.map((s, i) => `<xf numFmtId="${formats.get(s.format) || 0}" fontId="${i}" fillId="${i + 2}" borderId="${i+1}" xfId="0" applyNumberFormat="1" applyAlignment="1" applyFont="1" applyFill="1" applyBorder="1"><alignment horizontal="${s.align}" vertical="${s.vertical}" wrapText="${s.wrap ? 1 : 0}"/></xf>`).join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  ctx.counts.sheets = sheets.length;
  return finish(parts, overrides);
}
function anc(n, tag) {
  let p = n.parentNode;
  while (p) {
    if (p.tagName === tag) return p;
    p = p.parentNode;
  }
  return null;
}
function ancBetween(n, tag, stop) {
  let p = n.parentNode;
  while (p && p !== stop) {
    if (p.tagName === tag) return p;
    p = p.parentNode;
  }
  return null;
}
const group = `<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>`;
function runA(value, n, relationships) {
  const link = anc(n, 'a') || n.tagName === 'a' && n;
  let hyperlink = '';
  if (link && attr(link, 'href') && !attr(link, 'href').startsWith('#')) {
    const id = 'rId' + (relationships.length + 1);
    relationships.push(relation(id, 'hyperlink', attr(link, 'href'), true));
    hyperlink = `<a:hlinkClick r:id="${id}"/>`;
  }
  const s = n.computed || {};
  return `<a:r><a:rPr lang="zh-CN" sz="${Math.round(px(n) * 75)}"${bold(n) ? ' b="1"' : ''}${italic(n) ? ' i="1"' : ''}${/underline/.test(s['text-decoration-line'] || '') ? ' u="sng"' : ''}><a:solidFill><a:srgbClr val="${color(s.color)}"/></a:solidFill><a:latin typeface="${esc(family(n))}"/><a:ea typeface="${esc(eastAsianFamily(n))}"/>${hyperlink}</a:rPr><a:t xml:space="preserve">${esc(value)}</a:t></a:r>`;
}
function textA(n, relationships) {
  if (n.nodeName === '#text') return runA(n.value.replace(/\s+/g, ' '), n.parentNode, relationships);
  if (!n.tagName || ['img', 'svg', 'ul', 'ol', 'table'].includes(n.tagName)) return '';
  if (n.tagName === 'br') return '<a:br/>';
  return children(n).map(c => textA(c, relationships)).join('');
}
function paragraphA(n, relationships) {
  const align = {
    left: 'l',
    center: 'ctr',
    right: 'r',
    justify: 'just'
  }[n.computed?.['text-align']] || 'l';
  const list = n.tagName === 'li';
  const ordered = list && n.parentNode?.tagName === 'ol';
  return `<a:p><a:pPr algn="${align}"${list ? ' marL="228600" indent="-171450"' : ''}>${list ? ordered ? '<a:buAutoNum type="arabicPeriod"/>' : '<a:buChar char="•"/>' : '<a:buNone/>'}</a:pPr>${textA(n, relationships)}<a:endParaRPr lang="zh-CN" sz="${Math.round(px(n) * 75)}"/></a:p>`;
}
export function pptx(ctx) {
  ctx.target = 'pptx';
  ctx.imageIndex = 1;
  ctx.rasterized = new Set();
  ctx.counts = {
    slides: 0,
    text_boxes: 0,
    tables: 0,
    images: 0,
    shapes: 0
  };
  const parts = rawParts(ctx, 'pptx');
  let slides = all(ctx.body, n => attr(n, 'data-colite-slide') !== undefined && visible(n, 'pptx'));
  if (!slides.length) slides = [ctx.body];
  const first = slides[0],
    width = length(attr(first, 'data-colite-width') || attr(first, 'style')?.match(/(?:^|;)\s*width\s*:\s*([^;]+)/)?.[1], first === ctx.body ? 960 : first.box?.width || 960);
  const height = length(attr(first, 'data-colite-height') || attr(first, 'style')?.match(/(?:^|;)\s*height\s*:\s*([^;]+)/)?.[1], 540);
  if (width < 100 || height < 100 || width > 4096 || height > 4096) throw new Error('Slide dimensions must be 100–4096 CSS pixels');
  const cx = Math.round(width * 9525),
    cy = Math.round(height * 9525);
  const overrides = {
    'ppt/presentation.xml': 'presentationml.presentation.main',
    'ppt/slideMasters/slideMaster1.xml': 'presentationml.slideMaster',
    'ppt/slideLayouts/slideLayout1.xml': 'presentationml.slideLayout',
    'ppt/theme/theme1.xml': 'theme'
  };
  const masterRels = [relation('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'), relation('rId2', 'theme', '../theme/theme1.xml')];
  parts['ppt/slideMasters/slideMaster1.xml'] = declaration + `<p:sldMaster xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}"><p:cSld><p:spTree>${group}</p:spTree></p:cSld><p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst><p:txStyles><p:titleStyle/><p:bodyStyle/><p:otherStyle/></p:txStyles></p:sldMaster>`;
  parts['ppt/slideMasters/_rels/slideMaster1.xml.rels'] = rels(masterRels);
  parts['ppt/slideLayouts/slideLayout1.xml'] = declaration + `<p:sldLayout xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}" type="blank" preserve="1"><p:cSld name="COLite Blank"><p:spTree>${group}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;
  parts['ppt/slideLayouts/_rels/slideLayout1.xml.rels'] = rels([relation('rId1', 'slideMaster', '../slideMasters/slideMaster1.xml')]);
  const palette = {
    dk1: '202939',
    lt1: 'FFFFFF',
    dk2: '334155',
    lt2: 'F1F5F9',
    accent1: '2563EB',
    accent2: '0D9488',
    accent3: 'F59E0B',
    accent4: '8B5CF6',
    accent5: 'EF4444',
    accent6: '64748B',
    hlink: '2563EB',
    folHlink: '7C3AED'
  };
  parts['ppt/theme/theme1.xml'] = declaration + `<a:theme xmlns:a="${A}" name="COLite"><a:themeElements><a:clrScheme name="COLite">${Object.entries(palette).map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join('')}</a:clrScheme><a:fontScheme name="COLite"><a:majorFont><a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/><a:cs typeface="Arial"/></a:majorFont><a:minorFont><a:latin typeface="Arial"/><a:ea typeface="PingFang SC"/><a:cs typeface="Arial"/></a:minorFont></a:fontScheme><a:fmtScheme name="COLite"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst>${[9525, 25400, 38100].map(w => `<a:ln w="${w}"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:prstDash val="solid"/></a:ln>`).join('')}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${[1, 2, 3].map(() => '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>').join('')}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
  slides.forEach((slide, index) => {
    let id = 1;
    const relationships = [relation('rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml')],
      shapes = [];
    const base = slide.box || {
      x: 0,
      y: 0,
      width
    };
    const scale = width / (slide === ctx.body ? width : base.width || width);
    function box(n) {
      return {
        x: Math.round(((n.box?.x || 0) - base.x) * 9525 * scale),
        y: Math.round(((n.box?.y || 0) - base.y) * 9525 * scale),
        w: Math.max(1, Math.round((n.box?.width || 100) * 9525 * scale)),
        h: Math.max(1, Math.round((n.box?.height || 28) * 9525 * scale))
      };
    }
    function xfrm(n, tag = 'a:xfrm') {
      const b = box(n);
      if (b.y + b.h > cy + 9525 || b.x + b.w > cx + 9525) warn(ctx, 'SLIDE_OVERFLOW', 'Element extends outside the slide canvas', n, 'pptx');
      return `<${tag}><a:off x="${b.x}" y="${b.y}"/><a:ext cx="${b.w}" cy="${b.h}"/></${tag}>`;
    }
    function shape(n, withText = false) {
      const s = n.computed || {},
        background = color(s['background-color'], ''),
        geometry = attr(n, 'data-colite-shape') || 'rect';
      if (!['rect', 'roundRect', 'ellipse', 'triangle', 'line'].includes(geometry)) warn(ctx, 'SHAPE_DOWNGRADED', 'Unknown shape mapped to rectangle', n, 'pptx');
      const fill = background ? `<a:solidFill><a:srgbClr val="${background}"/></a:solidFill>` : '<a:noFill/>';
      const line = length(s['border-top-width']) ? `<a:ln w="${Math.round(length(s['border-top-width']) * 9525)}"><a:solidFill><a:srgbClr val="${color(s['border-top-color'])}"/></a:solidFill></a:ln>` : '<a:ln><a:noFill/></a:ln>';
      shapes.push(`<p:sp><p:nvSpPr><p:cNvPr id="${++id}" name="${withText ? 'Text' : 'Shape'} ${id}"/><p:cNvSpPr${withText ? ' txBox="1"' : ''}/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(n)}<a:prstGeom prst="${['rect', 'roundRect', 'ellipse', 'triangle', 'line'].includes(geometry) ? geometry : 'rect'}"><a:avLst/></a:prstGeom>${fill}${line}</p:spPr>${withText ? `<p:txBody><a:bodyPr wrap="square" lIns="${Math.round(length(s['padding-left']) * 9525)}" tIns="${Math.round(length(s['padding-top']) * 9525)}" rIns="${Math.round(length(s['padding-right']) * 9525)}" bIns="${Math.round(length(s['padding-bottom']) * 9525)}"><a:noAutofit/></a:bodyPr><a:lstStyle/>${paragraphA(n, relationships)}</p:txBody>` : ''}</p:sp>`);
      ctx.counts[withText ? 'text_boxes' : 'shapes']++;
    }
    function image(n) {
      const image = sourceImage(ctx, n);
      if (!image) return;
      const name = `image${ctx.imageIndex++}.${image.extension}`,
        rid = 'rId' + (relationships.length + 1);
      parts['ppt/media/' + name] = {
        base64: image.base64
      };
      relationships.push(relation(rid, 'image', '../media/' + name));
      shapes.push(`<p:pic><p:nvPicPr><p:cNvPr id="${++id}" name="Image ${id}" descr="${esc(attr(n, 'alt') || '')}"/><p:cNvPicPr><a:picLocks noChangeAspect="1"/></p:cNvPicPr><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(n)}<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr></p:pic>`);
      ctx.counts.images++;
    }
    function table(n) {
      const g = tableGrid(n),
        b = box(n);
      let rows = '';
      for (let y = 0; y < g.grid.length; y++) {
        let cells = '';
        for (let x = 0; x < g.columns; x++) {
          const a = g.grid[y][x],
            c = a?.cell || n,
            first = a && a.x === x && a.y === y;
          cells += `<a:tc${first && a.cs > 1 ? ` gridSpan="${a.cs}"` : ''}${first && a.rs > 1 ? ` rowSpan="${a.rs}"` : ''}${a && x > a.x ? ' hMerge="1"' : ''}${a && y > a.y ? ' vMerge="1"' : ''}><a:txBody><a:bodyPr/><a:lstStyle/>${first ? paragraphA(c, relationships) : '<a:p><a:endParaRPr/></a:p>'}</a:txBody><a:tcPr marL="57150" marR="57150" marT="28575" marB="28575">${['L', 'R', 'T', 'B'].map(side => `<a:ln${side} w="9525"><a:solidFill><a:srgbClr val="CBD5E1"/></a:solidFill></a:ln${side}>`).join('')}<a:solidFill><a:srgbClr val="${color(c.computed?.['background-color'], 'FFFFFF')}"/></a:solidFill></a:tcPr></a:tc>`;
        }
        rows += `<a:tr h="${Math.max(1, Math.round(b.h / g.grid.length))}">${cells}</a:tr>`;
      }
      shapes.push(`<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${++id}" name="Table ${id}"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm(n, 'p:xfrm')}<a:graphic><a:graphicData uri="${A}/table"><a:tbl><a:tblPr/><a:tblGrid>${Array.from({
        length: g.columns
      }, () => `<a:gridCol w="${Math.round(b.w / g.columns)}"/>`).join('')}</a:tblGrid>${rows}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`);
      ctx.counts.tables++;
    }
    function walk(n) {
      if (n.tagName && !visible(n, 'pptx')) return;
      if (n.tagName === 'table') {
        table(n);
        return;
      }
      if (['svg', 'img'].includes(n.tagName) || attr(n, 'data-colite-raster') !== undefined) {
        image(n);
        return;
      }
      if (attr(n, 'data-colite-shape') !== undefined) {
        shape(n, !!text(n).trim());
        return;
      }
      if (/^h[1-6]$/.test(n.tagName || '') || ['p', 'li', 'pre', 'blockquote'].includes(n.tagName)) {
        shape(n, true);
        for (const img of all(n, c => ['svg', 'img'].includes(c.tagName))) image(img);
        children(n).filter(c => ['ul', 'ol'].includes(c.tagName)).forEach(c => walk(c));
        return;
      }
      if (n !== slide && n.tagName && text(n).trim() && !children(n).some(c => c.tagName && ['p', 'div', 'section', 'h1', 'h2', 'h3', 'ul', 'ol', 'table', 'img', 'svg'].includes(c.tagName))) {
        shape(n, true);
        return;
      }
      if (n !== slide && n.tagName && color(n.computed?.['background-color'], '')) shape(n, false);
      // HTML can contain anonymous inline runs between block elements. Preserve
      // those runs as editable text boxes even when there is no paragraph wrapper.
      let inlineNodes=[];
      const flush=()=>{
        if(!inlineNodes.length)return;
        const content=inlineNodes.map(c=>text(c)).join('').trim();
        if(content){
          const boxes=inlineNodes.map(c=>c.box).filter(Boolean);
          const b=boxes.length?{x:Math.min(...boxes.map(b=>b.x)),y:Math.min(...boxes.map(b=>b.y)),width:Math.max(...boxes.map(b=>b.x+b.width))-Math.min(...boxes.map(b=>b.x)),height:Math.max(...boxes.map(b=>b.height))}:{...(n.box||base),height:px(n)*1.5};
          shape({...n,tagName:'p',childNodes:inlineNodes,box:b,computed:{...n.computed,'background-color':'transparent','border-top-width':'0','padding-left':'0','padding-right':'0','padding-top':'0','padding-bottom':'0'}},true);
          warn(ctx,'INLINE_FLOW_APPROXIMATION','Anonymous inline content is preserved in an editable text box; wrap it in a paragraph for reliable positioning',n,'pptx');
        }
        inlineNodes=[];
      };
      for(const c of children(n)){
        if(c.nodeName==='#text'||['span','a','b','strong','em','i','u','s','del','code','br'].includes(c.tagName)){inlineNodes.push(c);continue;}
        flush();if(c.tagName&&!['style','head','script'].includes(c.tagName))walk(c);
      }
      flush();
    }
    walk(slide);
    const background = color(slide.computed?.['background-color'], 'FFFFFF');
    parts[`ppt/slides/slide${index + 1}.xml`] = declaration + `<p:sld xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}"><p:cSld name="${esc(attr(slide, 'data-colite-slide') || 'Slide ' + (index + 1))}"><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${background}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${group}${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
    parts[`ppt/slides/_rels/slide${index + 1}.xml.rels`] = rels(relationships);
    overrides[`ppt/slides/slide${index + 1}.xml`] = 'presentationml.slide';
  });
  parts['ppt/presentation.xml'] = declaration + `<p:presentation xmlns:p="${P}" xmlns:a="${A}" xmlns:r="${R}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${slides.map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 2}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${cx}" cy="${cy}"/><p:notesSz cx="6858000" cy="9144000"/><p:defaultTextStyle/></p:presentation>`;
  parts['ppt/_rels/presentation.xml.rels'] = rels([relation('rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'), ...slides.map((_, i) => relation(`rId${i + 2}`, 'slide', `slides/slide${i + 1}.xml`))]);
  ctx.counts.slides = slides.length;
  warn(ctx, 'PPT_LAYOUT_APPROXIMATION', 'Native text and table metrics can differ between browser and presentation applications', null, 'pptx');
  return finish(parts, overrides);
}
export function saveParts(parts, dir) {
  fs.mkdirSync(dir, {
    recursive: true
  });
  const manifest = [];
  for (const [name, value] of Object.entries(parts)) {
    const file = path.join(dir, name);
    fs.mkdirSync(path.dirname(file), {
      recursive: true
    });
    fs.writeFileSync(file, typeof value === 'string' ? value : Buffer.from(value.base64, 'base64'));
    manifest.push(name);
  }
  return manifest;
}
