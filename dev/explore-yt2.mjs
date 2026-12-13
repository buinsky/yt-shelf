// Разведка: данные yt-lockup-view-model и путь к видео плейлиста в данных ytd-browse.
import { launch, sleep } from './bidi.mjs';

const ff = await launch({ headless: true });
const out = {};
const probe = () => {
  const lk = document.querySelector('yt-lockup-view-model');
  if (!lk) return { none: true };
  const d = lk.data;
  const own = Object.getOwnPropertyNames(lk).slice(0, 30);
  let proto = [], p = Object.getPrototypeOf(lk), i = 0;
  while (p && i < 3) { proto.push(Object.getOwnPropertyNames(p).filter(n => /data|props|model|view/i.test(n)).slice(0, 20)); p = Object.getPrototypeOf(p); i++; }
  const dd = d ? { ctor: d.constructor && d.constructor.name, names: Object.getOwnPropertyNames(d).slice(0, 20), json: (() => { try { return JSON.stringify(d).slice(0, 300); } catch (e) { return 'ERR ' + e; } })() } : null;
  // поискать объект с contentId в свойствах элемента и его предков
  const found = [];
  for (let el = lk, depth = 0; el && depth < 4; el = el.parentElement, depth++) {
    for (const k of Object.getOwnPropertyNames(el)) {
      try { const v = el[k]; if (v && typeof v === 'object') { const s = JSON.stringify(v); if (s && s.includes('contentId')) found.push({ depth, tag: el.tagName, key: k, len: s.length, head: s.slice(0, 160) }); } } catch {}
    }
    for (const k of ['data', '__data', 'props', 'model', 'viewModel']) {
      try { const v = el[k]; if (v && typeof v === 'object') { const s = JSON.stringify(v); if (s && s.includes('contentId')) found.push({ depth, tag: el.tagName, key: k, len: s.length, head: s.slice(0, 160) }); } } catch {}
    }
  }
  return { own, proto, dd, found: found.slice(0, 8), parentTags: [lk.parentElement?.tagName, lk.parentElement?.parentElement?.tagName, lk.parentElement?.parentElement?.parentElement?.tagName] };
};
try {
  const tab = await ff.newTab('https://www.youtube.com/playlist?list=PLjEaoINr3zgGUwGwXlj9kBe7TrVWNjkyv');
  await sleep(5000);
  out.playlistLockup = await ff.run(tab, probe);
  out.playlistBrowse = await ff.run(tab, () => {
    const b = document.querySelector('ytd-browse[page-subtype="playlist"]');
    const d = b && b.data;
    // найти в данных массивы с lockupViewModel / playlistVideoRenderer
    const hits = [];
    const walk = (o, path, depth) => {
      if (!o || typeof o !== 'object' || depth > 14 || hits.length > 10) return;
      if (Array.isArray(o)) {
        const first = o[0];
        if (first && typeof first === 'object') {
          const k = Object.keys(first)[0];
          if (/lockupViewModel|playlistVideoRenderer|continuationItemRenderer/.test(k)) hits.push({ path, len: o.length, firstKey: k, lastKey: Object.keys(o[o.length - 1])[0] });
        }
        o.slice(0, 3).forEach((x, i) => walk(x, path + '[' + i + ']', depth + 1));
        return;
      }
      for (const k of Object.keys(o)) walk(o[k], path + '.' + k, depth + 1);
    };
    walk(d, 'data', 0);
    const plm = d && d.metadata && d.metadata.playlistMetadataRenderer;
    const hdr = d && d.header && d.header.pageHeaderRenderer;
    return { hits, title: plm && plm.title, headerTitle: hdr && hdr.pageTitle, domLockups: document.querySelectorAll('yt-lockup-view-model').length,
      listRenderers: [...new Set([...document.querySelectorAll('ytd-app *')].map(e => e.tagName.toLowerCase()).filter(n => /playlist/.test(n)))] };
  });
  // первый элемент найденного массива — подробно
  out.playlistItem = await ff.run(tab, () => {
    const b = document.querySelector('ytd-browse[page-subtype="playlist"]');
    const d = b && b.data;
    let arr = null;
    const walk = (o, depth) => {
      if (arr || !o || typeof o !== 'object' || depth > 14) return;
      if (Array.isArray(o)) { const k = o[0] && typeof o[0] === 'object' && Object.keys(o[0])[0]; if (/lockupViewModel|playlistVideoRenderer/.test(k || '')) { arr = o; return; } o.slice(0, 3).forEach(x => walk(x, depth + 1)); return; }
      for (const k of Object.keys(o)) walk(o[k], depth + 1);
    };
    walk(d, 0);
    if (!arr) return null;
    return JSON.stringify(arr[0]).slice(0, 4000);
  });
  await ff.nav(tab, 'https://www.youtube.com/watch?v=NNw_J46tojA');
  await sleep(5000);
  out.watchLockup = await ff.run(tab, probe);
} catch (e) {
  out.fail = String(e.stack || e);
} finally {
  await ff.close();
}
console.log(JSON.stringify(out, null, 2));
