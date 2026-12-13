// Отладка: где лежат данные карточек плейлиста (yt-lockup-view-model) и как устроено продолжение на канале.
import { launch, sleep } from './bidi.mjs';

const ff = await launch({ headless: true });
try {
  const fg = (await ff.contexts())[0].context;
  await ff.nav(fg, 'https://www.youtube.com/playlist?list=PLjEaoINr3zgGUwGwXlj9kBe7TrVWNjkyv');
  await sleep(9000);
  console.log('плейлист:', JSON.stringify(await ff.run(fg, async () => {
    const l = document.querySelector('ytd-page-manager > :not([hidden]) yt-lockup-view-model');
    if (!l) return 'нет карточек';
    const chain = [];
    for (let e = l; e && chain.length < 14; e = e.parentElement) {
      const own = Object.keys(e).filter(k => !k.startsWith('__') && !/^(on|aria)/.test(k)).slice(0, 12);
      const d = e.data;
      chain.push({ tag: e.tagName.toLowerCase(), id: e.id || undefined, cls: (e.className && String(e.className).slice(0, 40)) || undefined,
        dataKeys: d && typeof d === 'object' ? Object.keys(d).slice(0, 8) : undefined, own });
    }
    const all = [...document.querySelectorAll('ytd-page-manager > :not([hidden]) *')].filter(e => { const d = e.data; return d && typeof d === 'object' && (Array.isArray(d.contents) || Array.isArray(d.items)); })
      .map(e => ({ tag: e.tagName.toLowerCase(), n: (e.data.contents || e.data.items).length, first: Object.keys((e.data.contents || e.data.items)[0] || {})[0] }));
    return { chain, withLists: all.slice(0, 15), lockupKeys: Object.keys(l).slice(0, 30) };
  }), null, 1));

  await ff.nav(fg, 'https://www.youtube.com/@dgryzlovart/videos');
  await sleep(7000);
  console.log('канал:', JSON.stringify(await ff.run(fg, async () => {
    const cont = document.querySelector('ytd-page-manager > :not([hidden]) ytd-continuation-item-renderer');
    if (!cont) return 'нет ytd-continuation-item-renderer';
    const protoNames = [];
    for (let p = Object.getPrototypeOf(cont), i = 0; p && i < 4; p = Object.getPrototypeOf(p), i++) protoNames.push(...Object.getOwnPropertyNames(p).filter(k => /visib|trigger|contin|shown|load|resolve|execute/i.test(k)));
    return { data: cont.data && JSON.stringify(cont.data).slice(0, 400), own: Object.keys(cont).filter(k => !k.startsWith('__')).slice(0, 30), protoNames: [...new Set(protoNames)],
      rich: document.querySelectorAll('ytd-page-manager > :not([hidden]) ytd-rich-item-renderer').length };
  }), null, 1));
} finally { await ff.close(); }
