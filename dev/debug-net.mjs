// Отладка сети временного профиля: за сколько открываются страницы в активной вкладке.
// node dev/debug-net.mjs [адрес …]
import { launch } from './bidi.mjs';

const urls = process.argv.slice(2).filter(a => !a.startsWith('--'));
const list = urls.length ? urls : ['https://www.google.com/', 'https://www.youtube.com/robots.txt', 'https://www.youtube.com/', 'https://m.youtube.com/'];
const ff = await launch({ headless: !process.argv.includes('--headed') });
try {
  const [{ context }] = await ff.contexts();
  for (const u of list) {
    const t0 = Date.now();
    const r = await Promise.race([ff.nav(context, u, 'interactive').then(() => 'ok', e => 'ошибка: ' + e.message), new Promise(r => setTimeout(() => r('не дождался 25 с'), 25000))]);
    let info = '';
    try { info = JSON.stringify(await ff.run(context, async () => ({ url: location.href, title: document.title }))); } catch (e) { info = e.message; }
    console.log(u, '→', r, Date.now() - t0, 'мс', info);
  }
} finally { await ff.close(); }
