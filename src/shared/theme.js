/* Тема страниц расширения: dark | light | auto (как в системе). Настройка — storage.local "settings".theme.
   Подключается в <head> до стилей: последняя тема лежит в localStorage, чтобы страница не мигала при открытии. */
(function (g) {
  'use strict';
  const YTS = g.YTS = g.YTS || {};
  const KEY = 'yts-theme', THEMES = ['dark', 'light', 'auto'], DEF = 'dark';
  const norm = t => (THEMES.includes(t) ? t : DEF);
  function apply(t) {
    t = norm(t);
    document.documentElement.dataset.theme = t;
    try { localStorage.setItem(KEY, t); } catch { /* нет localStorage — тема придёт из storage */ }
    return t;
  }
  try { apply(localStorage.getItem(KEY)); } catch { apply(DEF); }
  const st = g.browser && g.browser.storage;
  if (st) {
    st.local.get('settings').then(({ settings }) => apply(settings && settings.theme)).catch(() => {});
    st.onChanged.addListener((ch, area) => { if (area === 'local' && ch.settings) apply((ch.settings.newValue || {}).theme); });
  }
  YTS.theme = {
    THEMES,
    get: () => norm(document.documentElement.dataset.theme),
    async set(t) {
      const { settings } = await st.local.get('settings');
      await st.local.set({ settings: { ...(settings || {}), theme: apply(t) } });
    },
  };
})(globalThis);
