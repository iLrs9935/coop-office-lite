/* Trusted UI only. User HTML is sanitized by the shared compiler and isolated in a script-free iframe. */
(async function () {
  'use strict';

  const $ = id => document.getElementById(id),
    tauri = window.__TAURI__,
    invoke = tauri.core.invoke;
  const dictionary = await fetch('i18n.json').then(r => r.json());
  let strings = {},
    context = {},
    dirty = false,
    busy = false,
    saving = false,
    revision = 0,
    previewRevision = 0,
    timer = null,
    guideData = null,
    automationData = null;
  const query = new URLSearchParams(location.search),
    source = $('source'),
    draftKey = 'colite-html-draft-v1';
  const t = k => strings[k] || dictionary.en[k] || k;
  function status(value) {
    $('status').textContent = value;
  }
  function language() {
    const code = window.EoUiLanguage.resolve(window.EoUiLanguage.preference());
    strings = dictionary[code] || dictionary.en;
    document.documentElement.lang = code;
    document.querySelectorAll('[data-t]').forEach(e => e.textContent = t(e.dataset.t));
    $('source').setAttribute('aria-label', t('source'));
    $('preview').title = t('preview');
    $('language').value = window.EoUiLanguage.preference();
    $('language').setAttribute('aria-label', t('language'));
    $('theme').setAttribute('aria-label', t('appearance'));
    $('specTarget').options[0].text = t('all');
    $('example').options[0].text = t('examples') + ' · ' + (code.startsWith('zh') ? '商务报告' : 'Business report');
    $('example').options[1].text = 'Word';
    $('example').options[2].text = 'PowerPoint';
    $('example').options[3].text = 'Excel';
    $('example').options[4].text = 'Markdown';
    $('example').options[5].text = code.startsWith('zh') ? '多格式综合示例' : 'All formats';
    updateName();
  }
  function theme() {
    const pref = localStorage.getItem('eo-start-theme') || 'dark';
    $('theme').value = pref;
    document.documentElement.dataset.theme = pref === 'system' ? matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light' : pref;
  }
  const media = matchMedia('(prefers-color-scheme:dark)');
  media.addEventListener('change', theme);
  window.addEventListener('storage', () => {
    theme();
    language();
  });
  $('theme').onchange = () => {
    localStorage.setItem('eo-start-theme', $('theme').value);
    theme();
  };
  const langs = window.EoUiLanguage.supported;
  const system = document.createElement('option');
  system.value = window.EoUiLanguage.system;
  system.textContent = '🌐 System';
  $('language').append(system);
  langs.forEach(item => {
    const option = document.createElement('option');
    option.value = item.code;
    option.textContent = item.nativeName;
    $('language').append(option);
  });
  $('language').onchange = () => {
    window.EoUiLanguage.setPreference($('language').value);
    language();
  };
  function action(name, payload = {}) {
    return invoke('compiler_action', {
      action: name,
      payload
    });
  }
  function fail(error) {
    status(t('error') + ': ' + String(error?.message || error));
  }
  function updateName() {
    const name = context.path?.split(/[\\/]/).pop() || 'Untitled.html';
    $('name').textContent = (dirty ? '● ' : '') + name;
    invoke('set_window_title', {
      name: t('title') + ' — ' + name
    }).then(() => invoke('set_document_modified', {
      modified: dirty
    })).catch(() => {});
  }
  function setContext(value) {
    context = value || {};
    $('basePath').textContent = context.base_dir || '—';
    $('basePath').title = context.base_dir || '';
    $('outputPath').textContent = context.output_dir || '—';
    updateName();
  }
  function escape(s) {
    return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function highlight() {
    const tokens = source.value.split(/(<!--[\s\S]*?-->|<\/?[A-Za-z][^>]*>)/g);
    $('highlight').innerHTML = tokens.map(part => /^<!--/.test(part) ? '<span class="comment">' + escape(part) + '</span>' : /^<\/?[A-Za-z]/.test(part) ? '<span class="tag">' + escape(part) + '</span>' : escape(part)).join('') + '\n';
    syncScroll();
  }
  function syncScroll() {
    $('highlight').scrollTop = source.scrollTop;
    $('highlight').scrollLeft = source.scrollLeft;
  }
  source.addEventListener('scroll', syncScroll);
  function storeDraft() {
    try {
      localStorage.setItem(draftKey, JSON.stringify({
        html: source.value,
        saved: Date.now()
      }));
    } catch (_) {}
  }
  async function preview() {
    const seq = ++previewRevision;
    try {
      const result = await action('preview', {
        html: source.value
      });
      if (seq !== previewRevision) return;
      $('preview').srcdoc = result.html;
      const blocked = result.warnings.filter(w => /BLOCKED|REMOVED/.test(w.code)).length;
      if (blocked) status(t('preview') + ': ' + blocked + ' ' + t('error'));
    } catch (error) {
      if (seq === previewRevision) fail(error);
    }
  }
  function changed() {
    revision++;
    dirty = true;
    highlight();
    updateName();
    storeDraft();
    clearTimeout(timer);
    timer = setTimeout(preview, 400);
  }
  source.addEventListener('input', changed);
  source.addEventListener('keydown', event => {
    if (event.key === 'Tab') {
      event.preventDefault();
      const start = source.selectionStart;
      source.setRangeText('  ', start, source.selectionEnd, 'end');
      changed();
    }
  });
  async function confirmDiscard() {
    return !dirty || (await tauri.dialog.confirm(t('unsaved'), {
      title: t('title'),
      kind: 'warning'
    }));
  }
  async function replace(html, ctx, modified = false) {
    source.value = html;
    dirty = modified;
    setContext(ctx);
    revision++;
    highlight();
    await preview();
    status(t('done'));
  }
  async function save(as) {
    if (busy || saving) return;
    saving = true;
    const seq = revision;
    try {
      await invoke('set_save_pending', {
        pending: true
      });
      const result = await action('save', {
        html: source.value,
        save_as: !!as
      });
      if (result) {
        if (seq === revision) dirty = false;
        setContext(result);
        if (!dirty) localStorage.removeItem(draftKey);
        status(t('done'));
      }
    } catch (error) {
      fail(error);
    } finally {
      saving = false;
      await invoke('set_save_pending', {
        pending: false
      });
    }
  }
  $('save').onclick = () => save(false);
  $('saveAs').onclick = () => save(true);
  $('new').onclick = async () => {
    if (busy || !(await confirmDiscard())) return;
    await replace('<!doctype html>\n<html><head><meta charset="utf-8"><title>Document</title></head><body>\n<h1>COLite</h1>\n<p></p>\n</body></html>', {}, true);
  };
  $('open').onclick = async () => {
    if (busy || !(await confirmDiscard())) return;
    try {
      const result = await action('pick_open');
      if (result) await replace(result.html, result.context);
    } catch (error) {
      fail(error);
    }
  };
  $('base').onclick = async () => {
    try {
      const value = await action('pick_base');
      if (value) {
        setContext(value);
        await preview();
      }
    } catch (error) {
      fail(error);
    }
  };
  $('output').onclick = async () => {
    try {
      const value = await action('pick_output');
      if (value) setContext(value);
    } catch (error) {
      fail(error);
    }
  };
  const exampleTargets = {
    report: ['pdf', 'docx', 'md'],
    document: ['docx'],
    presentation: ['pptx'],
    spreadsheet: ['xlsx'],
    markdown: ['md'],
    comprehensive: ['pdf', 'docx', 'pptx', 'xlsx', 'md']
  };
  async function loadExample(name, ask = true) {
    if (busy || ask && !(await confirmDiscard())) return;
    const result = await action('example', {
      name
    });
    await replace(result.html, result.context, true);
    $('formats').querySelectorAll('input').forEach(e => e.checked = exampleTargets[name].includes(e.value));
  }
  $('load').onclick = () => loadExample($('example').value).catch(fail);
  $('home').onclick = async () => {
    if (busy || !(await confirmDiscard())) return;
    await invoke('set_document_modified', {
      modified: false
    });
    await invoke('close_document');
    location.href = '../index.html';
  };
  tauri.event.listen('confirm-close', async () => {
    if (busy || !(await confirmDiscard())) return;
    await invoke('force_close');
  });
  // Files queued by the OS are routed through the normal start-screen opener after preserving this draft.
  tauri.event.listen('pending-open-file', async () => {
    try {
      let file;
      while (file = await invoke('take_pending_open_file')) {
        await invoke('open_in_new_window', {
          token: file.token
        });
      }
    } catch (error) {
      fail(error);
    }
  });
  document.addEventListener('keydown', e => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      save(e.shiftKey);
    }
  });
  $('compile').onclick = async () => {
    if (busy) return;
    if (!context.output_dir) {
      const value = await action('pick_output');
      if (!value) {
        status(t('chooseFolder'));
        return;
      }
      setContext(value);
    }
    const targets = [...$('formats').querySelectorAll('input:checked')].map(e => e.value);
    if (!targets.length) {
      status(t('formats'));
      return;
    }
    busy = true;
    $('compile').disabled = true;
    $('progress').hidden = false;
    $('results').replaceChildren();
    status(t('progress'));
    try {
      const value = await action('compile', {
        html: source.value,
        targets,
        overwrite: $('overwrite').checked,
        page: {
          size: $('page').value,
          orientation: $('orientation').value,
          margin: $('margin').value
        }
      });
      for (const item of value.results) {
        const card = document.createElement('div');
        card.className = 'result' + (item.ok ? '' : ' failed');
        const heading = document.createElement('strong');
        heading.textContent = item.target.toUpperCase() + ' · ' + t(item.ok ? 'success' : 'failed');
        card.append(heading);
        const info = document.createElement('p');
        info.textContent = item.ok ? item.path + ' · ' + Math.ceil(item.size_bytes / 1024) + ' KiB' : item.error.message;
        card.append(info);
        if (item.ok) {
          const open = document.createElement('button');
          open.textContent = t('openResult');
          open.onclick = () => action('open_result', {
            path: item.path
          }).catch(fail);
          card.append(open);
        }
        const notes = {
          missing_fonts: item.missing_fonts || [],
          warnings: item.warnings || [],
          elements: item.elements
        };
        if (notes.warnings.length || notes.missing_fonts.length) {
          const details = document.createElement('details'),
            summary = document.createElement('summary'),
            pre = document.createElement('pre');
          summary.textContent = t('warnings') + ' · ' + notes.warnings.length;
          pre.textContent = JSON.stringify(notes, null, 2);
          details.append(summary, pre);
          card.append(details);
        }
        $('results').append(card);
      }
      status(t(value.status === 'success' ? 'success' : value.status === 'partial' ? 'partial' : 'failed'));
    } catch (error) {
      fail(error);
    } finally {
      busy = false;
      $('compile').disabled = false;
      $('progress').hidden = true;
    }
  };
  $('showFolder').onclick = () => action('open_folder').catch(fail);
  function appendText(parent, tag, value) {
    const e = document.createElement(tag);
    e.textContent = value;
    parent.append(e);
    return e;
  }
  async function renderGuide() {
    guideData = await action('spec', {
      target: $('specTarget').value || undefined
    });
    const host = $('guideContent');
    host.replaceChildren();
    if (guideData.target) {
      appendText(host, 'h3', guideData.target.toUpperCase() + ' · ' + guideData.version);
      const c = guideData.capabilities;
      appendText(host, 'p', c.native_output);
      for (const key of ['elements', 'styles', 'degradation']) {
        appendText(host, 'h3', t(key));
        const ul = document.createElement('ul');
        c[key].forEach(v => appendText(ul, 'li', v));
        host.append(ul);
      }
      appendText(host, 'pre', c.minimal_html);
      appendText(host, 'h3', t('extensions') + ' · data-colite-*');
      appendText(host, 'pre', JSON.stringify(guideData.extensions, null, 2));
    } else {
      appendText(host, 'p', 'COLite HTML Compiler · ' + guideData.version);
      appendText(host, 'pre', JSON.stringify(guideData, null, 2));
    }
  }
  $('spec').onclick = () => {
    $('specTarget').value = [...$('formats').querySelectorAll('input:checked')][0]?.value || '';
    $('guide').showModal();
    renderGuide().catch(fail);
  };
  $('specTarget').onchange = () => renderGuide().catch(fail);
  $('guideExample').onclick = () => {
    $('guide').close();
    loadExample({
      pdf: 'report',
      docx: 'document',
      pptx: 'presentation',
      xlsx: 'spreadsheet',
      md: 'markdown'
    }[$('specTarget').value] || 'comprehensive').catch(fail);
  };
  async function copy(value) {
    await action('copy', {
      text: value
    });
    status(t('copied'));
  }
  $('copySpec').onclick = () => copy(JSON.stringify(guideData, null, 2)).catch(fail);
  $('copyAI').onclick = () => copy('Create a complete UTF-8 HTML document using this COLite compiler specification. Return HTML only. Preserve editable Office structure; use local relative or embedded resources, no scripts or remote assets. Use explicit data-colite-slide / data-colite-sheet structures for the selected target.\n\n' + JSON.stringify(guideData, null, 2)).catch(fail);
  async function diagnostics() {
    const host = $('automationContent');
    host.replaceChildren();
    appendText(host, 'p', t('progress'));
    automationData = await action('automation');
    host.replaceChildren();
    appendText(host, 'h3', 'CLI');
    appendText(host, 'p', (automationData.cli_installed ? '✓ ' : '') + automationData.executable);
    appendText(host, 'pre', JSON.stringify(automationData.executable) + ' compile report.html --to pdf,docx --output-dir ./output\n' + JSON.stringify(automationData.executable) + ' doctor --json');
    appendText(host, 'h3', 'MCP · stdio');
    appendText(host, 'p', t(automationData.doctor.healthy ? 'done' : 'error') + ' · stdio');
    appendText(host, 'pre', JSON.stringify(automationData.mcp_config, null, 2));
    appendText(host, 'p', automationData.tools.map(t => t.name).join(' · '));
    appendText(host, 'h3', t('diagnose'));
    appendText(host, 'pre', JSON.stringify(automationData.doctor.checks, null, 2));
  }
  $('automation').onclick = () => {
    $('automationDialog').showModal();
    diagnostics().catch(fail);
  };
  $('diagnose').onclick = () => diagnostics().catch(fail);
  $('installCLI').onclick = async () => {
    try {
      const value = await action('install_cli');
      appendText($('automationContent'), 'pre', value.path + '\n' + value.path_instruction);
      status(t('done'));
    } catch (error) {
      fail(error);
    }
  };
  $('copyConfig').onclick = () => copy(JSON.stringify(automationData?.mcp_config || {}, null, 2)).catch(fail);
  document.querySelectorAll('[data-close]').forEach(e => e.onclick = () => $(e.dataset.close).close());
  theme();
  language();
  try {
    const token = query.get('token');
    history.replaceState(null, '', location.pathname);
    if (token) {
      const result = await action('open_token', {
        token
      });
      await replace(result.html, result.context);
    } else {
      let draft;
      try {
        draft = JSON.parse(localStorage.getItem(draftKey));
      } catch (_) {}
      if (draft?.html && !query.has('help')) await replace(draft.html, {}, true);else await loadExample('report', false);
    }
    if (query.has('help')) {
      $('automationDialog').showModal();
      await diagnostics();
    }
    await invoke('js_log', {
      msg: '[HTML] Workbench ready: source=' + source.value.length + ' chars'
    }).catch(() => {});
  } catch (error) {
    fail(error);
  }
})();
