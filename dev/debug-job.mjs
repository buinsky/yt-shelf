// Отладка: задача загрузки (как из окна кнопки) и что в это время во вкладке YouTube.
// node dev/debug-job.mjs [адрес] [--headed]
import { launch, sleep } from './bidi.mjs';

const URL_ = process.argv.slice(2).find(a => !a.startsWith('--')) || 'https://www.youtube.com/playlist?list=PLjEaoINr3zgGUwGwXlj9kBe7TrVWNjkyv';
const ff = await launch({ headless: !process.argv.includes('--headed') });
const t0 = Date.now();
const log = (...a) => console.log(String(Math.round((Date.now() - t0) / 1000)).padStart(4) + 'с', ...a);
try {
  await ff.install();
  const lib = await ff.openExt('library/library.html');
  await ff.run(lib, async u => { await browser.runtime.sendMessage({ type: 'add', items: [YTS.links.classify(u)], tags: [] }); return true; }, URL_);
  for (let i = 0; i < (+process.env.YTS_STEPS || 60); i++) {
    await sleep(4000);
    const q = await ff.run(lib, async () => {
      const q = (await browser.storage.session.get('queue')).queue;
      const tabs = await browser.tabs.query({ url: '*://www.youtube.com/*' });
      const bg = (await browser.runtime.getContexts({ contextTypes: ['BACKGROUND'] })).length;
      return { bg, jobs: q && q.jobs.map(j => `${j.state}:${j.found || 0}:${j.tabId}${j.error ? ':' + j.error : ''}`), fin: q && q.finishedAt, tabs: tabs.map(t => `${t.id}:${t.status}:${t.url.replace('https://www.youtube.com', '')}`) };
    });
    const ctx = (await ff.contexts()).find(c => c.url.includes('youtube.com'))?.context;
    let page = null;
    if (ctx) try {
      page = await ff.run(ctx, async () => ({ ready: document.readyState, vis: document.visibilityState,
        lockups: document.querySelectorAll('ytd-page-manager > :not([hidden]) yt-lockup-view-model').length,
        sec: !!document.querySelector('yt-item-section-renderer, ytd-item-section-renderer'), body: !!document.body }));
    } catch (e) { page = e.message.slice(0, 120); }
    log(JSON.stringify(q), JSON.stringify(page));
    if (q.fin) break;
  }
} finally { await ff.close(); }
