// Отладка: методы ytd-continuation-item-renderer (polymerController) и можно ли вызвать продолжение в скрытой вкладке.
import { launch, sleep } from './bidi.mjs';

const ff = await launch({ headless: true });
try {
  const fg = (await ff.contexts())[0].context;
  const bg = await ff.newTab(null, { background: true });
  await ff.activate(fg);
  await ff.nav(bg, 'https://www.youtube.com/@dgryzlovart/videos');
  await sleep(12000);
  const info = await ff.run(bg, async () => {
    const cont = document.querySelector('ytd-page-manager > :not([hidden]) ytd-continuation-item-renderer');
    if (!cont) return 'нет';
    const names = o => { const out = new Set(); for (let p = o, i = 0; p && p !== Object.prototype && i < 6; p = Object.getPrototypeOf(p), i++) for (const k of Object.getOwnPropertyNames(p)) out.add(k); return [...out]; };
    const pc = cont.polymerController;
    return { vis: document.visibilityState, rich: document.querySelectorAll('ytd-rich-item-renderer').length,
      ctrl: pc ? names(pc).filter(k => /visib|trigger|contin|shown|show|load|intersect|observe/i.test(k)) : null,
      el: names(cont).filter(k => /visib|trigger|contin|shown|intersect|observe/i.test(k)) };
  });
  console.log(JSON.stringify(info.vis), info.rich);
  for (let i = 0; i < 6; i++) {
    const r = await ff.run(bg, async () => {
      const cont = document.querySelector('ytd-page-manager > :not([hidden]) ytd-continuation-item-renderer');
      let called = false;
      if (cont && typeof cont.triggerContinuation === 'function') { cont.triggerContinuation(); called = true; }
      return { called };
    });
    await sleep(3000);
    console.log('triggerContinuation:', JSON.stringify(r), 'карточек:', await ff.run(bg, async () => document.querySelectorAll('ytd-page-manager > :not([hidden]) ytd-rich-item-renderer').length),
      'продолжение:', await ff.run(bg, async () => !!document.querySelector('ytd-page-manager > :not([hidden]) ytd-continuation-item-renderer')));
  }
} finally { await ff.close(); }
