// Отладка: страница видео внутри плейлиста (watch?v=…&list=…) — где название и id плейлиста, сколько в нём видео.
import { launch, sleep } from './bidi.mjs';

const URL_ = process.argv[2] || 'https://www.youtube.com/watch?v=uQfPqud95mo&list=PLy1fGX_BWzcmmXct2z-H_0Jo3UEK-tq_l';
const ff = await launch({ headless: true });
try {
  const tab = (await ff.contexts())[0].context;
  await ff.nav(tab, URL_);
  await sleep(16000);
  console.log(JSON.stringify(await ff.run(tab, async () => {
    const pick = p => p && { keys: Object.keys(p).slice(0, 20), title: p.title, playlistId: p.playlistId, total: p.totalVideos, totalText: p.totalVideosText && JSON.stringify(p.totalVideosText).slice(0, 120),
      owner: p.ownerName && JSON.stringify(p.ownerName).slice(0, 120), n: p.contents && p.contents.length, isInfinite: p.isInfinite, url: p.playlistShareUrl };
    const idt = window.ytInitialData?.contents?.twoColumnWatchNextResults?.playlist?.playlist;
    const panels = [...document.querySelectorAll('ytd-playlist-panel-renderer')].map(el => ({ id: el.id, hidden: !!el.closest('[hidden]') || el.hidden, data: pick(el.data) }));
    const fl = document.querySelector('ytd-watch-flexy'); const fd = fl && fl.data && fl.data.contents && fl.data.contents.twoColumnWatchNextResults && fl.data.contents.twoColumnWatchNextResults.playlist && fl.data.contents.twoColumnWatchNextResults.playlist.playlist; return { url: location.href, idt: pick(idt), flexy: pick(fd), flexyCur: fl && fl.data && fl.data.currentVideoEndpoint && fl.data.currentVideoEndpoint.watchEndpoint, panels };
  }), null, 1));
} finally { await ff.close(); }
