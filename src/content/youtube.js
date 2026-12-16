/* Content script на youtube.com: что за страница (для окна кнопки), сбор видео прокруткой,
   полоски просмотра с любых страниц, позиция просмотра на странице видео.
   Кнопок в страницу YouTube не встраивает (решение 9 в ТЗ). */
(function () {
  'use strict';
  const X = YTS.extract, sleep = YTS.util.sleep;
  const send = msg => browser.runtime.sendMessage(msg).catch(() => {});

  /* ---------- сообщения от расширения ---------- */
  browser.runtime.onMessage.addListener(msg => {
    if (!msg || !msg.type) return;
    if (msg.type === 'whatPage') return waitPageInfo();
    if (msg.type === 'listPlaylists') return listPlaylists();
    if (msg.type === 'collect') { collect(msg); return Promise.resolve({ started: true }); }
    if (msg.type === 'stopCollect') { if (job && job.jobId === msg.jobId) job.stop = true; return Promise.resolve(true); }
  });

  async function waitPageInfo() {
    let info = X.pageInfo();
    for (let i = 0; i < 20 && info.ready === false; i++) { await sleep(250); info = X.pageInfo(); }
    return info;
  }

  /* ---------- плейлисты страницы — для выбора в окне кнопки ---------- */
  // «Плейлисты» библиотеки или вкладка «Плейлисты» канала. Первые карточки — до 5 с; длинный список догружается
  // (до 25 с), пока число растёт; прокрутку страницы потом вернуть на место. more — догрузилось не всё
  let plBusy = null;
  function listPlaylists() {
    if (!plBusy) plBusy = loadPlaylists().finally(() => { plBusy = null; });
    return plBusy;
  }
  async function loadPlaylists() {
    const t0 = Date.now(), y = window.scrollY;
    while (!X.playlistsOnPage().length && Date.now() - t0 < 5000) await sleep(250);
    let n = X.playlistsOnPage().length, still = 0, moved = false;
    while (n && X.hasContinuation() && still < 6 && Date.now() - t0 < 25000) {
      X.requestMore({ again: 2000 });
      moved = true;
      await sleep(600);
      const m = X.playlistsOnPage().length;
      still = m === n ? still + 1 : 0;
      n = m;
    }
    if (moved) window.scrollTo(0, y);
    return { items: X.playlistsOnPage(), more: X.hasContinuation() };
  }

  /* ---------- сбор всех видео прокруткой ---------- */
  // Конец: YouTube больше не подгружает (нет элемента продолжения) и число видео не растёт,
  // либо число не растёт долго (медленная сеть), либо предел. Ход шлём каждую попытку: это и «пульс» для фоновой страницы.
  // Повторная команда того же сбора (background повторяет её после перезагрузки страницы) — не начинает его заново.
  let job = null;
  async function collect({ jobId, maxVideos = 5000, maxMs = 10 * 60 * 1000, stillLimit = 12 }) {
    if (job && job.jobId === jobId) return;
    if (job) job.cancel = true;
    const me = job = { jobId, stop: false, cancel: false };
    const t0 = Date.now();
    try {
      // карточки появляются не сразу: страница открыта в фоне или ещё грузится (команда приходит, как только готова разметка,
      // а при медленной сети документ догружается минутами) — ждать, пока документ грузится (до 4 мин), и ещё до 30 с.
      // Пульс для фоновой страницы — и пока ждём
      for (let i = 0, after = 0; !me.stop && !me.cancel && X.countVideos() === 0; i++) {
        const loading = document.readyState !== 'complete' && Date.now() - t0 < 240000;
        if (!loading && ++after > 60) break;
        if (i % 4 === 0) send({ type: 'collectProgress', jobId, found: 0 });
        await sleep(500);
      }
      let last = -1, still = 0;
      for (;;) {
        if (me.stop || me.cancel) break;
        const n = X.countVideos();
        still = n === last ? still + 1 : 0;
        last = n;
        send({ type: 'collectProgress', jobId, found: n });
        if ((still >= 2 && !X.hasContinuation()) || still >= stillLimit || n >= maxVideos || Date.now() - t0 > maxMs) break;
        if (!X.requestMore()) window.scrollTo(0, document.documentElement.scrollHeight);
        await sleep(1200);
      }
      if (me.cancel) return;
      const info = X.pageInfo();
      const videos = X.collectVideos();
      send({ type: 'collected', jobId, info, videos, stopped: me.stop, ms: Date.now() - t0 });
    } catch (e) {
      if (!me.cancel) send({ type: 'collected', jobId, error: String(e && e.message || e), videos: [] });
    } finally {
      if (job === me) job = null;
    }
  }

  /* ---------- полоски с любых страниц YouTube ---------- */
  // Раз в 3 с, если страница менялась; шлём только изменившееся. Background запишет лишь видео с полки.
  const lastSent = new Map();
  let seenTimer = null;
  function scheduleSeen() {
    if (seenTimer || job) return;
    seenTimer = setTimeout(() => { seenTimer = null; reportSeen(); }, 3000);
  }
  function reportSeen() {
    if (job) return;
    let items;
    try { items = X.progressItems(); } catch { return; }
    const changed = items.filter(it => { const k = it.percent + '|' + it.viewsText + '|' + it.durationText; if (lastSent.get(it.id) === k) return false; lastSent.set(it.id, k); return true; });
    if (changed.length) send({ type: 'seen', items: changed });
  }
  new MutationObserver(scheduleSeen).observe(document.documentElement, { childList: true, subtree: true });
  document.addEventListener('yt-navigate-finish', () => { scheduleSeen(); hookWatch(); });

  /* ---------- позиция просмотра на странице видео ---------- */
  // не чаще раза в 12 с, на паузе, в конце и при уходе; пока идёт реклама (ad-showing) — не пишем
  let curId = null, lastAt = 0;
  function hookWatch() {
    const u = new URL(location.href);
    curId = u.pathname === '/watch' ? u.searchParams.get('v') : null;
    const v = document.querySelector('video.html5-main-video');
    if (!v || v.dataset.ytsHooked) return;
    v.dataset.ytsHooked = '1';
    v.addEventListener('timeupdate', () => reportWatch(v, false));
    v.addEventListener('pause', () => reportWatch(v, true));
    v.addEventListener('ended', () => reportWatch(v, true));
    window.addEventListener('pagehide', () => reportWatch(v, true));
  }
  function reportWatch(v, force) {
    if (!curId) return;
    const player = document.querySelector('#movie_player');
    if (player && player.classList.contains('ad-showing')) return;
    // <video> один на все переходы: убедиться, что играет именно это видео
    const flexy = document.querySelector('ytd-watch-flexy');
    if (flexy && flexy.getAttribute('video-id') !== curId) return;
    if (!v.duration || !isFinite(v.duration) || v.currentTime < 1) return;
    const t = Date.now();
    if (!force && t - lastAt < 12000) return;
    lastAt = t;
    const percent = v.ended ? 100 : Math.max(0, Math.min(100, Math.round(v.currentTime / v.duration * 100)));
    send({ type: 'watchProgress', id: curId, percent });
  }
  document.addEventListener('yt-navigate-start', () => { const v = document.querySelector('video.html5-main-video'); if (v) reportWatch(v, true); });
  hookWatch();
  scheduleSeen();
})();
