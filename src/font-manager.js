// Missing font checks run for every Office editor, including presentations.
(function() {
  'use strict';
  var strings = {
    en: { title:'Fonts and replacements', checking:'Checking fonts…', failed:'Font check failed. Try again.', missing:'Missing fonts: {n}', ok:'Fonts', intro:'Missing fonts can change line breaks and spacing. Choose installed replacements, or download the original fonts.', scope:'Includes font references in masters and styles; some may not be used visibly. Replacing fonts does not guarantee identical layout.', embeddedNote:'This file includes embedded fonts. Availability here refers to locally installed fonts; embedded fonts may still require editor support.', installed:'Installed', absent:'Missing', keep:'Keep unchanged', download:'Official download', licensed:'Official site / licensing', unknown:'No verified official download link. Ask the document author for this font.', install:'After installing fonts through your system, restart COLite and reopen this document.', replace:'Save replacement copy and open', close:'Continue editing', refresh:'Check again', busy:'Creating copy…', save:'Save your changes before creating a replacement copy.', error:'Could not replace fonts: ', copy:'Choose a different file name to preserve the original.', embedded:'This file contains embedded fonts. Replacement copies are not supported yet.', unsupported:'Font checks currently support PPTX, DOCX, XLSX and their templates.', search:'Search installed fonts', column:'Replace with a local font', links:'Get original font' },
    zh: { title:'字体检查与替换', checking:'正在检查字体…', failed:'字体检查失败，请重试', missing:'缺少 {n} 种字体', ok:'字体', intro:'缺失字体可能改变换行和行距。你可以选择本机字体替换，或下载并安装原字体。', scope:'检测包含母版和样式中的字体声明，部分可能未实际显示。替换字体后仍需检查排版。', embeddedNote:'文件含嵌入字体。此处“缺失”表示本机未安装；嵌入字体能否显示还取决于编辑器支持。', installed:'已安装', absent:'缺失', keep:'保持不变', download:'官方下载', licensed:'官网 / 获取授权', unknown:'尚未收录可靠的官方下载地址，请向文档作者索取。', install:'通过系统安装字体后，请重启 COLite 并重新打开文档。', replace:'另存替换副本并打开', close:'继续编辑', refresh:'重新检查', busy:'正在生成副本…', save:'请先保存当前编辑，再生成字体替换副本。', error:'字体替换失败：', copy:'请使用其他文件名，保留原文件。', embedded:'此文件包含嵌入字体，暂不支持生成字体替换副本。', unsupported:'目前支持 PPTX、DOCX、XLSX 及其模板的字体检查与替换。', search:'搜索本机字体', column:'替换为本机字体', links:'获取原字体' },
    'zh-tw': { title:'字型檢查與替換', checking:'正在檢查字型…', failed:'字型檢查失敗，請重試', missing:'缺少 {n} 種字型', ok:'字型', intro:'缺少字型可能改變換行與行距。請選擇本機替代字型，或下載並安裝原字型。', scope:'包含母片與樣式的字型宣告，部分可能未實際顯示。替換後仍需檢查排版。', embeddedNote:'文件含嵌入字型。此處表示本機是否已安裝；嵌入字型的顯示仍取決於編輯器支援。', installed:'已安裝', absent:'缺少', keep:'保持不變', download:'官方下載', licensed:'官網 / 取得授權', unknown:'尚未收錄可靠的官方下載位址，請向文件作者索取。', install:'透過系統安裝字型後，請重新啟動 COLite 並開啟文件。', replace:'另存替換副本並開啟', close:'繼續編輯', refresh:'重新檢查', busy:'正在建立副本…', save:'請先儲存目前編輯，再建立字型替換副本。', error:'字型替換失敗：', copy:'請使用其他檔名，保留原始檔案。', embedded:'此文件含嵌入字型，暫不支援建立字型替換副本。', unsupported:'目前支援 PPTX、DOCX、XLSX 及其範本。', search:'搜尋本機字型', column:'替換為本機字型', links:'取得原字型' }
  };
  // Curated vendor pages only. Unknown families never become arbitrary URLs.
  var sources = [
    { match:/^(source han sans|思源黑体|思源黑體)(\b|\s|$)/i, url:'https://github.com/adobe-fonts/source-han-sans/releases', kind:'download' },
    { match:/^(source han serif|思源宋体|思源宋體)(\b|\s|$)/i, url:'https://github.com/adobe-fonts/source-han-serif/releases', kind:'download' },
    { match:/^inter(?: variable)?$/i, url:'https://rsms.me/inter/download/', kind:'download' },
    { match:/^(FZ|方正)/i, url:'https://www.foundertype.com/index.php', kind:'licensed' },
    { match:/^calibri(?: light)?$/i, url:'https://learn.microsoft.com/en-us/typography/font-list/calibri', kind:'licensed' }
  ];
  function sourceFor(name) { return sources.find(function(item) { return item.match.test(name); }) || null; }
  function t(key) { var dict = strings[window._eoCurrentLang] || strings.en; return dict[key] || strings.en[key] || key; }
  function invoke(command, args) { return window.__TAURI__.core.invoke(command,args); }
  var generation = 0, report = null, chip = null, dialog = null, rows = [], message = null, apply = null, loading = false;
  function node(tag, text, parent) { var el = document.createElement(tag); if (text) el.textContent = text; if (parent) parent.appendChild(el); return el; }
  function ensure() {
    if (chip) return;
    var style = node('style');
    style.textContent = '.eo-font-chip{position:fixed;right:20px;bottom:45px;z-index:10020;border:1px solid #a9b8c8;border-radius:20px;background:#fff;color:#173049;padding:8px 14px;font:13px system-ui;box-shadow:0 2px 8px #0002;cursor:pointer}.eo-font-dialog{width:min(820px,90vw);max-height:85vh;box-sizing:border-box;border:1px solid #c3cbd5;border-radius:14px;padding:26px;color:#173049;background:#fff;font:14px/1.5 system-ui}.eo-font-dialog::backdrop{background:#0005}.eo-font-dialog h2{margin:0 0 10px}.eo-font-dialog p{margin:8px 0}.eo-font-rows{overflow:auto;max-height:45vh;margin:20px 0}.eo-font-row{display:grid;grid-template-columns:minmax(160px,1fr) minmax(180px,1.3fr) minmax(150px,1fr);gap:14px;padding:14px 0;border-bottom:1px solid #dce2e9;align-items:center}.eo-font-row strong{overflow-wrap:anywhere}.eo-font-row small{display:block;color:#65768a}.eo-font-row input{box-sizing:border-box;width:100%;padding:7px;border:1px solid #adbaca;border-radius:6px;margin-bottom:6px}.eo-font-row select{width:100%;min-height:36px;background:#fff;color:#173049;border:1px solid #adbaca;border-radius:6px;padding:6px}.eo-font-dialog a{color:#1556b8}.eo-font-actions{display:flex;justify-content:flex-end;flex-wrap:wrap;gap:10px;margin-top:18px}.eo-font-actions button{font:inherit;padding:8px 14px;border:1px solid #a9b8c8;border-radius:7px;background:#fff;color:#173049;cursor:pointer}.eo-font-actions .primary{background:#173049;color:#fff}.eo-font-actions button:disabled{opacity:.45;cursor:default}.eo-font-message{color:#a52d25;white-space:pre-wrap}.eo-font-muted{color:#65768a;font-size:12px}@media(max-width:650px){.eo-font-row{grid-template-columns:1fr}}';
    document.head.appendChild(style);
    chip = node('button'); chip.type = 'button'; chip.className = 'eo-font-chip'; chip.hidden = true;
    chip.addEventListener('click',function() { if (!report) check(true); else show(); });
    document.body.appendChild(chip);
    dialog = node('dialog'); dialog.className = 'eo-font-dialog'; dialog.setAttribute('aria-label',t('title')); document.body.appendChild(dialog);
  }
  function updateApply() { if (apply) apply.disabled = loading || !rows.some(function(row) { return row.select.value; }); }
  function show() {
    ensure(); dialog.textContent = ''; rows = [];
    dialog.setAttribute('aria-label',t('title'));
    node('h2',t('title'),dialog);
    node('p',t('intro'),dialog);
    var scope = node('p',t('scope'),dialog); scope.className = 'eo-font-muted';
    if (report && report.embedded && report.embedded.length) node('p',t('embeddedNote'),dialog).className = 'eo-font-muted';
    var list = node('div','',dialog); list.className = 'eo-font-rows';
    if (report) report.references.forEach(function(font) {
      var row = node('div','',list); row.className = 'eo-font-row';
      var family = node('div','',row); node('strong',font.family,family);
      node('small',t(report.missing.indexOf(font.family) >= 0 ? 'absent' : 'installed'),family);
      var picker = node('div','',row);
      var search = node('input','',picker); search.type = 'search'; search.placeholder = t('search');
      search.setAttribute('aria-label',font.family+' · '+t('search'));
      var select = node('select','',picker); select.setAttribute('aria-label',font.family+' · '+t('column'));
      function filterFonts() {
        var previous = select.value, query = search.value.toLowerCase();
        select.textContent = '';
        var keep = node('option',t('keep'),select); keep.value = '';
        var matches = report.installed.filter(function(name) { return name !== font.family && name.toLowerCase().indexOf(query) !== -1; });
        if (previous) { matches = matches.filter(function(name) { return name !== previous; }); matches.unshift(previous); }
        matches.slice(0,40).forEach(function(name) { var option = node('option',name,select); option.value = name; });
        select.value = previous || ''; updateApply();
      }
      filterFonts(); search.addEventListener('input',filterFonts);
      select.addEventListener('change',updateApply); rows.push({ family:font.family, select:select });
      var linkBox = node('div','',row), source = sourceFor(font.family);
      if (source) { var link = node('a',t(source.kind),linkBox); link.href = source.url; link.target = '_blank'; link.rel = 'noopener noreferrer'; }
      else { var info = node('small',t('unknown'),linkBox); info.className = 'eo-font-muted'; }
    });
    node('p',t('install'),dialog).className = 'eo-font-muted';
    message = node('p',report ? '' : t('failed'),dialog); message.className = 'eo-font-message'; message.setAttribute('role','status');
    var actions = node('div','',dialog); actions.className = 'eo-font-actions';
    var refresh = node('button',t('refresh'),actions); refresh.addEventListener('click',function() { check(true); });
    var close = node('button',t('close'),actions); close.addEventListener('click',function() { dialog.close(); });
    apply = node('button',t('replace'),actions); apply.className = 'primary'; apply.addEventListener('click',replace);
    updateApply();
    if (!dialog.open) dialog.showModal();
  }
  async function check(open) {
    ensure();
    var id = ++generation;
    chip.hidden = false; chip.textContent = t('checking');
    try {
      await window._eoWaitForFonts();
      var result = await invoke('document_font_report');
      if (id !== generation) return;
      report = result;
      chip.textContent = report.missing.length ? t('missing').replace('{n}',report.missing.length) : t('ok');
      if (open || report.missing.length) show();
    } catch (e) {
      if (id !== generation) return;
      report = null;
      var error = String(e && e.message || e);
      if (/font-format-unsupported|font-no-document/.test(error)) { chip.hidden = true; return; }
      chip.textContent = t('failed');
      window._eoLog('[FONTS] check failed: '+error);
      if (open) show();
    }
  }
  async function replace() {
    if (loading || !report) return;
    if (window._eoHasUnsavedChanges()) { message.textContent = t('save'); return; }
    var replacements = {};
    rows.forEach(function(row) { if (row.select.value) replacements[row.family] = row.select.value; });
    if (!Object.keys(replacements).length) return;
    loading = true; updateApply(); apply.textContent = t('busy');
    var id = generation;
    try {
      var target = await invoke('replace_document_fonts',{ token:report.file.token, replacements:replacements });
      if (id !== generation || !target) return;
      dialog.close();
      // New window preserves the source document and its recovery session.
      await invoke('open_in_new_window',{token:target.token});
    } catch (e) {
      if (id !== generation) return;
      var error = String(e && e.message || e);
      message.textContent = error.indexOf('font-save-first') >= 0 ? t('save') :
        error.indexOf('font-copy-required') >= 0 ? t('copy') :
        error.indexOf('font-embedded-unsupported') >= 0 ? t('embedded') : t('error')+error;
    } finally { loading = false; if (apply) { apply.textContent = t('replace'); updateApply(); } }
  }
  function attach(api) {
    if (!api || api.__eoFontManager) return;
    api.__eoFontManager = true;
    ++generation; report = null;
    if (chip) chip.hidden = true;
    if (dialog && dialog.open) dialog.close();
    api.asc_registerCallback('asc_onDocumentContentReady',function() { check(false); });
  }
  window.EoFontManager = { attach:attach, check:check, sourceFor:sourceFor };
})();
