// Отладка: ответ content script на whatPage (по умолчанию — страница видео).
import { launch, sleep } from './bidi.mjs';

const URL_ = process.argv[2] || 'https://www.youtube.com/watch?v=NNw_J46tojA';
const ff = await launch({ headless: true });
try {
  await ff.install();
  const lib = await ff.openExt('library/library.html');
  await ff.newTab(URL_);
  for (const wait of [3000, 3000]) {
    await sleep(wait);
    const r = await ff.run(lib, async () => {
      const [tab] = await browser.tabs.query({ url: '*://www.youtube.com/*' });
      let info; try { info = await browser.tabs.sendMessage(tab.id, { type: 'whatPage' }); } catch (e) { info = 'ошибка: ' + e.message; }
      return { status: tab.status, classify: YTS.links.classify(tab.url), info };
    });
    console.log('whatPage:', JSON.stringify(r));
  }
  console.log('ошибки:', ff.errors().filter(e => !/downloadable font/.test(e)).join('\n') || 'нет');
} finally { await ff.close(); }
