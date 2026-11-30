// Run with node scripts/test-bridge-ui-language.mjs.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { loadBridge } from './bridge-test-harness.mjs';

const { sandbox, run, stopTimers } = await loadBridge();
try {
  const language = sandbox.EoUiLanguage;
  const storage = sandbox.localStorage;

  for (const [systemLocale, expected] of [
    ['zh-CN', 'zh'], ['zh-SG', 'zh'], ['zh-Hans-TW', 'zh'],
    ['zh-TW', 'zh-tw'], ['zh-HK', 'zh-tw'], ['zh-MO', 'zh-tw'],
    ['zh-Hant-CN', 'zh-tw'], ['zh_Hant_HK.UTF-8', 'zh-tw'],
    ['ja-JP', 'ja'], ['ko-KR', 'ko'], ['pt-PT', 'pt-pt'],
    ['sr-Cyrl-RS', 'sr-cyrl'],
  ]) {
    sandbox._eoSystemLocales = ['xx-XX', systemLocale];
    assert.equal(language.resolve(language.system), expected, systemLocale);
  }

  sandbox._eoSystemLocales = ['xx-XX'];
  sandbox.navigator.languages = ['xx-XX', 'ja-JP', 'ko-KR'];
  assert.equal(language.resolve(language.system), 'ja');
  sandbox.navigator.languages = [];
  sandbox.navigator.language = 'xx-XX';
  assert.equal(language.resolve(language.system), 'en');

  sandbox._eoSystemLocales = ['zh-Hant', 'ja-JP'];
  storage.setItem('eo-ui-lang', 'KO_kr');
  assert.equal(language.preference(), 'ko');
  assert.equal(language.resolve(language.preference()), 'ko');
  storage.setItem('eo-ui-lang', 'invalid');
  assert.equal(language.preference(), language.system);

  sandbox._eoSetLang('ja');
  assert.equal(storage.getItem('eo-ui-lang'), 'ja');
  assert.equal(sandbox._t('spreadsheet'), 'スプレッドシート');
  sandbox._eoSetLang(language.system);
  assert.equal(storage.getItem('eo-ui-lang'), null);
  assert.equal(sandbox._eoCurrentLang, 'zh-tw');
  assert.equal(sandbox._t('spreadsheet'), '試算表');

  const catalogs = run('_UI_STRINGS');
  const placeholders = (text) => (text.match(/\{\w+\}/g) || []).sort();
  for (const locale of ['zh', 'zh-tw', 'ja', 'ko']) {
    for (const [key, value] of Object.entries(catalogs.en)) {
      const translation = catalogs[locale][key];
      assert.ok(translation, `${locale} is missing ${key}`);
      assert.deepEqual(placeholders(translation), placeholders(value), `${locale} ${key}`);
    }
  }
} finally {
  stopTimers();
}
const source = await readFile(new URL('../src/editor-patches.js', import.meta.url), 'utf8');
const data = JSON.parse(await readFile(new URL('../src/editor-locale-overrides.json', import.meta.url), 'utf8'));
const start = source.indexOf('    var editorLocaleOverrides;');
const end = source.indexOf('    function _installFrameDiagnostics', start);
let requests = 0;
const context = vm.createContext({
  URL, Response,
  window: {
    fetch: async () => {
      requests++;
      return Response.json(data);
    },
  },
});
vm.runInContext(source.slice(start, end), context);
for (const [locale, editors] of Object.entries(data)) {
  for (const [editor, strings] of Object.entries(editors)) {
    const [providedKey, suppliedKey] = Object.keys(strings);
    const frame = {
      document: { baseURI: `https://example.test/web-apps/apps/${editor}/main/index.html` },
      fetch: async (url) => Response.json(url === 'locale/en.json'
        ? { [providedKey]: 'English', [suppliedKey]: 'English', unmapped: 'English fallback' }
        : { [providedKey]: 'Provided by editor' }),
    };
    context._installEditorLocaleFallback(frame);
    const catalog = await (await frame.fetch(`locale/${locale}.json`)).json();
    assert.equal(catalog[providedKey], 'Provided by editor');
    assert.equal(catalog[suppliedKey], strings[suppliedKey]);
    assert.equal(catalog.unmapped, 'English fallback');
  }
}
assert.equal(requests, 1);
console.log('System language, saved preferences and CJK translations passed.');
