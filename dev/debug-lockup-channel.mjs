// Отладка: где у карточки плейлиста (lockupViewModel) имя канала — в данных и в разметке.
import { launch, sleep } from './bidi.mjs';

const URL_ = process.argv[2] || 'https://www.youtube.com/playlist?list=PLy1fGX_BWzcmmXct2z-H_0Jo3UEK-tq_l';
const ff = await launch({ headless: true });
try {
  const tab = (await ff.contexts())[0].context;
  await ff.nav(tab, URL_);
  await sleep(15000);
  console.log(JSON.stringify(await ff.run(tab, async () => {
    const sec = document.querySelector('ytd-page-manager > :not([hidden]) yt-item-section-renderer');
    const l = sec?.data?.contents?.[0]?.lockupViewModel;
    const md = l?.metadata?.lockupMetadataViewModel;
    const find = (o, re, path = '', out = [], depth = 0) => { if (!o || typeof o !== 'object' || depth > 12) return out; for (const k of Object.keys(o)) { const v = o[k]; const p = path + '.' + k; if (typeof v === 'string' && re.test(v)) out.push(p + ' = ' + v.slice(0, 80)); else find(v, re, p, out, depth + 1); } return out; };
    const av = document.querySelector('ytd-page-manager > :not([hidden]) yt-lockup-view-model [class*="AvatarShape"][aria-label]');
    return { mdKeys: md && Object.keys(md), hits: l ? find(l, /Gryzlov|канал/i).slice(0, 10) : null, domAvatar: av && av.getAttribute('aria-label') };
  }), null, 1));
} finally { await ff.close(); }
