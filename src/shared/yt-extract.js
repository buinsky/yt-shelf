/* Разбор страниц YouTube → объекты видео. Работает в content script.
   ВСЕ селекторы и пути к данным YouTube — только здесь. Описание и даты проверки — docs/youtube-данные.md.
   Данные карточек берутся из JS-данных элементов (Polymer data), а не из разметки:
   в Firefox content script видит их только через wrappedJSObject (Xray). */
(function (g) {
  'use strict';
  const YTS = g.YTS = g.YTS || {};
  const W = o => (o && o.wrappedJSObject) || o;
  const VID = /^[\w-]{11}$/;

  const get = (o, ...path) => { let c = o; for (const k of path) { if (c == null) return undefined; c = c[k]; } return c; };
  const text = v => {
    if (v == null) return '';
    if (typeof v === 'string') return v;
    if (typeof v.content === 'string') return v.content;
    if (typeof v.simpleText === 'string') return v.simpleText;
    const runs = v.runs;
    if (runs && runs.length) { let s = ''; for (let i = 0; i < runs.length; i++) s += runs[i].text || ''; return s; }
    return '';
  };
  const arr = a => { const out = []; if (!a) return out; const n = a.length || 0; for (let i = 0; i < n; i++) out.push(a[i]); return out; };
  // текст в кавычках: «Перейти на канал "Имя"» → Имя
  const quoted = s => { const m = /["«“]([^"»”]+)["»”]/.exec(s || ''); return m ? m[1].trim() : ''; };
  const pathHandle = s => { const m = /\/(@[^/?#]+)/.exec(s || ''); if (!m) return null; try { return decodeURIComponent(m[1]); } catch { return m[1]; } };
  // «3 нед. назад», «Трансляция закончилась 2 days ago» — относительная дата (на языках, которые понимает util.relToDays)
  const isRel = s => !!s && YTS.util.relToDays(s) != null;
  // «1,1 тыс. просмотров» → «1,1 тыс.»: слово «просмотров» на любом языке полка допишет сама (util.viewsLabel)
  const viewsOnly = s => String(s || '').replace(/\s+[^\d\s.,]{3,}$/u, '').trim();

  /* ---------- одна карточка ---------- */
  // новый формат: lockupViewModel (сетка канала, плейлист, колонка рядом с плеером, главная)
  function fromLockup(l) {
    if (!l) return null;
    const type = l.contentType;
    if (type && type !== 'LOCKUP_CONTENT_TYPE_VIDEO') return null;
    const id = l.contentId;
    if (!VID.test(id || '')) return null;
    const md = get(l, 'metadata', 'lockupMetadataViewModel');
    const v = { id, title: text(get(md, 'title')) };
    // строки метаданных: [канал] / [канал, «и …», просмотры, дата] / [просмотры, дата]
    const parts = [];
    for (const row of arr(get(md, 'metadata', 'contentMetadataViewModel', 'metadataRows'))) for (const p of arr(row && row.metadataParts)) parts.push(p);
    // дата: англоязычный YouTube пишет коротко («1mo ago»), полностью — в подписи для экранного диктора («1 month ago», 13.12.2026)
    const when = p => get(p, 'accessibilityLabel') || text(p.text);
    let vi = parts.findIndex(p => /PLAY_ARROW/.test(get(p, 'leadingIcon', 'name') || '') || /просмотр|view/i.test(get(p, 'accessibilityLabel') || ''));
    if (vi < 0 && parts.length >= 2 && isRel(when(parts[parts.length - 1]))) vi = parts.length - 2;
    if (vi >= 0) {
      v.viewsText = text(parts[vi].text);
      if (parts[vi + 1]) v.publishedText = when(parts[vi + 1]);
      if (vi > 0) v.channelName = text(parts[0].text);
    } else {
      // вкладка «Трансляции» (13.12.2026): часто одна строка — «Трансляция закончилась 3 нед. назад», без просмотров
      const di = parts.findIndex(p => isRel(when(p)));
      if (di >= 0) v.publishedText = when(parts[di]);
    }
    // в строках плейлиста канала нет — он в подписи аватара: «Перейти на канал "Danil Gryzlov"», @handle — в его команде
    const av = get(md, 'image', 'decoratedAvatarViewModel');
    if (av) {
      if (!v.channelName) { const n = quoted(av.a11yLabel); if (n) v.channelName = n; }
      const h = pathHandle(get(av, 'rendererContext', 'commandContext', 'onTap', 'innertubeCommand', 'browseEndpoint', 'canonicalBaseUrl'));
      if (h) v.channelHandle = h;
    }
    for (const o of arr(get(l, 'contentImage', 'thumbnailViewModel', 'overlays'))) {
      const b = o && o.thumbnailBottomOverlayViewModel;
      if (!b) continue;
      for (const badge of arr(b.badges)) { const t = get(badge, 'thumbnailBadgeViewModel', 'text'); if (t && /^\d+(:\d+)+$/.test(t)) v.durationText = t; }
      const p = get(b, 'progressBar', 'thumbnailOverlayProgressBarViewModel', 'startPercent');
      if (p != null) v.progress = Math.max(0, Math.min(100, Math.round(+p)));
    }
    return v;
  }
  // Shorts: shortsLockupViewModel (вкладка «Shorts» канала, проверено 13.12.2026) — id, название и просмотры;
  // даты, длительности и полоски у карточки нет
  function fromShorts(s) {
    if (!s) return null;
    let id = get(s, 'onTap', 'innertubeCommand', 'reelWatchEndpoint', 'videoId');
    if (!VID.test(id || '')) { const m = /([\w-]{11})$/.exec(s.entityId || ''); id = m && m[1]; }
    if (!VID.test(id || '')) return null;
    const v = { id, title: text(get(s, 'overlayMetadata', 'primaryText')), type: 'short' };
    const views = text(get(arr(get(s, 'overlayMetadata', 'secondRow', 'metadataParts'))[0], 'text'));
    if (views) v.viewsText = viewsOnly(views);
    return v;
  }
  // Запасной разбор по разметке yt-lockup-view-model. В фоновой (скрытой) вкладке YouTube рисует карточки плейлиста,
  // но не прикрепляет данные к yt-item-section-renderer (проверено 12.12.2026). Классы — ytCamelCase: ищем по подстроке.
  function fromLockupDom(el) {
    const a = el.querySelector('a[href*="/watch?v="]');
    let id = null;
    try { id = a && new URL(a.getAttribute('href'), location.origin).searchParams.get('v'); } catch { id = null; }
    if (!VID.test(id || '')) { const m = /content-id-([\w-]{11})(?:\s|$)/.exec(el.innerHTML.slice(0, 600)); id = m && m[1]; }
    if (!VID.test(id || '')) return null;
    const h = el.querySelector('h3[title], [class*="MetadataViewModelTitle"], [class*="metadata-view-model__title"]');
    const v = { id, title: ((h && (h.getAttribute('title') || h.textContent)) || '').trim() };
    for (const b of el.querySelectorAll('badge-shape, [class*="BadgeShapeText"], [class*="badge-shape__text"]')) {
      const s = (b.textContent || '').trim();
      if (/^\d+(:\d+)+$/.test(s)) { v.durationText = s; break; }
    }
    const parts = [...el.querySelectorAll('[class*="MetadataText"], [class*="metadata-text"]')].filter(p => !p.closest('h3')).map(p => ({ text: (p.textContent || '').replace(/ /g, ' ').trim(), label: p.getAttribute('aria-label') || '' })).filter(p => p.text);
    let vi = parts.findIndex(p => /просмотр|view/i.test(p.label + ' ' + p.text));
    if (vi < 0 && parts.length >= 2 && isRel(parts[parts.length - 1].text)) vi = parts.length - 2;
    if (vi >= 0) {
      v.viewsText = parts[vi].text;
      if (parts[vi + 1]) v.publishedText = parts[vi + 1].text;
      if (vi > 0) v.channelName = parts[0].text;
    } else {
      const di = parts.findIndex(p => isRel(p.text));
      if (di >= 0) v.publishedText = parts[di].text;
    }
    if (!v.channelName) { const avl = el.querySelector('[class*="AvatarShape"][aria-label], [class*="avatar-shape"][aria-label]'); const n = avl && quoted(avl.getAttribute('aria-label')); if (n) v.channelName = n; }
    const seg = el.querySelector('[class*="ProgressBar"][class*="Segment"][style*="width"], [class*="progress-bar"][class*="segment"][style*="width"]');
    const pw = seg && /width:\s*([\d.]+)%/.exec(seg.getAttribute('style') || '');
    if (pw) v.progress = Math.max(0, Math.min(100, Math.round(+pw[1])));
    return v;
  }
  // старые форматы: playlistVideoRenderer, videoRenderer, compactVideoRenderer, gridVideoRenderer
  function fromRenderer(r) {
    if (!r || !VID.test(r.videoId || '')) return null;
    const v = { id: r.videoId, title: text(r.title) || text(r.headline) };
    const len = text(r.lengthText) || (r.lengthSeconds ? YTS.util.durationText(+r.lengthSeconds) : '');
    if (len) v.durationText = len;
    const ch = text(r.shortBylineText) || text(r.ownerText) || text(r.longBylineText);
    if (ch) v.channelName = ch;
    const vc = text(r.shortViewCountText) || text(r.viewCountText);
    if (vc) v.viewsText = viewsOnly(vc);
    const pt = text(r.publishedTimeText);
    if (pt) v.publishedText = pt;
    else { const info = arr(get(r, 'videoInfo', 'runs')).map(x => x.text).filter(x => /\S/.test(x) && x.trim() !== '•'); if (info.length >= 2) { v.viewsText = v.viewsText || viewsOnly(info[0]); v.publishedText = info[info.length - 1]; } }
    for (const o of arr(r.thumbnailOverlays)) {
      const p = get(o, 'thumbnailOverlayResumePlaybackRenderer', 'percentDurationWatched');
      if (p != null) v.progress = Math.round(+p);
    }
    return v;
  }

  /* ---------- все карточки страницы ---------- */
  // YouTube не удаляет прошлые страницы при переходах, а скрывает (hidden): искать только в видимой
  function activeRoot() {
    return document.querySelector('ytd-page-manager > :not([hidden])') || document;
  }
  function* cardsOnPage() {
    const root = activeRoot();
    // сетка канала, главная: ytd-rich-item-renderer.data.content.lockupViewModel (или старый videoRenderer)
    for (const el of root.querySelectorAll('ytd-rich-item-renderer')) {
      const c = get(W(el), 'data', 'content');
      if (!c) continue;
      if (c.lockupViewModel) yield { lockup: c.lockupViewModel, el };
      else if (c.shortsLockupViewModel) yield { shorts: c.shortsLockupViewModel, el };
      else if (c.videoRenderer) yield { old: c.videoRenderer, el };
    }
    // плейлист, колонка рядом с плеером, поиск: у yt-lockup-view-model своих данных нет — они у секции-родителя
    for (const el of root.querySelectorAll('ytd-item-section-renderer, yt-item-section-renderer')) {
      const w = W(el);
      const lists = [get(w, 'data', 'contents'), w.items_, w.shownItems].filter(Boolean);
      let best = null;
      for (const l of lists) if (!best || (l.length || 0) > (best.length || 0)) best = l;
      for (const it of arr(best)) {
        if (!it) continue;
        if (it.lockupViewModel) yield { lockup: it.lockupViewModel, el };
        else for (const k of ['playlistVideoRenderer', 'videoRenderer', 'compactVideoRenderer']) if (it[k]) yield { old: it[k], el };
      }
      // данных у секции нет (фоновая вкладка) — карточки по разметке
      const domCards = el.querySelectorAll('yt-lockup-view-model');
      if (domCards.length > arr(best).length) for (const c of domCards) yield { dom: c, el };
    }
    // старые элементы, если YouTube отдаст их
    for (const el of root.querySelectorAll('ytd-playlist-video-renderer, ytd-video-renderer, ytd-compact-video-renderer, ytd-grid-video-renderer')) {
      const d = get(W(el), 'data');
      if (d && d.videoId) yield { old: d, el };
    }
  }

  const parseCard = c => (c.lockup ? fromLockup(c.lockup) : c.shorts ? fromShorts(c.shorts) : c.dom ? fromLockupDom(c.dom) : fromRenderer(c.old));
  // все видео на странице без повторов, по порядку; main — только основное содержимое (не колонка справа)
  function collectVideos({ main = true } = {}) {
    const out = [], seen = new Set();
    for (const c of cardsOnPage()) {
      if (main && c.el.closest && c.el.closest('#secondary, ytd-watch-next-secondary-results-renderer')) continue;
      let v = null;
      try { v = parseCard(c); } catch { v = null; }
      if (!v || seen.has(v.id)) continue;
      seen.add(v.id);
      v.order = out.length;
      out.push(v);
    }
    return out;
  }

  // полоски, просмотры и длительность всех карточек на любой странице — для обновления полки
  function progressItems() {
    const out = [], seen = new Set();
    for (const c of cardsOnPage()) {
      let v = null;
      try { v = parseCard(c); } catch { v = null; }
      if (!v || seen.has(v.id)) continue;
      seen.add(v.id);
      if (v.progress != null || v.viewsText || v.durationText) out.push({ id: v.id, percent: v.progress ?? null, viewsText: v.viewsText || null, durationText: v.durationText || null });
    }
    return out;
  }

  /* ---------- что за страница ---------- */
  function pageInfo() {
    const u = new URL(location.href), path = u.pathname;
    const info = { url: location.href, kind: null };
    const v = u.searchParams.get('v');
    if (path === '/watch' && VID.test(v || '')) {
      info.kind = 'video'; info.videoId = v;
      const h1 = document.querySelector('ytd-watch-metadata h1');
      const flexyId = document.querySelector('ytd-watch-flexy')?.getAttribute('video-id');
      if (h1 && flexyId === v) info.title = h1.textContent.trim();
      const a = document.querySelector('ytd-watch-metadata ytd-channel-name a, ytd-video-owner-renderer ytd-channel-name a');
      if (a && flexyId === v) { info.channelName = a.textContent.trim(); info.channelHandle = pathHandle(a.getAttribute('href')); }
      try {
        const vd = W(document.querySelector('#movie_player')).getVideoData();
        if (vd && vd.video_id === v) { info.title = info.title || vd.title; info.channelName = info.channelName || vd.author; }
      } catch { /* плеер ещё не готов */ }
      // длительность и дата — из ответа плеера этой страницы (getPlayerResponse; при полной загрузке ещё ytInitialPlayerResponse)
      let pr = null;
      try { pr = W(document.querySelector('#movie_player')).getPlayerResponse(); } catch { pr = null; }
      if (get(pr, 'videoDetails', 'videoId') !== v) { const ipr = get(W(window), 'ytInitialPlayerResponse'); pr = get(ipr, 'videoDetails', 'videoId') === v ? ipr : null; }
      if (pr) {
        const d = playerData(pr);
        info.title = info.title || d.title;
        info.channelName = info.channelName || d.channelName;
        info.channelHandle = info.channelHandle || d.channelHandle;
        Object.assign(info, { channelId: d.channelId, lengthSeconds: d.lengthSeconds, viewCount: d.viewCount, publishDate: d.publishDate });
      }
      if (!info.title) info.title = document.title.replace(/\s*-\s*YouTube\s*$/, '');
      // видео внутри плейлиста (watch?v=…&list=…): плейлист — у ytd-watch-flexy.data (свежий и после переходов), иначе у панели
      const list = u.searchParams.get('list');
      if (list) {
        const fd = get(W(document.querySelector('ytd-watch-flexy')), 'data');
        let pl = get(fd, 'currentVideoEndpoint', 'watchEndpoint', 'videoId') === v ? get(fd, 'contents', 'twoColumnWatchNextResults', 'playlist', 'playlist') : null;
        if (get(pl, 'playlistId') !== list) pl = get(W(document.querySelector('ytd-playlist-panel-renderer#playlist')), 'data');
        if (get(pl, 'playlistId') === list) {
          // «Микс» (RD…) бесконечный — его не предлагать
          if (!pl.isInfinite) info.playlist = { playlistId: list, title: text(pl.title) || '', count: pl.totalVideos != null ? +pl.totalVideos : null, owner: text(pl.ownerName) || '' };
        } else if (!/^RD/.test(list)) info.playlist = { playlistId: list, title: '', count: null, owner: '' };
      }
      return info;
    }
    // Shorts — видео с отметкой type: данные background возьмёт со страницы /watch без cookies (плеер Shorts не трогаем)
    const sm = /^\/shorts\/([\w-]{11})/.exec(path);
    if (sm) { info.kind = 'video'; info.videoId = sm[1]; info.type = 'short'; return info; }
    const list = u.searchParams.get('list');
    if (path === '/playlist' && list) {
      info.kind = 'playlist'; info.playlistId = list;
      const md = get(W(document.querySelector('ytd-browse[page-subtype="playlist"]:not([hidden])')), 'data', 'metadata', 'playlistMetadataRenderer');
      info.title = (md && md.title) || document.title.replace(/\s*-\s*YouTube\s*$/, '');
      return info;
    }
    // «Плейлисты» в библиотеке: свои и сохранённые плейлисты аккаунта — выбрать, какие положить на полку (14.12.2026)
    if (YTS.links && YTS.links.isPlaylistsFeed(location.href)) {
      info.kind = 'playlists';
      info.title = document.title.replace(/\s*-\s*YouTube\s*$/, '');
      return info;
    }
    const c = YTS.links && YTS.links.classify(location.href);
    if (c && c.kind === 'channel') {
      info.kind = 'channel'; info.handle = c.handle; info.channelId = c.channelId; info.tab = c.tab || '';
      const md = get(W(document.querySelector('ytd-browse[page-subtype="channels"]:not([hidden])')), 'data', 'metadata', 'channelMetadataRenderer');
      if (md) {
        const mdHandle = pathHandle(md.vanityChannelUrl);
        // после перехода внутри YouTube данные прошлой страницы могут ещё висеть: сверить канал
        const same = (c.channelId && md.externalId === c.channelId) || (c.handle && mdHandle && mdHandle.toLowerCase() === c.handle.toLowerCase()) || (!c.handle && !c.channelId);
        if (same) { info.title = md.title; info.channelId = md.externalId || info.channelId; info.handle = mdHandle || info.handle; }
      }
      if (!info.title) info.ready = false;
      return info;
    }
    return info;
  }

  /* ---------- плейлисты на странице: «Плейлисты» библиотеки (/feed/playlists) и вкладка «Плейлисты» канала ----------
     Проверено 14.12.2026 (Chrome, вход): библиотека — ytd-rich-item-renderer.data.content.lockupViewModel, вкладка канала —
     ytd-grid-renderer.data.items[].lockupViewModel; contentType PLAYLIST или COURSE (курс), id плейлиста — contentId.
     Подробно — docs/youtube-данные.md */
  const PL_TYPE = /^LOCKUP_CONTENT_TYPE_(PLAYLIST|COURSE|PODCAST)$/;
  const PL_ID = /^[\w-]{2,64}$/;
  // «1 084 видео», «8 уроков», «1,084 videos» → число (\s в JS — и неразрывные пробелы)
  const countOf = s => { const m = /\d[\d\s.,]*/.exec(String(s || '')); return m ? +m[0].replace(/\D/g, '') : null; };
  const thumbOf = url => { const m = /\/vi\/([\w-]{11})\//.exec(url || ''); return m ? m[1] : null; };
  function fromPlaylistLockup(l) {
    if (!l || !PL_TYPE.test(l.contentType || '')) return null;
    const id = l.contentId;
    // «Микс» (RD…) бесконечный — не предлагать
    if (!PL_ID.test(id || '') || /^RD/.test(id)) return null;
    const md = get(l, 'metadata', 'lockupMetadataViewModel');
    const p = { playlistId: id, title: text(get(md, 'title')), course: l.contentType === 'LOCKUP_CONTENT_TYPE_COURSE' };
    const tv = get(l, 'contentImage', 'collectionThumbnailViewModel', 'primaryThumbnail', 'thumbnailViewModel');
    for (const o of arr(get(tv, 'overlays'))) for (const b of arr(get(o, 'thumbnailOverlayBadgeViewModel', 'thumbnailBadges'))) {
      const n = countOf(get(b, 'thumbnailBadgeViewModel', 'text'));
      if (n != null && p.count == null) p.count = n;
    }
    // владелец — часть строки со ссылкой на канал (browseId UC…) перед словом «Плейлист» / «Курс»: у чужих плейлистов
    // «Blender Guru | Плейлист» (ссылка на канал — у обеих частей); у своих — «Ограниченный доступ | Плейлист» без ссылки;
    // на вкладке «Плейлисты» канала — одно слово «Плейлист» со ссылкой на этот канал
    for (const row of arr(get(md, 'metadata', 'contentMetadataViewModel', 'metadataRows'))) {
      const parts = arr(row && row.metadataParts);
      for (let i = 0; i < parts.length - 1 && !p.owner; i++) {
        const be = get(parts[i], 'text', 'commandRuns', 0, 'onTap', 'innertubeCommand', 'browseEndpoint');
        if (be && /^UC/.test(be.browseId || '')) { p.owner = text(parts[i].text); p.ownerHandle = pathHandle(be.canonicalBaseUrl); }
      }
    }
    const th = thumbOf(get(tv, 'image', 'sources', 0, 'url'));
    if (th) p.thumbId = th;
    return p;
  }
  // запасной разбор по разметке: ссылка /playlist?list=…, название — h3[title], число — значок на превью
  function fromPlaylistDom(el) {
    const a = el.querySelector('a[href*="/playlist?list="]');
    let id = null;
    try { id = a && new URL(a.getAttribute('href'), location.origin).searchParams.get('list'); } catch { id = null; }
    if (!PL_ID.test(id || '') || /^RD/.test(id)) return null;
    const h = el.querySelector('h3[title], [class*="MetadataViewModelTitle"]');
    const p = { playlistId: id, title: ((h && (h.getAttribute('title') || h.textContent)) || '').trim() };
    for (const b of el.querySelectorAll('[class*="BadgeShapeText"], [class*="badge-shape__text"]')) { const n = countOf(b.textContent); if (n != null) { p.count = n; break; } }
    const ow = el.querySelector('a[href^="/@"], a[href^="/channel/"]');
    if (ow && ow.textContent.trim()) { p.owner = ow.textContent.trim(); p.ownerHandle = pathHandle(ow.getAttribute('href')); }
    const img = el.querySelector('img');
    const th = img && thumbOf(img.getAttribute('src'));
    if (th) p.thumbId = th;
    return p;
  }
  // все плейлисты видимой страницы без повторов, по порядку
  function playlistsOnPage() {
    const root = activeRoot(), out = [], seen = new Set();
    const push = p => { if (p && !seen.has(p.playlistId)) { seen.add(p.playlistId); out.push(p); } };
    const safe = fn => { try { return fn(); } catch { return null; } };
    for (const el of root.querySelectorAll('ytd-rich-item-renderer')) push(safe(() => fromPlaylistLockup(get(W(el), 'data', 'content', 'lockupViewModel'))));
    for (const el of root.querySelectorAll('ytd-grid-renderer')) for (const it of arr(get(W(el), 'data', 'items'))) push(safe(() => fromPlaylistLockup(it && it.lockupViewModel)));
    for (const el of root.querySelectorAll('ytd-item-section-renderer, yt-item-section-renderer')) for (const it of arr(get(W(el), 'data', 'contents'))) push(safe(() => fromPlaylistLockup(it && it.lockupViewModel)));
    // данных у элементов нет — по разметке
    if (!out.length) for (const el of root.querySelectorAll('yt-lockup-view-model')) push(safe(() => fromPlaylistDom(el)));
    return out;
  }

  // число видео на странице — для хода загрузки
  const countVideos = () => collectVideos().length;
  // элемент «загрузить ещё» внизу списка: канал — ytd-continuation-item-renderer, плейлист (2026) — yt-continuation-item-view-model
  const CONT = 'ytd-continuation-item-renderer, yt-continuation-item-renderer, yt-continuation-item-view-model';
  const hasContinuation = () => !!activeRoot().querySelector(CONT);
  // Подгрузить следующую порцию. YouTube грузит её сам, когда элемент продолжения становится виден (trigger ON_ITEM_SHOWN).
  // В фоновой вкладке видимость почти не вычисляется: у ytd-continuation-item-renderer вызываем его же метод triggerContinuation,
  // у yt-continuation-item-view-model метода нет — его подгружает прокрутка, пока background «прогревает» вкладку (tabs.warmup).
  // Проверено 12.12.2026. Запрос делает код YouTube, как при прокрутке. Тот же элемент повторно — не раньше чем через again мс.
  const triggered = new WeakMap();
  function requestMore({ again = 6000 } = {}) {
    const el = activeRoot().querySelector(CONT);
    if (!el) return false;
    const t = Date.now(), w = W(el);
    if (t - (triggered.get(el) || 0) >= again) {
      triggered.set(el, t);
      try { if (typeof w.triggerContinuation === 'function') w.triggerContinuation(); } catch { /* метод сменился — остаётся прокрутка */ }
    }
    el.scrollIntoView({ block: 'end' });
    return true;
  }

  /* ---------- одно видео по ссылке (в background, без открытия вкладки) ---------- */
  // JSON-объект после «имя = » в HTML страницы: сканер со строками, без регулярного выражения на весь объект
  function jsonAfter(html, name) {
    let i = html.indexOf(name + ' = {');
    if (i < 0) i = html.indexOf(name + '={');
    if (i < 0) return null;
    i = html.indexOf('{', i);
    let depth = 0, inStr = false, esc = false;
    for (let j = i; j < html.length; j++) {
      const c = html[j];
      if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
      if (c === '"') inStr = true;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) { try { return JSON.parse(html.slice(i, j + 1)); } catch { return null; } }
    }
    return null;
  }
  // ответ плеера (videoDetails, microformat) → данные видео
  function playerData(pr) {
    const vd = get(pr, 'videoDetails') || {};
    const mf = get(pr, 'microformat', 'playerMicroformatRenderer') || {};
    return {
      title: vd.title || '', channelName: vd.author || '', channelId: vd.channelId || null, channelHandle: pathHandle(mf.ownerProfileUrl),
      lengthSeconds: vd.lengthSeconds != null ? +vd.lengthSeconds : null, viewCount: vd.viewCount != null ? +vd.viewCount : null,
      publishDate: String(mf.publishDate || mf.uploadDate || '').slice(0, 10) || null,
    };
  }
  // HTML страницы /watch → данные видео.
  // Без cookies YouTube может ответить «Войдите, чтобы подтвердить, что вы не бот» (playabilityStatus LOGIN_REQUIRED):
  // videoDetails тогда нет, но ytInitialData есть — название, канал, дата и просмотры, без длительности (проверено 12.12.2026).
  function parseWatchHtml(html, id) {
    const pr = jsonAfter(html, 'ytInitialPlayerResponse');
    if (get(pr, 'videoDetails', 'videoId') === id) return playerData(pr);
    const d = jsonAfter(html, 'ytInitialData');
    const cur = get(d, 'currentVideoEndpoint', 'watchEndpoint', 'videoId');
    if (!d || (cur && cur !== id)) return null;
    const cs = arr(get(d, 'contents', 'twoColumnWatchNextResults', 'results', 'results', 'contents'));
    const p = get(cs.find(x => x && x.videoPrimaryInfoRenderer), 'videoPrimaryInfoRenderer');
    if (!p || !text(p.title)) return null;
    const ow = get(cs.find(x => x && x.videoSecondaryInfoRenderer), 'videoSecondaryInfoRenderer', 'owner', 'videoOwnerRenderer');
    const be = get(ow, 'navigationEndpoint', 'browseEndpoint') || get(ow, 'title', 'runs', 0, 'navigationEndpoint', 'browseEndpoint');
    return {
      title: text(p.title), channelName: text(get(ow, 'title')), channelId: get(be, 'browseId') || null, channelHandle: pathHandle(get(be, 'canonicalBaseUrl')),
      lengthSeconds: null, viewCount: null, viewsText: text(get(p, 'viewCount', 'videoViewCountRenderer', 'shortViewCount')) || null,
      publishDate: YTS.util.parseDate(text(p.dateText)), publishedText: text(p.relativeDateText) || null,
    };
  }
  // ответ oEmbed → название и канал (длительности и полоски там нет)
  function parseOembed(o) {
    return o && o.title ? { title: o.title, channelName: o.author_name, channelHandle: pathHandle(o.author_url) } : null;
  }

  YTS.extract = { pageInfo, collectVideos, progressItems, countVideos, hasContinuation, requestMore, fromLockup, fromShorts, fromLockupDom, fromRenderer,
    playlistsOnPage, fromPlaylistLockup, fromPlaylistDom, parseWatchHtml, parseOembed };
})(globalThis);
