import fs from 'node:fs';
import path from 'node:path';
import { parse, serialize, serializeOuter } from 'parse5';
export const attr = (n, k) => n.attrs?.find(a => a.name === k)?.value;
export function setAttr(n, k, v) {
  n.attrs ??= [];
  const a = n.attrs.find(a => a.name === k);
  if (a) a.value = String(v);else n.attrs.push({
    name: k,
    value: String(v)
  });
}
export const children = n => n.childNodes || [];
export const text = n => n.nodeName === '#text' ? n.value : n.tagName==='br'?'\n': children(n).filter(c => !['script', 'style', 'head'].includes(c.tagName)).map(text).join('');
export const all = (n, p) => {
  const out = [];
  function visit(v) {
    if (p(v)) out.push(v);
    children(v).forEach(visit);
  }
  visit(n);
  return out;
};
export const elements = (n, tag) => all(n, v => v.tagName === tag);
export const esc = v => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');
export const warn = (ctx, code, message, node, target) => {
  const item = {
    code,
    message,
    ...(node ? {
      element: attr(node, 'data-colite-node') || node.tagName
    } : {}),
    ...(target ? {
      target
    } : {})
  };
  if (ctx.warnings.length < 300 && !ctx.warnings.some(v => JSON.stringify(v) === JSON.stringify(item))) ctx.warnings.push(item);
};
export function length(v, defaultValue = 0) {
  if (typeof v === 'number') return v;
  const m = /^\s*(-?[\d.]+)\s*(px|pt|mm|cm|in|pc)?\s*$/.exec(String(v || ''));
  if (!m) return defaultValue;
  return Number(m[1]) * {
    px: 1,
    pt: 4 / 3,
    mm: 96 / 25.4,
    cm: 96 / 2.54,
    in: 96,
    pc: 16
  }[m[2] || 'px'];
}
export function color(v, fallback = '000000') {
  if (!v || v === 'transparent' || v === 'rgba(0, 0, 0, 0)') return fallback;
  const m = /rgba?\(\s*(\d+)[, ]+\s*(\d+)[, ]+\s*(\d+)/.exec(v);
  if (m) return m.slice(1, 4).map(v => Math.min(255, +v).toString(16).padStart(2, '0')).join('').toUpperCase();
  if (/^#[\da-f]{3}$/i.test(v)) return v.slice(1).split('').map(c => c + c).join('').toUpperCase();
  if (/^#[\da-f]{6}$/i.test(v)) return v.slice(1).toUpperCase();
  return {
    white: 'FFFFFF',
    black: '000000',
    red: 'FF0000',
    blue: '0000FF',
    green: '008000',
    gray: '808080',
    navy: '000080',
    yellow: 'FFFF00'
  }[v.toLowerCase()] || fallback;
}
const mime = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  woff: 'font/woff',
  woff2: 'font/woff2',
  ttf: 'font/ttf',
  otf: 'font/otf',
  css: 'text/css'
};
const knownAttrs = new Set(['slide', 'sheet', 'type', 'formula', 'value', 'page-break', 'cell-format', 'shape', 'raster', 'target', 'chart', 'width', 'height']);
export function prepare(source, request) {
  const ctx = {
    warnings: [],
    root: request.base_dir ? fs.realpathSync(request.base_dir) : null,
    resources: new Map(),
    resourceBytes: 0,
    cssDeclarations: new Map(),
    hasGeneratedContent: /::(?:before|after|marker)|counter\(/i.test(source),
    request,
    localFonts: new Set(),
    nodes: new Map()
  };
  if (!source.trim()) throw Object.assign(new Error('HTML input is empty'), {
    code: 'INVALID_ARGUMENT'
  });
  let errors = 0;
  const doc = parse(source, {
    onParseError: e => {
      if (!['missing-doctype', 'non-conforming-doctype'].includes(e.code)) errors++;
    }
  });
  if (errors) warn(ctx, 'HTML_RECOVERED', `HTML5 parser recovered ${errors} markup issue(s)`);
  const body = elements(doc, 'body')[0],
    head = elements(doc, 'head')[0];
  ctx.doc = doc;
  ctx.body = body;
  ctx.title = text(elements(doc, 'title')[0] || {}).trim() || 'COLite document';
  const rejected = new Set(['script', 'iframe', 'object', 'embed', 'base', 'form', 'input', 'button', 'textarea', 'select', 'video', 'audio', 'source', 'track', 'applet', 'canvas', 'animate', 'animateTransform', 'animateMotion', 'set']);
  let serial = 0;
  function sanitize(parent) {
    parent.childNodes = children(parent).filter(n => {
      if (rejected.has(n.tagName)) {
        warn(ctx, 'ELEMENT_REMOVED', `Removed inactive or unsupported <${n.tagName}>`, n);
        return false;
      }
      if (n.tagName === 'meta' && /content-security-policy/i.test(attr(n, 'http-equiv') || '')) return false;
      if (n.tagName === 'meta' && /refresh/i.test(attr(n, 'http-equiv') || '')) {
        warn(ctx, 'REDIRECT_REMOVED', 'HTML refresh removed', n);
        return false;
      }
      if (n.tagName) {
        if (attr(n, 'data-colite-chart') !== undefined) warn(ctx, 'CHART_NOT_SUPPORTED', 'Native charts are not implemented; provide an adjacent data table and summary', n);
        if ((n.attrs || []).some(a => /^on/i.test(a.name))) warn(ctx, 'SCRIPT_ATTRIBUTE_REMOVED', 'Removed document event handlers', n);
        n.attrs = (n.attrs || []).filter(a => !/^on/i.test(a.name) && !['srcdoc', 'action', 'formaction', 'nonce', 'integrity'].includes(a.name));
        setAttr(n, 'data-colite-node', ++serial);
        ctx.nodes.set(String(serial), n);
        for (const a of n.attrs) if (a.name.startsWith('data-colite-') && a.name !== 'data-colite-node' && !knownAttrs.has(a.name.slice(12))) warn(ctx, 'UNKNOWN_EXTENSION', `Ignored ${a.name}`, n);
        if (n.tagName === 'a') {
          const href = attr(n, 'href') || '';
          if (href && !/^(https?:|mailto:|tel:|#)/i.test(href)) {
            n.attrs = n.attrs.filter(a => a.name !== 'href');
            warn(ctx, 'LINK_REMOVED', 'Link scheme is not supported', n);
          }
          n.attrs = n.attrs.filter(a => a.name !== 'target');
        }
        // SVG URLs are local fragment references or embedded images only.
        for (const a of n.attrs) if (['href', 'xlink:href'].includes(a.name) && n.tagName !== 'a' && !a.value.startsWith('#')) {
          const value = resource(a.value, ctx, ctx.root);
          a.value = value || '';
        }
        if (n.tagName === 'img') {
          const value = resource(attr(n, 'src') || '', ctx, ctx.root);
          setAttr(n, 'src', value || '');
          n.attrs = n.attrs.filter(a => !['srcset', 'sizes'].includes(a.name));
        }
        if (n.tagName === 'style') {
          for (const c of children(n)) if (c.nodeName === '#text') c.value = css(c.value, ctx, ctx.root);
        }
        if (attr(n, 'style')) setAttr(n, 'style', css(attr(n, 'style'), ctx, ctx.root));
        if (n.tagName === 'link') {
          if ((attr(n, 'rel') || '').toLowerCase() === 'stylesheet') {
            try {
              const file = resolveLocal(attr(n, 'href'), ctx, ctx.root);
              const value = css(fs.readFileSync(file, 'utf8'), ctx, path.dirname(file));
              n.tagName = n.nodeName = 'style';
              n.attrs = [];
              n.childNodes = [{
                nodeName: '#text',
                value,
                parentNode: n
              }];
            } catch (e) {
              warn(ctx, 'STYLESHEET_BLOCKED', e.message, n);
              return false;
            }
          } else return false;
        }
        sanitize(n);
      }
      return true;
    });
  }
  sanitize(doc);
  // Force an offline, script-free document, including SVG subresources.
  const policy = "default-src 'none'; script-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; connect-src 'none'; media-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";
  head.childNodes.unshift({
    nodeName: 'meta',
    tagName: 'meta',
    attrs: [{
      name: 'http-equiv',
      value: 'Content-Security-Policy'
    }, {
      name: 'content',
      value: policy
    }],
    childNodes: [],
    parentNode: head
  });
  head.childNodes.unshift({
    nodeName: 'meta',
    tagName: 'meta',
    attrs: [{
      name: 'charset',
      value: 'utf-8'
    }],
    childNodes: [],
    parentNode: head
  });
  const defaultStyle = 'html{color-scheme:light;-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-family:Arial,"PingFang SC","AppleGothic",sans-serif;font-size:16px;line-height:1.5;margin:0;color:#202939}img,svg{max-width:100%;height:auto}table{border-collapse:collapse}@media print{[data-colite-target]:not([data-colite-target*="pdf"]){display:none!important}}th,td{padding:6px}pre{white-space:pre-wrap}[data-colite-page-break="before"],[data-colite-page-break="true"]{break-before:page}[data-colite-page-break="after"]{break-after:page}[data-colite-slide]{box-sizing:border-box;break-after:page}[data-colite-slide]:last-child{break-after:auto}';
  head.childNodes.unshift({
    nodeName: 'style',
    tagName: 'style',
    attrs: [],
    childNodes: [{
      nodeName: '#text',
      value: defaultStyle
    }],
    parentNode: head
  });
  ctx.html = '<!doctype html>' + serialize(doc);
  ctx.page = pageOptions(ctx);
  return ctx;
}
function resolveLocal(ref, ctx, base) {
  if (!ref || /^[a-z][a-z\d+.-]*:/i.test(ref) || ref.startsWith('//')) throw new Error('Remote and absolute resource URLs are blocked');
  const decoded = decodeURIComponent(ref.split(/[?#]/)[0]);
  if (path.isAbsolute(decoded)) throw new Error('Resource must be relative to the authorized base directory');
  if (!ctx.root || !base) throw new Error('Local resources require a base directory');
  const real = fs.realpathSync(path.resolve(base, decoded));
  const relative = path.relative(ctx.root, real);
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative)) throw new Error('Resource escapes the authorized base directory');
  if (!fs.statSync(real).isFile() || fs.statSync(real).size > 20 * 1024 * 1024) throw new Error('Resource is not a file or exceeds 20 MiB');
  return real;
}
function resource(ref, ctx, base) {
  try {
    if (/^data:/i.test(ref)) {
      if (!/^data:(image\/(png|jpeg|gif|webp|svg\+xml|bmp)|font\/(woff2?|ttf|otf)|application\/font[^;,]*);base64,[\da-z+/=\s]+$/i.test(ref)) throw new Error('Only base64 image/font data URLs are supported');
      if (ref.length > 28 * 1024 * 1024) throw new Error('Embedded resource exceeds 20 MiB');
      return ref;
    }
    const file = resolveLocal(ref, ctx, base);
    if (ctx.resources.has(file)) return ctx.resources.get(file);
    const type = mime[path.extname(file).slice(1).toLowerCase()];
    if (!type || type === 'text/css') throw new Error('Unsupported local resource type');
    let data = fs.readFileSync(file);
    ctx.resourceBytes += data.length;
    if (ctx.resourceBytes > 64 * 1024 * 1024) throw new Error('Total local resource size exceeds 64 MiB');
    if (type === 'image/svg+xml') data = Buffer.from(safeSvg(data.toString('utf8')));
    const url = `data:${type};base64,${data.toString('base64')}`;
    ctx.resources.set(file, url);
    return url;
  } catch (e) {
    warn(ctx, 'RESOURCE_BLOCKED', `${ref.slice(0, 100)}: ${e.message}`);
    return '';
  }
}
function safeSvg(svg) {
  const tree = parse(svg);
  const cleanStyle = s => s.replace(/@import[^;]*;?/gi, '').replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (_, a, b, c) => {
    const ref = (a ?? b ?? c).trim();
    return ref.startsWith('#') ? `url("${ref}")` : 'none';
  });
  for (const n of all(tree, n => !!n.tagName)) {
    n.attrs = (n.attrs || []).filter(a => !/^on/i.test(a.name) && a.name !== 'src' && (!['href', 'xlink:href'].includes(a.name) || a.value.startsWith('#')));
    for (const a of n.attrs) if (a.name === 'style') a.value = cleanStyle(a.value);
    if (n.tagName === 'style') for (const t of children(n)) if (t.nodeName === '#text') t.value = cleanStyle(t.value);
    n.childNodes = children(n).filter(c => !['script', 'foreignObject', 'animate', 'animateTransform', 'animateMotion', 'set'].includes(c.tagName));
  }
  const s = elements(tree, 'svg')[0];
  return s ? serializeOuter(s) : '';
}
function css(source, ctx, base) {
  for(const m of source.matchAll(/(?:^|[;{])\s*([-\w]+)\s*:\s*([^;{}]+)/g)) {
    const property=m[1].toLowerCase(),value=m[2].trim().replace(/!important\s*$/i,'').trim();
    if(source[m.index+m[0].length]==='{'||/^(src|size|font-display|unicode-range|page-orientation|bleed|marks)$/.test(property)||/url\(/i.test(value)||value.length>512||(value.match(/"/g)||[]).length%2||(value.match(/'/g)||[]).length%2)continue;
    if(ctx.cssDeclarations.size<500)ctx.cssDeclarations.set(property+':'+value,{property,value});
  }

  source = source.replace(/@import\s+(?:url\(\s*)?["']?([^"'\s);]+)["']?\s*\)?[^;]*;/gi, (full, ref) => {
    try {
      const file = resolveLocal(ref, ctx, base);
      if (ctx.resources.has('css:' + file)) throw new Error('Recursive CSS import');
      ctx.resources.set('css:' + file, true);
      return css(fs.readFileSync(file, 'utf8'), ctx, path.dirname(file));
    } catch (e) {
      warn(ctx, 'IMPORT_BLOCKED', e.message);
      return '';
    }
  });
  source = source.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi, (_, a, b, c) => `url("${resource((a ?? b ?? c).trim(), ctx, base)}")`);
  source = source.replace(/@import[^;]*;?/gi, () => {
    warn(ctx, 'IMPORT_BLOCKED', 'Unsupported CSS import syntax');
    return '';
  });
  for (const face of source.matchAll(/@font-face\s*\{([^}]+)\}/gi)) {
    const family = /font-family\s*:\s*([^;]+)/i.exec(face[1]);
    if (family) ctx.localFonts.add(family[1].trim().replace(/["']/g, ''));
  }
  return source;
}
export function pageOptions(ctx) {
  const styles = elements(ctx.doc, 'style').map(n => children(n).map(n => n.value || '').join('')).join('\n');
  const block = /@page(?:\s*[^{}]*)\{([^}]+)\}/i.exec(styles)?.[1] || '';
  const size = (ctx.request.page?.size || /\bsize\s*:\s*([^;]+)/i.exec(block)?.[1] || 'A4').trim();
  let [width, height] = /letter/i.test(size) ? [612, 792] : /a3/i.test(size) ? [841.89, 1190.55] : [595.276, 841.89];
  if (!/a4|a3|letter|portrait|landscape/i.test(size)) {
    const parts = size.split(/\s+/);
    if (parts.length === 2) {
      width = length(parts[0]) * 0.75;
      height = length(parts[1]) * 0.75;
    } else warn(ctx, 'PAGE_SIZE_FALLBACK', 'Unknown page size; using A4');
  }
  if (ctx.request.page?.width_mm) width = ctx.request.page.width_mm * 72 / 25.4;
  if (ctx.request.page?.height_mm) height = ctx.request.page.height_mm * 72 / 25.4;
  if ((ctx.request.page?.orientation || (/landscape/i.test(size) ? 'landscape' : 'portrait')) === 'landscape' && width < height) [width, height] = [height, width];
  const margin = String(ctx.request.page?.margin || /\bmargin\s*:\s*([^;]+)/i.exec(block)?.[1] || '15mm').trim().split(/\s+/).map(v => length(v, NaN) * .75);
  if (margin.length < 1 || margin.length > 4) throw Object.assign(new Error('Margins require one to four CSS lengths'), {
    code: 'INVALID_ARGUMENT'
  });
  const [top, right = top, bottom = top, left = right] = margin;
  if (![width, height, top, right, bottom, left].every(Number.isFinite) || width < 72 || height < 72 || width > 2880 || height > 2880 || Math.min(top, right, bottom, left) < 0 || left + right >= width || top + bottom >= height) throw Object.assign(new Error('Invalid page dimensions or margins'), {
    code: 'INVALID_ARGUMENT'
  });
  return {
    width,
    height,
    top,
    right,
    bottom,
    left
  };
}
// Portable fallback uses a deliberately small CSS subset. macOS uses computed WebKit styles.
export function applyLayout(ctx, layout) {
  const inherited = ['font-family', 'font-size', 'font-weight', 'font-style', 'color', 'line-height', 'text-align', 'white-space'];
  function visit(n, parent = {}) {
    if (!n.tagName) {
      children(n).forEach(c => visit(c, parent));
      return;
    }
    const style = {};
    inherited.forEach(k => {
      if (parent[k]) style[k] = parent[k];
    });
    if (/^h[1-6]$/.test(n.tagName)) {
      style['font-size'] = 32 - (+n.tagName[1] - 1) * 3 + 'px';
      style['font-weight'] = '700';
    }
    if (['b', 'strong', 'th'].includes(n.tagName)) style['font-weight'] = '700';
    if (['i', 'em'].includes(n.tagName)) style['font-style'] = 'italic';
    if (n.tagName === 'u') style['text-decoration-line'] = 'underline';
    if (['s', 'del', 'strike'].includes(n.tagName)) style['text-decoration-line'] = 'line-through';
    if (['code', 'pre'].includes(n.tagName)) style['font-family'] = 'Courier New';
    for (const part of (attr(n, 'style') || '').split(';')) {
      const i = part.indexOf(':');
      if (i > 0) style[part.slice(0, i).trim()] = part.slice(i + 1).trim();
    }
    const b = layout?.nodes?.[attr(n, 'data-colite-node')];
    n.computed = {
      ...style,
      ...b?.style
    };
    n.box = b || {
      x: length(style.left),
      y: length(style.top),
      width: length(style.width, 640),
      height: length(style.height, 28)
    };
    children(n).forEach(c => visit(c, n.computed));
  }
  visit(ctx.doc, {
    'font-family': 'Arial',
    'font-size': '16px',
    color: '#202939',
    'line-height': '24px'
  });
  ctx.layout = layout;
}
export function visible(n, target) {
  for (let p = n; p; p = p.parentNode) {
    if (p.computed?.display === 'none' || attr(p, 'data-colite-target') && !attr(p, 'data-colite-target').split(',').map(v => v.trim()).includes(target)) return false;
  }
  return true;
}
export function targetWarnings(ctx, target) {
  if (target === 'md') {
    if (elements(ctx.doc, 'style').length) warn(ctx, 'VISUAL_STYLES_REMOVED', 'Markdown preserves semantic content; visual CSS is omitted', null, target);
    return;
  }
  if (target === 'pdf') return;
  if(ctx.hasGeneratedContent)warn(ctx,'GENERATED_CONTENT_OMITTED','CSS pseudo-element content is not mapped to Office objects; use semantic HTML or an explicit local raster fallback',null,target);
  for (const n of ctx.nodes.values()) {
    if (!visible(n, target)) continue;
    const style = attr(n, 'style') || '',
      c = n.computed || {};
    if (target === 'docx' && ['div', 'section', 'article'].includes(n.tagName) && c['background-color'] && c['background-color'] !== 'rgba(0, 0, 0, 0)') warn(ctx, 'CONTAINER_STYLE_DOWNGRADED', 'Container background becomes semantic paragraphs in Word', n, target);
    if (['transform', 'filter', 'box-shadow'].some(k => c[k] && c[k] !== 'none') || target === 'docx' && ['grid', 'flex'].includes(c.display) || c['background-image'] && c['background-image'] !== 'none') warn(ctx, 'STYLE_DOWNGRADED', 'This visual style has no direct native Office equivalent', n, target);
    if (/\b(transform|filter|box-shadow|animation|transition)\s*:|gradient\(/i.test(style) || target === 'docx' && /\b(position\s*:\s*(absolute|fixed)|display\s*:\s*(grid|flex))/.test(style)) warn(ctx, 'STYLE_DOWNGRADED', 'This visual style has no direct native Office equivalent', n, target);
    if (attr(n, 'data-colite-chart') !== undefined) warn(ctx, 'CHART_DOWNGRADED', 'Native charts are not implemented; provide an adjacent data table and textual summary', n, target);
  }
}
