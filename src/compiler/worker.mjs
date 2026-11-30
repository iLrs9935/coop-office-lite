import fs from 'node:fs';
import spec from './spec.json' with {type:'json'};
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { serializeOuter } from 'parse5';
import { prepare, applyLayout, targetWarnings, attr, all, text, warn } from './policy.mjs';
import { docx, xlsx, pptx, saveParts } from './ooxml.mjs';
import { markdown } from './markdown.mjs';
function main(request) {
  const ctx = prepare(request.html, request);
  ctx.svg = serializeOuter;
  if (request.mode === 'preview') return {
    html: ctx.html,
    page: ctx.page,
    title: ctx.title,
    warnings: ctx.warnings
  };
  const work = request.work;
  fs.mkdirSync(work, {
    recursive: true
  });
  const targets = request.targets;
  let nativeResult = null,
    nativeError = null;
  const rasterIds = targets.some(t => ['docx', 'pptx'].includes(t)) ? all(ctx.body, n => n.tagName === 'svg' || attr(n, 'data-colite-raster') !== undefined || n.tagName === 'img' && !/^data:image\/(png|jpeg);/i.test(attr(n, 'src') || '')).map(n => attr(n, 'data-colite-node')) : [];
  const html = path.join(work, 'sanitized.html');
  fs.writeFileSync(html, ctx.html);
  if (request.helper && fs.existsSync(request.helper)) {
    const nativeRequest = {
      html,
      width: (ctx.page.width - ctx.page.left - ctx.page.right) * 4 / 3,
      page: ctx.page,
      raster_ids: rasterIds,
      declarations:[...ctx.cssDeclarations.values()],
      ...(targets.includes('pdf') ? {
        pdf: path.join(work, 'result.pdf')
      } : {})
    };
    const input = path.join(work, 'webkit.json');
    fs.writeFileSync(input, JSON.stringify(nativeRequest));
    const env = {
      ...process.env
    };
    delete env.NODE_OPTIONS;
    delete env.NODE_PATH;
    const result = spawnSync(request.helper, [input], {
      encoding: 'utf8',
      timeout: 90000,
      maxBuffer: 64 * 1024 * 1024,
      env
    });
    try {
      const r = JSON.parse(result.stdout);
      if (result.status !== 0 || !r.ok) throw new Error(r.error || result.stderr);
      nativeResult = r.result;
    } catch (e) {
      nativeError = result.error?.message || e.message;
    }
  } else nativeError = 'The packaged system-WebKit helper is unavailable on this platform';
  if (nativeError) warn(ctx, 'LAYOUT_UNAVAILABLE', nativeError);
  for (const id of nativeResult?.layout?.failed_images || []) {
    const n = ctx.nodes.get(id);
    if (n) {
      warn(ctx, 'IMAGE_DECODE_FAILED', 'The image could not be decoded; remaining document content is retained', n);
      const src = n.attrs.find(a => a.name === 'src');
      if (src) src.value = '';
    }
  }
  for(const d of nativeResult?.layout?.unsupported_styles||[])warn(ctx,'CSS_UNSUPPORTED',`System WebKit does not support ${d.property}: ${d.value.slice(0,100)}`);
  applyLayout(ctx, nativeResult?.layout);
  ctx.rasters = nativeResult?.rasters || {};
  const installed = new Set((request.installed_fonts || []).map(v => v.toLowerCase())),
    missing = new Set(),
    local = new Set([...ctx.localFonts].map(v => v.toLowerCase()));
  for (const n of ctx.nodes.values()) if (text(n).trim()) for (const family of (n.computed?.['font-family'] || '').split(',')) {
    const f = family.trim().replace(/["']/g, '');
    if (f && !/^(system-ui|serif|sans-serif|monospace|-apple-system|BlinkMacSystemFont|cursive|fantasy)$/i.test(f) && !installed.has(f.toLowerCase()) && !local.has(f.toLowerCase())) missing.add(f);
  }
  if (missing.size) warn(ctx, 'MISSING_FONTS', 'Some declared font families are not installed; fallback can change layout');
  const results = [];
  for (const target of targets) {
    ctx.counts = {};
    ctx.rasterized = new Set();
    try {
      targetWarnings(ctx, target);
      let artifact;
      if (target === 'pdf') {
        if (nativeError || !fs.existsSync(path.join(work, 'result.pdf'))) throw Object.assign(new Error(nativeError || 'PDF output missing'), {
          code: 'DEPENDENCY_UNAVAILABLE'
        });
        artifact = {
          file: 'result.pdf'
        };
        ctx.counts = {
          text: 'preserved as native text when present in HTML'
        };
      } else if (target === 'md') {
        const file = 'result.md';
        fs.writeFileSync(path.join(work, file), markdown(ctx));
        artifact = {
          file
        };
      } else {
        if (target === 'pptx' && !nativeResult) throw Object.assign(new Error('PPTX needs the packaged layout helper for reliable element positioning'), {
          code: 'DEPENDENCY_UNAVAILABLE'
        });
        const writer = {
          docx,
          xlsx,
          pptx
        }[target];
        if (!writer) throw Object.assign(new Error('Unsupported compile target ' + target), {
          code: 'UNSUPPORTED_FORMAT'
        });
        const parts = writer(ctx);
        const directory = target + '-parts';
        artifact = {
          directory,
          parts: saveParts(parts, path.join(work, directory))
        };
      }
      if (ctx.localFonts.size && ['docx', 'pptx', 'xlsx'].includes(target)) warn(ctx, 'LOCAL_FONT_NOT_EMBEDDED', 'Local webfonts render in PDF; Office stores font-family references and requires installation', null, target);
      results.push({
        target,
        ok: true,
        ...artifact,
        elements: {
          native: ctx.counts,
          rasterized: [...ctx.rasterized]
        },
        missing_fonts: target === 'md' ? [] : [...missing, ...(['docx', 'pptx', 'xlsx'].includes(target) ? [...ctx.localFonts].filter(f => !installed.has(f.toLowerCase())) : [])],
        warnings: ctx.warnings.filter(w => !w.target || w.target === target)
      });
    } catch (e) {
      results.push({
        target,
        ok: false,
        error: {
          code: e.code || 'COMPILE_ERROR',
          message: e.message
        },
        warnings: ctx.warnings.filter(w => !w.target || w.target === target),
        missing_fonts: [...missing]
      });
    }
  }
  return {
    spec_version: spec.version,
    title: ctx.title,
    results,
    warnings: ctx.warnings,
    missing_fonts: [...missing]
  };
}
try {
  const request = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
  const result = main(request);
  process.stdout.write(JSON.stringify({
    ok: true,
    result
  }) + '\n');
} catch (e) {
  process.stdout.write(JSON.stringify({
    ok: false,
    error: {
      code: e.code || 'COMPILE_ERROR',
      message: e.message
    }
  }) + '\n');
  process.exitCode = 1;
}
