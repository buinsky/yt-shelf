// Отладка: страница YouTube в фоновой (скрытой) вкладке — что отрисовано, есть ли данные, как вызвать продолжение.
// node dev/debug-bg.mjs [url]
import { launch, sleep } from './bidi.mjs';

const URL_ = process.argv[2] || 'https://www.youtube.com/playlist?list=PLjEaoINr3zgGUwGwXlj9kBe7TrVWNjkyv';
const ff = await launch({ headless: true });
try {
  const fg = (await ff.contexts())[0].context;
  const bg = await ff.newTab(null, { background: true });
  await ff.activate(fg);
  await ff.nav(bg, URL_);
  const probe = () => ff.run(bg, async () => {
    const root = document.querySelector('ytd-page-manager > :not([hidden])');
    const sec = [...document.querySelectorAll('ytd-item-section-renderer')];
    const cont = document.querySelector('ytd-continuation-item-renderer');
    const proto = cont ? Object.getOwnPropertyNames(Object.getPrototypeOf(cont)).filter(k => /visib|trigger|contin|show|load|fire/i.test(k)) : null;
    const idt = window.ytInitialData;
    const plc = idt?.contents?.twoColumnBrowseResultsRenderer?.tabs?.find(t => t.tabRenderer?.selected)?.tabRenderer?.content;
    return {
      vis: document.visibilityState, url: location.href, root: root && root.tagName + '[' + (root.getAttribute('page-subtype') || '') + ']',
      lockups: document.querySelectorAll('yt-lockup-view-model').length, rich: document.querySelectorAll('ytd-rich-item-renderer').length,
      pvr: document.querySelectorAll('ytd-playlist-video-renderer').length,
      sections: sec.map(s => ({ data: s.data?.contents?.length ?? null, items: s.items_?.length ?? null, shown: s.shownItems?.length ?? null })),
      cont: !!cont, contData: cont && Object.keys(cont.data || {}), proto,
      initial: plc && JSON.stringify(plc).length,
    };
  });
  for (let i = 0; i < 3; i++) { await sleep(4000); console.log(JSON.stringify(await probe())); }
  // прокрутка в скрытой вкладке
  await ff.run(bg, async () => { window.scrollTo(0, document.documentElement.scrollHeight); document.querySelector('ytd-continuation-item-renderer')?.scrollIntoView(); return true; });
  await sleep(5000);
  console.log('после прокрутки:', JSON.stringify(await probe()));
  // вкладку на передний план
  await ff.activate(bg);
  await sleep(5000);
  console.log('активная:', JSON.stringify(await probe()));
  await ff.run(bg, async () => { window.scrollTo(0, document.documentElement.scrollHeight); return true; });
  await sleep(5000);
  console.log('активная, прокрутка:', JSON.stringify(await probe()));
} finally { await ff.close(); }
