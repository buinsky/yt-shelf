// Отладка: продолжение большого плейлиста в скрытой вкладке — какой элемент внизу и как его вызвать.
import { launch, sleep } from './bidi.mjs';

const URL_ = process.argv[2] || 'https://www.youtube.com/playlist?list=UUpaQvXdtcheFP_hw0K9RSkw';
const ff = await launch({ headless: true });
try {
  const fg = (await ff.contexts())[0].context;
  const bg = await ff.newTab(null, { background: true });
  await ff.activate(fg);
  await ff.nav(bg, URL_);
  await sleep(15000);
  const probe = () => ff.run(bg, async () => {
    const root = document.querySelector('ytd-page-manager > :not([hidden])');
    const lockups = root.querySelectorAll('yt-lockup-view-model');
    const last = lockups[lockups.length - 1];
    const tags = new Set();
    for (const e of root.querySelectorAll('*')) if (/contin|spinner|loader/i.test(e.tagName)) tags.add(e.tagName.toLowerCase());
    // что после последней карточки
    const after = [];
    let e = last;
    for (let i = 0; e && i < 6; i++) { let n = e.nextElementSibling; while (!n && e.parentElement && e.parentElement !== root) { e = e.parentElement; n = e.nextElementSibling; } e = n; if (e) after.push(e.tagName.toLowerCase() + '.' + String(e.className).slice(0, 50)); }
    const browse = root.data;
    const sec = browse?.contents?.twoColumnBrowseResultsRenderer?.tabs?.[0]?.tabRenderer?.content?.sectionListRenderer?.contents;
    const isr = sec?.find(x => x.itemSectionRenderer)?.itemSectionRenderer?.contents;
    const lastItem = isr && isr[isr.length - 1];
    const cont = root.querySelector('ytd-continuation-item-renderer, yt-continuation-item-renderer, [class*="ontinuation"]');
    const names = o => { const out = new Set(); for (let p = o, i = 0; p && p !== Object.prototype && i < 6; p = Object.getPrototypeOf(p), i++) for (const k of Object.getOwnPropertyNames(p)) if (/trigger|contin/i.test(k)) out.add(k); return [...out]; };
    return { lockups: lockups.length, tags: [...tags], after, initialItems: isr?.length, lastItemKeys: lastItem && Object.keys(lastItem), cont: cont && cont.tagName, contMethods: cont && names(cont) };
  });
  console.log(JSON.stringify(await probe(), null, 1));
} finally { await ff.close(); }
