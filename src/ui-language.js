// Shared by the start screen and the standalone Markdown page.
(function(global) {
  'use strict';

  var supported = [
    { code: 'ar', nativeName: 'العربية' },
    { code: 'az', nativeName: 'Azərbaycan' },
    { code: 'be', nativeName: 'Беларуская' },
    { code: 'bg', nativeName: 'Български' },
    { code: 'ca', nativeName: 'Català' },
    { code: 'cs', nativeName: 'Čeština' },
    { code: 'da', nativeName: 'Dansk' },
    { code: 'de', nativeName: 'Deutsch' },
    { code: 'el', nativeName: 'Ελληνικά' },
    { code: 'en', nativeName: 'English' },
    { code: 'es', nativeName: 'Español' },
    { code: 'eu', nativeName: 'Euskara' },
    { code: 'fi', nativeName: 'Suomi' },
    { code: 'fr', nativeName: 'Français' },
    { code: 'gl', nativeName: 'Galego' },
    { code: 'he', nativeName: 'עברית' },
    { code: 'hu', nativeName: 'Magyar' },
    { code: 'hy', nativeName: 'Հայերեն' },
    { code: 'id', nativeName: 'Bahasa Indonesia' },
    { code: 'it', nativeName: 'Italiano' },
    { code: 'ja', nativeName: '日本語' },
    { code: 'ko', nativeName: '한국어' },
    { code: 'lo', nativeName: 'ລາວ' },
    { code: 'lv', nativeName: 'Latviešu' },
    { code: 'ms', nativeName: 'Bahasa Melayu' },
    { code: 'nl', nativeName: 'Nederlands' },
    { code: 'no', nativeName: 'Norsk' },
    { code: 'pl', nativeName: 'Polski' },
    { code: 'pt', nativeName: 'Português (Brasil)' },
    { code: 'pt-pt', nativeName: 'Português (Portugal)' },
    { code: 'ro', nativeName: 'Română' },
    { code: 'ru', nativeName: 'Русский' },
    { code: 'si', nativeName: 'සිංහල' },
    { code: 'sk', nativeName: 'Slovenčina' },
    { code: 'sl', nativeName: 'Slovenščina' },
    { code: 'sq', nativeName: 'Shqip' },
    { code: 'sr', nativeName: 'Srpski' },
    { code: 'sr-cyrl', nativeName: 'Српски' },
    { code: 'sv', nativeName: 'Svenska' },
    { code: 'tr', nativeName: 'Türkçe' },
    { code: 'uk', nativeName: 'Українська' },
    { code: 'ur', nativeName: 'اردو' },
    { code: 'vi', nativeName: 'Tiếng Việt' },
    { code: 'zh', nativeName: '简体中文' },
    { code: 'zh-tw', nativeName: '繁體中文' }
  ];

  var storageKey = 'eo-ui-lang';
  var system = 'system';
  var codes = new Set(supported.map(function(language) { return language.code; }));

  function match(locale) {
    if (typeof locale !== 'string') return null;
    var tag = locale.trim().toLowerCase().replace(/_/g, '-').split(/[.@]/)[0];
    var parts = tag.split('-');
    var language = parts[0];

    // Prefer an explicit script, even if the region usually uses the other one.
    if (language === 'zh') {
      if (parts[1] === 'hant') return 'zh-tw';
      if (parts[1] === 'hans') return 'zh';
      return ['tw', 'hk', 'mo'].indexOf(parts[1]) !== -1 ? 'zh-tw' : 'zh';
    }

    // Match more specific variants such as pt-PT or sr-Cyrl before the base.
    while (parts.length) {
      var code = parts.join('-');
      if (codes.has(code)) return code;
      parts.pop();
    }
    return null;
  }

  function preference() {
    try {
      return match(global.localStorage.getItem(storageKey)) || system;
    } catch (e) {
      return system;
    }
  }

  function setPreference(value) {
    var selected = match(value) || system;
    try {
      if (selected === system) global.localStorage.removeItem(storageKey);
      else global.localStorage.setItem(storageKey, selected);
    } catch (e) {}
    return selected;
  }

  function resolve(selected) {
    var manual = match(selected);
    if (manual) return manual;

    var navigator = global.navigator || {};
    var locales = (global._eoSystemLocales || [])
      .concat(Array.from(navigator.languages || []), navigator.language, navigator.userLanguage);
    for (var i = 0; i < locales.length; i++) {
      var code = match(locales[i]);
      if (code) return code;
    }
    return 'en';
  }

  global.EoUiLanguage = {
    supported: supported,
    system: system,
    preference: preference,
    setPreference: setPreference,
    resolve: resolve
  };
})(window);
