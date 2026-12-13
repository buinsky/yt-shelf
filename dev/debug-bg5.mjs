// Отладка: большой плейлист в фоновой вкладке, открытой расширением (tabs.create active:false).
// Помогает ли tabs.warmup (Firefox рисует фоновую вкладку) подгрузить продолжение yt-continuation-item-view-model?
import { launch, sleep } from './bidi.mjs';

const URL_ = process.argv.slice(2).find(a => !a.startsWith('--')) || 'https://www.youtube.com/playlist?list=UUpaQvXdtcheFP_hw0K9RSkw';
const ff = await launch({ headless: !process.argv.includes('--headed') });
try {
  await ff.install();
  const lib = await ff.openExt('library/library.html');
  const tabId = await ff.run(lib, async url => (await browser.tabs.create({ url, active: false })).id, URL_);
  await sleep(15000);
  let ctx = null;
  for (let i = 0; i < 20 && !ctx; i++) { ctx = (await ff.contexts()).find(c => c.url.includes('/playlist'))?.context; if (!ctx) await sleep(1000); }
  const count = () => ff.run(ctx, async () => ({ vis: document.visibilityState, n: document.querySelectorAll('ytd-page-manager > :not([hidden]) yt-lockup-view-model').length,
    cont: !!document.querySelector('ytd-page-manager > :not([hidden]) yt-continuation-item-view-model') }));
  if (!ctx) { console.log('нет вкладки плейлиста:', JSON.stringify((await ff.contexts()).map(c => c.url)), JSON.stringify(await ff.run(lib, async () => (await browser.tabs.query({})).map(t => [t.id, t.url, t.status, t.discarded])))); process.exit(1); }
  console.log('старт:', JSON.stringify(await count()));
  for (let i = 0; i < 10; i++) {
    const w = process.argv.includes('--nowarm') ? 'нет' : await ff.run(lib, async id => { try { await browser.tabs.warmup(id); return 'ok'; } catch (e) { return String(e); } }, tabId);
    await ff.run(ctx, async () => { document.querySelector('ytd-page-manager > :not([hidden]) yt-continuation-item-view-model')?.scrollIntoView(); window.scrollTo(0, document.documentElement.scrollHeight); return true; });
    await sleep(1500);
    console.log('warmup', w, JSON.stringify(await count()));
  }
} finally { await ff.close(); }
