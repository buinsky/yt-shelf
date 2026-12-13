// Отладка: код src/shared (util, links, yt-extract) прямо в странице YouTube (без Xray) — что он находит.
// node dev/debug-extract.mjs [url]
import { launch, sleep, SRC } from './bidi.mjs';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const URL_ = process.argv[2] || 'https://www.youtube.com/playlist?list=PLjEaoINr3zgGUwGwXlj9kBe7TrVWNjkyv';
const ff = await launch({ headless: true });
try {
  const fg = (await ff.contexts())[0].context;
  const tab = process.argv.includes('--bg') ? await ff.newTab(null, { background: true }) : fg;
  await ff.activate(fg);
  await ff.nav(tab, URL_);
  await sleep(15000);
  for (const f of ['shared/util.js', 'shared/links.js', 'shared/yt-extract.js']) {
    const r = await ff.send('script.evaluate', { target: { context: tab, sandbox: 'xray' }, awaitPromise: false, expression: readFileSync(join(SRC, f), 'utf8') });
    if (r.type === 'exception') console.log(f, JSON.stringify(r.exceptionDetails).slice(0, 300));
  }
  const r = await ff.send('script.evaluate', { target: { context: tab, sandbox: 'xray' }, awaitPromise: true, resultOwnership: 'none', expression: '(' + (async () => {
    const W = o => (o && o.wrappedJSObject) || o;
    const s = document.querySelector('yt-item-section-renderer');
    const w = s && W(s);
    let d1, d2, d3, err = null;
    try { d1 = typeof w.data; d2 = w.data && w.data.contents && w.data.contents.length; d3 = Object.keys(w).filter(k => !k.startsWith('_')).slice(0, 12); } catch (e) { err = String(e); }
    const X = YTS.extract;
    const l = document.querySelector('ytd-page-manager > :not([hidden]) yt-lockup-view-model'); const lw = l && W(l); const rp = lw && lw.rawProps; let rpInfo = null; try { rpInfo = rp && { type: typeof rp, keys: Object.keys(rp).slice(0, 10), dataKeys: rp.data && Object.keys(typeof rp.data === 'function' ? rp.data() : rp.data).slice(0, 10), dataType: typeof rp.data, cid: (typeof rp.data === 'function' ? rp.data() : rp.data)?.contentId }; } catch (e) { rpInfo = 'ошибка ' + e; } const sig = lw && lw._signalValues; let sigInfo = null; try { sigInfo = sig && Object.keys(sig).slice(0, 10); } catch (e) { sigInfo = 'ошибка ' + e; } const html = l ? l.outerHTML.replace(/<svg[\s\S]*?<\/svg>/g, '<svg/>').replace(/ style="[^"]*"/g, (m) => m.length > 80 ? ' style="…"' : m) : ''; return JSON.stringify({ html: html.slice(0, 6000), rpInfo, sigInfo, vis: document.visibilityState, url: location.href, lockups: document.querySelectorAll('yt-lockup-view-model').length, hasWrapped: !!s?.wrappedJSObject, d1, d2, d3, err, count: X.countVideos() });
  }).toString() + ')()' });
  console.log('песочница:', r.result?.value || JSON.stringify(r).slice(0, 500));
  if (0) console.log(JSON.stringify(await ff.run(tab, async () => {
    const X = YTS.extract;
    const secs = [...document.querySelectorAll('ytd-item-section-renderer, yt-item-section-renderer')].map(s => ({ tag: s.tagName, hidden: !!s.closest('[hidden]'), n: s.data?.contents?.length,
      first: s.data?.contents?.[0] && Object.keys(s.data.contents[0]), ct: s.data?.contents?.[0]?.lockupViewModel?.contentType }));
    return { url: location.href, root: document.querySelector('ytd-page-manager > :not([hidden])')?.tagName, secs, count: X.countVideos(), cont: X.hasContinuation(),
      first: X.collectVideos().slice(0, 2), info: X.pageInfo() };
  }), null, 1));
} finally { await ff.close(); }
