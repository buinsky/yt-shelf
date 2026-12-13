// Отладка: плейлист в фоновой вкладке — что за страница открылась и отвечает ли content script.
// node dev/debug-playlist-tab.mjs [адрес] [--headed]
import { launch, sleep } from './bidi.mjs';

const URL_ = process.argv.slice(2).find(a => !a.startsWith('--')) || 'https://www.youtube.com/playlist?list=PLjEaoINr3zgGUwGwXlj9kBe7TrVWNjkyv';
const ff = await launch({ headless: !process.argv.includes('--headed') });
try {
  await ff.install();
  const lib = await ff.openExt('library/library.html');
  const tabId = await ff.run(lib, async url => (await browser.tabs.create({ url, active: false })).id, URL_);
  for (let i = 0; i < 25; i++) {
    await sleep(3000);
    const r = await ff.run(lib, async id => {
      const t = await browser.tabs.get(id);
      let ans;
      try { ans = await browser.tabs.sendMessage(id, { type: 'whatPage' }); } catch (e) { ans = 'ошибка: ' + e.message; }
      return { url: t.url, status: t.status, title: t.title, ans: JSON.stringify(ans).slice(0, 200) };
    }, tabId);
    console.log(i, JSON.stringify(r));
  }
  const ctx = (await ff.contexts()).find(c => /youtube|google/.test(c.url))?.context;
  if (ctx) console.log('страница:', JSON.stringify(await ff.run(ctx, async () => ({
    url: location.href, title: document.title, text: document.body.innerText.replace(/\s+/g, ' ').slice(0, 400),
    lockups: document.querySelectorAll('yt-lockup-view-model').length, vids: document.querySelectorAll('ytd-playlist-video-renderer').length,
  }))));
  console.log('ошибки:', JSON.stringify(ff.errors().slice(0, 10)));
} finally { await ff.close(); }
