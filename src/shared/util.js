/* Общие мелочи: id, даты, длительность, тексты интерфейса.
   Обычный скрипт (не модуль): подключается в background, content script и страницах расширения. */
(function (g) {
  'use strict';
  const YTS = g.YTS = g.YTS || {};

  // «3 нед. назад», «1 г. назад», «2 days ago» → дни
  const UNIT_DAYS = [
    [/^(сек|second)/i, 0], [/^(мин|minute)/i, 0], [/^(ч|час|hour)/i, 0],
    [/^(дн|ден|день|дня|day)/i, 1], [/^(нед|week)/i, 7], [/^(мес|month)/i, 30], [/^(г|л|год|лет|year)/i, 365],
  ];
  function relToDays(text) {
    const m = /(\d+)\s*([a-zа-яё]+)/i.exec(text || '');
    if (!m) return null;
    for (const [re, d] of UNIT_DAYS) if (re.test(m[2])) return +m[1] * d;
    return null;
  }
  const isoDay = d => d.toISOString().slice(0, 10);
  const MONTHS = [/^(янв|jan)/i, /^(фев|feb)/i, /^(мар|mar)/i, /^(апр|apr)/i, /^(ма[йя]|may)/i, /^(июн|jun)/i,
    /^(июл|jul)/i, /^(авг|aug)/i, /^(сен|sep)/i, /^(окт|oct)/i, /^(ноя|nov)/i, /^(дек|dec)/i];
  let rtf = null;

  const util = YTS.util = {
    uid(prefix) { return prefix + '_' + Math.random().toString(36).slice(2, 10); },
    now() { return new Date().toISOString(); },
    sleep(ms) { return new Promise(r => setTimeout(r, ms)); },
    // приблизительная дата публикации по «N … назад» на момент base
    approxDate(text, base = new Date()) {
      const d = relToDays(text);
      return d == null ? null : isoDay(new Date(base.getTime() - d * 86400000));
    },
    // «6 сент. 2026 г.», «Премьера состоялась 6 сент. 2026 г.», «Sep 6, 2026» → 2026-09-06
    parseDate(text) {
      const s = String(text || '');
      const iso = /\d{4}-\d{2}-\d{2}/.exec(s);
      if (iso) return iso[0];
      const y = /\b(\d{4})\b/.exec(s);
      if (!y) return null;
      let mon = -1;
      for (const w of s.match(/[a-zа-яё]+/gi) || []) { mon = MONTHS.findIndex(re => re.test(w)); if (mon >= 0) break; }
      const d = /\b(\d{1,2})\b/.exec(s.replace(y[0], ''));
      if (mon < 0 || !d) return null;
      return `${y[1]}-${String(mon + 1).padStart(2, '0')}-${String(+d[1]).padStart(2, '0')}`;
    },
    // 10805 → «10,8 тыс. просмотров» (формы слова — ключ viewsForms: one|few|many|other)
    viewsText(n) {
      if (n == null || n === '' || isNaN(+n)) return '';
      const forms = util.t('viewsForms').split('|');
      const i = { one: 0, few: 1, many: 2 }[new Intl.PluralRules(util.locale()).select(+n)] ?? 3;
      return util.compactNumber(n) + ' ' + (forms[i] || forms[forms.length - 1]);
    },
    // просмотры как на YouTube: «750» → «750 просмотров», «1,4 млн» → «1,4 млн просмотров»; текст со словом — как есть
    viewsLabel(text) {
      const s = String(text || '').trim();
      if (!s || /[a-zа-яё]{4,}/i.test(s)) return s;
      const forms = util.t('viewsForms').split('|');
      const n = /^[\d\s .,]+$/.test(s) ? +s.replace(/[\s .,]/g, '') : NaN;
      const i = isNaN(n) ? 2 : ({ one: 0, few: 1, many: 2 }[new Intl.PluralRules(util.locale()).select(n)] ?? 3);
      return s + ' ' + (forms[i] || forms[forms.length - 1]);
    },
    durationSec(t) {
      if (!t || !/^\d+(:\d+)+$/.test(String(t).trim())) return null;
      return String(t).trim().split(':').reduce((a, x) => a * 60 + +x, 0);
    },
    durationText(sec) {
      if (sec == null || !isFinite(sec)) return '';
      sec = Math.round(sec);
      const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
      return (h ? h + ':' + String(m).padStart(2, '0') : String(m)) + ':' + String(s).padStart(2, '0');
    },
    // «3 нед. назад» от даты (YYYY-MM-DD или ISO), как пишет YouTube
    relTime(iso, now = Date.now()) {
      if (!iso) return '';
      const t = Date.parse(iso);
      if (isNaN(t)) return '';
      const days = Math.max(0, Math.floor((now - t) / 86400000));
      if (days < 1) return util.t('today');
      rtf = rtf || new Intl.RelativeTimeFormat(util.locale(), { style: 'long', numeric: 'always' });
      if (days < 7) return rtf.format(-days, 'day');
      if (days < 30) return rtf.format(-Math.floor(days / 7), 'week');
      if (days < 365) return rtf.format(-Math.floor(days / 30), 'month');
      return rtf.format(-Math.floor(days / 365), 'year');
    },
    compactNumber(n) {
      if (n == null || n === '' || isNaN(+n)) return '';
      return new Intl.NumberFormat(util.locale(), { notation: 'compact', maximumFractionDigits: 1 }).format(+n);
    },
    // язык форматов — язык текстов интерфейса (ключ locale в _locales), а не браузера
    locale() { const l = util.t('locale'); return l === 'locale' ? 'ru' : l; },
    norm(s) { return String(s || '').toLowerCase().replace(/ё/g, 'е'); },
    // текст интерфейса из _locales; подстановки — $1, $2 …
    t(key, ...subs) {
      const b = g.browser;
      const m = b && b.i18n ? b.i18n.getMessage(key, subs.map(String)) : '';
      return m || key;
    },
    // data-i18n="ключ" → текст, data-i18n-title / data-i18n-placeholder → атрибуты
    localize(root = document) {
      for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = util.t(el.dataset.i18n);
      for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = util.t(el.dataset.i18nTitle);
      for (const el of root.querySelectorAll('[data-i18n-placeholder]')) el.placeholder = util.t(el.dataset.i18nPlaceholder);
    },
    esc(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); },
  };
})(globalThis);
