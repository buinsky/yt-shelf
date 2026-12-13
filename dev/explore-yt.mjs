// Разведка живых страниц YouTube в Firefox: где лежат данные (12.12.2026).
import { launch, sleep } from './bidi.mjs';

const ff = await launch({ headless: true });
const out = {};
try {
  const tab = await ff.newTab('https://www.youtube.com/@dgryzlovart/videos');
  await ff.waitFor(tab, () => document.querySelectorAll('ytd-rich-item-renderer').length > 0, { timeout: 30000 });

  out.channel = await ff.run(tab, () => {
    const browse = document.querySelector('ytd-browse[page-subtype="channels"]') || document.querySelector('ytd-browse');
    const d = browse && browse.data;
    const md = d && d.metadata && d.metadata.channelMetadataRenderer;
    const header = document.querySelector('yt-page-header-renderer, ytd-c4-tabbed-header-renderer, #page-header');
    const h1 = document.querySelector('#page-header h1, yt-page-header-renderer h1, yt-dynamic-text-view-model h1');
    const card = document.querySelector('ytd-rich-item-renderer');
    const lvm = card && card.data && card.data.content && card.data.content.lockupViewModel;
    return {
      browseTag: browse && browse.tagName, browseSubtype: browse && browse.getAttribute('page-subtype'),
      hasBrowseData: !!d, browseDataKeys: d ? Object.keys(d).slice(0, 20) : null,
      md: md ? { title: md.title, externalId: md.externalId, vanity: md.vanityChannelUrl } : null,
      headerTag: header && header.tagName, h1: h1 && h1.textContent.trim(),
      cards: document.querySelectorAll('ytd-rich-item-renderer').length,
      cont: !!document.querySelector('ytd-continuation-item-renderer'),
      lvmKeys: lvm ? Object.keys(lvm) : null, contentId: lvm && lvm.contentId,
      canonical: document.querySelector('link[rel=canonical]')?.href,
    };
  });

  // плейлисты канала → первый плейлист
  await ff.nav(tab, 'https://www.youtube.com/@blenderguru/playlists');
  await sleep(4000);
  out.playlistsTab = await ff.run(tab, () => {
    const links = [...document.querySelectorAll('a[href*="list="]')].map(a => a.getAttribute('href')).filter(Boolean);
    return { links: [...new Set(links)].slice(0, 5) };
  });
  const listHref = out.playlistsTab.links.find(h => /list=/.test(h));
  const listId = listHref && /list=([\w-]+)/.exec(listHref)[1];
  if (listId) {
    await ff.nav(tab, 'https://www.youtube.com/playlist?list=' + listId);
    await sleep(4000);
    out.playlist = await ff.run(tab, () => {
      const browse = document.querySelector('ytd-browse[page-subtype="playlist"]') || document.querySelector('ytd-browse');
      const d = browse && browse.data;
      const tags = {};
      for (const el of document.querySelectorAll('ytd-app *')) {
        const n = el.tagName.toLowerCase();
        if (/playlist-video|lockup|rich-item|video-renderer/.test(n)) tags[n] = (tags[n] || 0) + 1;
      }
      const item = document.querySelector('ytd-playlist-video-renderer');
      const pvr = item && item.data;
      const meta = d && d.metadata;
      return {
        listId: new URL(location.href).searchParams.get('list'),
        subtype: browse && browse.getAttribute('page-subtype'),
        tags, metaKeys: meta ? Object.keys(meta) : null,
        plTitle: meta && meta.playlistMetadataRenderer && meta.playlistMetadataRenderer.title,
        headerKeys: d && d.header ? Object.keys(d.header) : null,
        pvrKeys: pvr ? Object.keys(pvr) : null,
        pvr: pvr ? { videoId: pvr.videoId, title: pvr.title && (pvr.title.runs ? pvr.title.runs[0].text : pvr.title.simpleText), length: pvr.lengthText && pvr.lengthText.simpleText, lengthSeconds: pvr.lengthSeconds, info: pvr.videoInfo && pvr.videoInfo.runs && pvr.videoInfo.runs.map(r => r.text).join(''), byline: pvr.shortBylineText && pvr.shortBylineText.runs && pvr.shortBylineText.runs[0].text, overlays: pvr.thumbnailOverlays && pvr.thumbnailOverlays.map(o => Object.keys(o)[0]) } : null,
        cont: !!document.querySelector('ytd-continuation-item-renderer'),
        count: document.querySelectorAll('ytd-playlist-video-renderer').length,
      };
    });
  }

  // страница видео (без запуска: автозапуск выключен в профиле)
  await ff.nav(tab, 'https://www.youtube.com/watch?v=NNw_J46tojA');
  await sleep(5000);
  out.watch = await ff.run(tab, () => {
    const flexy = document.querySelector('ytd-watch-flexy');
    const h1 = document.querySelector('ytd-watch-metadata h1');
    const ch = document.querySelector('ytd-watch-metadata ytd-channel-name a, ytd-video-owner-renderer ytd-channel-name a');
    const v = document.querySelector('video');
    const side = {};
    for (const el of document.querySelectorAll('#secondary *')) { const n = el.tagName.toLowerCase(); if (/lockup|compact|rich-item/.test(n)) side[n] = (side[n] || 0) + 1; }
    const lockup = document.querySelector('#secondary yt-lockup-view-model');
    const lockupParent = lockup && lockup.parentElement;
    const host = lockup && lockup.closest('ytd-item-section-renderer > #contents > *');
    return {
      videoId: flexy && flexy.getAttribute('video-id'), title: h1 && h1.textContent.trim(),
      channel: ch && ch.textContent.trim(), channelHref: ch && ch.getAttribute('href'),
      paused: v && v.paused, currentTime: v && v.currentTime, duration: v && v.duration,
      side, lockupParent: lockupParent && lockupParent.tagName, host: host && host.tagName,
      lockupHasData: !!(lockup && lockup.data), lockupDataKeys: lockup && lockup.data ? Object.keys(lockup.data).slice(0, 10) : null,
      hostHasData: !!(host && host.data), hostDataKeys: host && host.data ? Object.keys(host.data).slice(0, 10) : null,
      playerTitle: (() => { try { const p = document.querySelector('#movie_player'); const vd = p && p.getVideoData && p.getVideoData(); return vd && { id: vd.video_id, title: vd.title, author: vd.author }; } catch (e) { return String(e); } })(),
    };
  });

  // переход внутри YouTube: со страницы видео на канал щелчком по ссылке
  await ff.run(tab, () => { const a = document.querySelector('ytd-watch-metadata ytd-channel-name a, ytd-video-owner-renderer a'); a && a.click(); return !!a; });
  await sleep(5000);
  out.spa = await ff.run(tab, () => {
    const browse = document.querySelector('ytd-browse[page-subtype="channels"]');
    const md = browse && browse.data && browse.data.metadata && browse.data.metadata.channelMetadataRenderer;
    const init = window.ytInitialData && window.ytInitialData.metadata && window.ytInitialData.metadata.channelMetadataRenderer;
    return { url: location.href, browseMd: md ? { title: md.title, id: md.externalId } : null, initialMd: init ? { title: init.title } : null, canonical: document.querySelector('link[rel=canonical]')?.href };
  });
  out.errors = ff.errors().slice(0, 5);
} catch (e) {
  out.fail = String(e.stack || e);
} finally {
  await ff.close();
}
console.log(JSON.stringify(out, null, 2));
