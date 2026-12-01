// Exercises local dictionary selection through the real bridge: installed
// files, persistence, imports, unavailable choices and worker routing.
import { readFile } from 'node:fs/promises';
import { check, finish, loadBridge, projectRoot } from './bridge-test-harness.mjs';
const results = [];
const KEY = 'eo-spell-language-v1';
const settle = () => new Promise(resolve => setTimeout(resolve, 0));

async function setup(storage = {}, bundled = ['en_US', 'es_ES']) {
  let user = ['fr_FR', 'en_US', 'unsupported'];
  const env = await loadBridge({ storage,
    invoke: {
      list_user_dictionaries: () => ({ valid: user, skipped: ['de_DE'] }),
      import_dictionary: () => { user = [...user, 'de_DE']; return 'de_DE'; },
    },
    fetch: async url => ({ ok: true,
      json: async () => bundled,
      text: async () => JSON.stringify(['en_US', 'es_ES', 'fr_FR', 'de_DE']),
    }),
  });
  env.run(`
    window.frames = [];
    window.__select = { children: [], value: '',
      set textContent(value) { this.children = []; },
      appendChild(option) { this.children.push(option); }
    };
    document.getElementById = function(id) { return id === 'spell-language-select' ? __select : null; };
    document.createElement = function() { return {}; };
    window.__events = [];
    window.__enabled = [];
    window.__workers = [];
    window.__answers = [];
    window.__callbacks = {};
    window.__api = {
      _coSpellCheckInit: function() {}, SpellCheckApi: {},
      asc_registerCallback: function(name, fn) { __callbacks[name] = fn; },
      sendEvent: function(name, data) { __events.push({ name: name, data: data }); },
      asc_setSpellCheck: function(enabled) { __enabled.push(enabled); },
      asc_restartCheckSpelling: function() {}
    };
    window.AscDesktopEditor._editorWindow = {
      Asc: { editor: __api },
      AscCommon: { spellcheckGetLanguages: function() { return {
        1033: { name: 'en_US' }, 3082: { name: 'es_ES' },
        1036: { name: 'fr_FR' }, 1031: { name: 'de_DE' }
      }; } },
      asc_nativeOnSpellCheck: function(answer) { __answers.push(answer); }
    };
    window.Worker = function() { this.posted = []; __workers.push(this); };
    Worker.prototype.postMessage = function(task) { this.posted.push(task); };
    Worker.prototype.terminate = function() { this.terminated = true; };
    SpellCheckBridge.attach(__api);
    __callbacks.asc_onDocumentContentReady();
  `);
  await env.run('_eoRenderSpellLanguages()');
  await settle();
  return env;
}
function task(env, words, langs, type = 'spell') {
  env.run(`SpellCheckBridge.check(${JSON.stringify({type, usrWords: words, usrLang: langs, ParagraphId: 1, RecalcId: 1})});`);
}

const env = await setup();
check(results, 'only installed supported dictionaries plus None appear, without duplicates or partial pairs',
  env.run("__select.children.map(function(o) { return o.value; }).join()") === 'none,en_US,es_ES,fr_FR');
check(results, 'a fresh preference defaults to None and disables editor underlines',
  env.run("__select.value === 'none' && __enabled[__enabled.length - 1] === false"));
task(env, ['错别字', 'typpoo'], [1033, 1033]);
check(results, 'None answers all words as correct and starts no worker',
  env.run('__workers.length === 0 && __answers[__answers.length - 1].usrCorrect.every(Boolean)'));
check(results, 'None reports no active dictionaries to the editor',
  env.run('!__api.SpellCheckApi.checkDictionary(1033) && __events[__events.length - 1].data.length === 0'));

env.run("_eoChooseSpellLanguage('en_US')");
await settle();
check(results, 'choosing an installed dictionary persists and enables checking',
  env.sandbox.localStorage.getItem(KEY) === 'en_US' && env.run('__enabled[__enabled.length - 1] === true'));
task(env, ['typpoo', 'bonjouur'], [1033, 1036]);
check(results, 'only words tagged with the selected dictionary reach the worker',
  env.run("__workers.length === 1 && __workers[0].posted[1].usrWords.join() === 'typpoo'"));
check(results, 'the editor reports only the selected dictionary as active',
  env.run('__api.SpellCheckApi.checkDictionary(1033) && !__api.SpellCheckApi.checkDictionary(1036)'));
env.run(`
  var task = __workers[0].posted[1];
  __workers[0].onmessage({ data: { __eoTask: task.__eoTask, usrCorrect: [false] } });
`);
check(results, 'worker results are merged with unchecked languages kept correct',
  env.run("JSON.stringify(__answers[__answers.length - 1].usrCorrect) === '[false,true]'"));
// Leave a reply in flight, disable checking, then deliver the stale answer.
task(env, ['typpoo'], [1033]);
env.run("window.__oldTask = __workers[0].posted[2]; _eoChooseSpellLanguage('none');");
await settle();
const before = env.run('__answers.length');
env.run('__workers[0].onmessage({ data: { __eoTask: __oldTask.__eoTask, usrCorrect: [false] } });');
task(env, ['typpoo'], [1033]);
check(results, 'switching to None terminates the worker and drops stale misspelling replies',
  env.run(`__workers[0].terminated && __workers.length === 1 && __answers.length === ${before + 1} && __answers[__answers.length - 1].usrCorrect[0] === true && __enabled[__enabled.length - 1] === false`));
task(env, ['typpoo'], [1033], 'suggest');
check(results, 'None also returns empty suggestions without starting a worker',
  env.run('__answers[__answers.length - 1].usrSuggest[0].length === 0 && __workers.length === 1'));

env.run("_eoSetLang('zh')");
await env.run('_eoRenderSpellLanguages()');
check(results, 'None follows the UI language and shows the local file code beside the language name',
  env.run("__select.children[0].textContent === '无' && __select.children[1].textContent.includes('en_US')"));
env.sandbox.__TAURI__.dialog = { message: async () => {} };
await env.run('_eoAddLanguage()');
check(results, 'a newly imported local pair appears immediately without enabling checking',
  env.run("__select.children.some(function(o) { return o.value === 'de_DE'; }) && __select.value === 'none'"));
env.run("_eoChooseSpellLanguage('fr_FR')");
await settle();
task(env, ['bonjouur'], [1036]);
check(results, 'a user-installed dictionary can be selected and used',
  env.run("__workers.length === 2 && __workers[1].posted[1].usrLang[0] === 1036"));
env.stopTimers();

for (const choice of ['en_US', 'none', 'removed_dictionary']) {
  const restored = await setup({ [KEY]: choice });
  check(results, `a new session restores ${choice} (missing files fall back to None)`,
    restored.run('__select.value') === (choice === 'removed_dictionary' ? 'none' : choice));
  restored.stopTimers();
}
const empty = await setup({}, []);
check(results, 'with no bundled dictionaries local user dictionaries remain selectable',
  empty.run("__select.children.map(function(o) { return o.value; }).join()") === 'none,en_US,fr_FR');
empty.stopTimers();
const html = await readFile(`${projectRoot}/src/index.html`, 'utf8');
check(results, 'the settings label is associated with a real dropdown with a static None fallback',
  /for="spell-language-select"/.test(html) && /<select id="spell-language-select">\s*<option value="none"/.test(html));
finish(results);
