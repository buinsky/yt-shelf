/* Разбор ссылок YouTube: канал / плейлист / видео / Shorts. Общий для popup, окна полки и background. */
(function (g) {
  'use strict';
  const YTS = g.YTS = g.YTS || {};

  const RE_YT = /(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtube\.com|youtu\.be)\/[^\s<>"'()[\]]+/gi;
  const VID = /^[\w-]{11}$/;
  const BASE = 'https://www.youtube.com';
  const NOT_CHANNEL = /^\/(watch|playlist|feed|results|shorts|live|embed|gaming|premium|account|t|about|music|kids|redirect|signin|logout|hashtag|channel_switcher|upload|studio)(\/|$)/i;

  const video = id => ({ kind: 'video', id, key: 'v:' + id, url: `${BASE}/watch?v=${id}` });
  const playlist = id => ({ kind: 'playlist', id, playlistId: id, key: 'p:' + id, url: `${BASE}/playlist?list=${id}` });
  function channel({ handle = null, channelId = null, legacy = null }) {
    const id = handle || channelId || legacy;
    const path = handle ? '/' + handle : channelId ? '/channel/' + channelId : '/' + legacy;
    return { kind: 'channel', id, handle, channelId, key: 'c:' + id.toLowerCase(), url: BASE + encodeURI(path) + '/videos' };
  }

  // одна ссылка → описание или null; путь страницы канала (вкладка) — в .tab
  function classify(raw) {
    let u;
    try { u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); } catch { return null; }
    const host = u.hostname.toLowerCase().replace(/^(www|m|music)\./, '');
    let path;
    try { path = decodeURIComponent(u.pathname); } catch { path = u.pathname; }
    if (host === 'youtu.be') { const id = path.slice(1, 12); return VID.test(id) ? video(id) : null; }
    if (host !== 'youtube.com') return null;
    let m;
    const v = u.searchParams.get('v');
    if (path === '/watch' && v && VID.test(v)) return video(v);
    // Shorts — то же видео (ключ тот же, что у watch?v=), с отметкой type и своей ссылкой (13.12.2026)
    if ((m = /^\/shorts\/([\w-]{11})/.exec(path))) return { ...video(m[1]), type: 'short', url: `${BASE}/shorts/${m[1]}` };
    if ((m = /^\/(?:live|embed)\/([\w-]{11})/.exec(path))) return video(m[1]);
    const list = u.searchParams.get('list');
    if (path === '/playlist' && list) return playlist(list);
    let c = null;
    if ((m = /^\/(@[^/]+)(\/.*)?$/.exec(path))) c = channel({ handle: m[1] });
    else if ((m = /^\/channel\/(UC[\w-]{22})(\/.*)?$/.exec(path))) c = channel({ channelId: m[1] });
    else if ((m = /^\/(c|user)\/([^/]+)(\/.*)?$/.exec(path))) c = channel({ legacy: m[1] + '/' + m[2] });
    else if (!NOT_CHANNEL.test(path) && (m = /^\/([\w.-]{3,})(\/(?:videos|featured|streams|playlists|shorts|community|about))?\/?$/.exec(path))) c = channel({ legacy: m[1] });
    if (c) { c.tab = (m[m.length - 1] || '').replace(/^\//, ''); return c; }
    return null;
  }

  // вкладки канала, с которых можно загружать: «Видео», «Shorts», «Трансляции» (13.12.2026)
  const TABS = ['videos', 'shorts', 'streams'];
  const tabUrl = (url, tab) => String(url || '').replace(/\/(videos|shorts|streams)\/?$/, '') + '/' + (TABS.includes(tab) ? tab : 'videos');
  // ссылка на видео: Shorts открывается в своём плеере
  const videoUrl = (id, type) => (type === 'short' ? `${BASE}/shorts/${id}` : `${BASE}/watch?v=${id}`);

  // «Плейлисты» в библиотеке YouTube — свои и сохранённые плейлисты аккаунта (14.12.2026). В список ссылок не входит:
  // это не источник, а страница, с которой плейлисты выбирают в окне кнопки
  const PLAYLISTS_FEED = `${BASE}/feed/playlists`;
  function isPlaylistsFeed(raw) {
    try {
      const u = new URL(raw);
      return /^(www\.|m\.)?youtube\.com$/i.test(u.hostname) && /^\/feed\/playlists\/?$/.test(u.pathname);
    } catch { return false; }
  }
  const isYouTube = raw => { try { return /^(www\.|m\.)?youtube\.com$/i.test(new URL(raw).hostname); } catch { return false; } };

  // текст со ссылками → {items: [...без повторов], bad: строк без ссылок YouTube}
  function parse(text) {
    const items = [], seen = new Set();
    let bad = 0;
    for (const line of String(text || '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      let ok = false;
      for (const raw of line.match(RE_YT) || []) {
        const it = classify(raw);
        if (!it) continue;
        ok = true;
        if (seen.has(it.key)) continue;
        seen.add(it.key);
        items.push(it);
      }
      if (!ok) bad++;
    }
    return { items, bad };
  }

  YTS.links = { classify, parse, video, playlist, channel, TABS, tabUrl, videoUrl, PLAYLISTS_FEED, isPlaylistsFeed, isYouTube };
})(globalThis);
