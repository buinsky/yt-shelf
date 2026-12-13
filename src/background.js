/* Фоновая страница (event page): очередь загрузки, число на значке, вкладка полки, полоски с YouTube.
   Очередь — в storage.session: её видят окно кнопки и окно полки, а сама она переживает выгрузку фоновой страницы. */
'use strict';
const { store, util, links, extract } = YTS;
const t = util.t;
const session = browser.storage.session;

/* ---------- очередь ----------
   queue: {id, jobs: [job], createdAt, finishedAt}
   job:   {id, kind: video|channel|playlist, url, ref, handle, channelId, playlistId, name, tabId, tags,
           state: wait|run|done|error|stopped, found, fresh, updated, skipped, wasOn, error} */
const getQueue = async () => (await session.get('queue')).queue || null;
const saveQueue = q => session.set({ queue: q });
let lock = Promise.resolve();
// изменения очереди — строго по одному: ход загрузки приходит, пока идёт следующая задача
function withQueue(fn) {
  const p = lock.then(async () => fn(await getQueue()));
  lock = p.catch(() => {});
  return p;
}
function updateJob(jobId, patch) {
  return withQueue(async q => {
    const j = q && q.jobs.find(x => x.id === jobId);
    if (!j) return null;
    Object.assign(j, patch);
    await saveQueue(q);
    badge(q);
    return j;
  });
}

// вкладки канала для загрузки (13.12.2026: «Видео», «Shorts», «Трансляции»):
// tabs — выбраны в окне кнопки (и запоминаются у источника); tab — ссылка вела на вкладку Shorts или «Трансляции» (добавляется к запомненным);
// иначе — запомненные у источника, по умолчанию только «Видео». Ответ: {load, save} (save null — у источника не менять)
function channelTabs(db, it) {
  const known = arr => links.TABS.filter(x => (arr || []).includes(x));
  const src = store.findSource(db, { kind: 'channel', channelId: it.channelId, handle: it.handle });
  const saved = known(src && src.tabs).length ? known(src.tabs) : ['videos'];
  if (known(it.tabs).length) return { load: known(it.tabs), save: known(it.tabs) };
  if (it.tab === 'shorts' || it.tab === 'streams') return { load: [it.tab], save: known([...saved, it.tab]) };
  return { load: saved, save: null };
}
const tabName = tab => (tab === 'shorts' ? t('typeShorts') : tab === 'streams' ? t('typeLive') : '');
async function addJobs({ items = [], tags = [] }) {
  await store.init();
  const db = await store.loadAll();
  const q = await withQueue(async q => {
    if (!q || !q.jobs.some(j => j.state === 'wait' || j.state === 'run')) q = { id: util.uid('q'), jobs: [], createdAt: util.now(), finishedAt: null };
    const add = items.filter(it => it && ['video', 'channel', 'playlist'].includes(it.kind)).flatMap(it => {
      const job = {
        id: util.uid('j'), kind: it.kind, url: it.url, ref: it.id, handle: it.handle || null, channelId: it.channelId || null,
        playlistId: it.playlistId || null, name: it.name || it.id, tabId: it.tabId ?? null, tags: [...tags], state: 'wait', found: 0,
        // видео, открытое во вкладке: данные уже взяты с его страницы (окно кнопки); type — Shorts
        page: it.kind === 'video' && it.page && it.page.title ? it.page : null, type: it.kind === 'video' && it.type === 'short' ? 'short' : null,
      };
      if (it.kind !== 'channel') return [job];
      // канал — задача на каждую вкладку: «Danil Gryzlov», «Danil Gryzlov · Shorts», …
      const { load, save } = channelTabs(db, it);
      return load.map((tab, i) => ({ ...job, id: i ? util.uid('j') : job.id, tab, saveTabs: save, url: links.tabUrl(it.url, tab),
        name: tabName(tab) ? job.name + ' · ' + tabName(tab) : job.name }));
    });
    // видео — вперёд ожидающих каналов: они добавляются сразу
    const vids = add.filter(j => j.kind === 'video'), rest = add.filter(j => j.kind !== 'video');
    const firstWait = q.jobs.findIndex(j => j.state === 'wait' && j.kind !== 'video');
    if (firstWait < 0) q.jobs.push(...vids); else q.jobs.splice(firstWait, 0, ...vids);
    q.jobs.push(...rest);
    q.finishedAt = null;
    await saveQueue(q);
    badge(q);
    return q;
  });
  run();
  return q;
}

// Firefox выгружает event page после 30 с без событий — вместе с ожиданиями задачи. Медленная загрузка YouTube
// (12.12.2026: до 105 с на страницу) так обрывала задачу, и она навсегда оставалась «в работе». Пока идёт очередь — держать страницу живой.
let keepTimer = null;
function keepAlive(on) {
  if (on && !keepTimer) keepTimer = setInterval(() => browser.runtime.getPlatformInfo().catch(() => {}), 4000);
  else if (!on && keepTimer) { clearInterval(keepTimer); keepTimer = null; }
}

let running = false;
async function run() {
  if (running) return;
  running = true;
  keepAlive(true);
  try {
    for (;;) {
      const job = await withQueue(async q => {
        if (!q) return null;
        const j = q.jobs.find(x => x.state === 'wait');
        if (!j) {
          if (!q.finishedAt) { q.finishedAt = util.now(); await saveQueue(q); badge(q); }
          return null;
        }
        j.state = 'run';
        await saveQueue(q);
        badge(q);
        return { ...j };
      });
      if (!job) break;
      try {
        const res = job.kind === 'video' ? await runVideo(job) : await runCollect(job);
        await updateJob(job.id, { state: 'done', ...res });
      } catch (e) {
        await updateJob(job.id, { state: 'error', error: String((e && e.message) || e) });
      }
    }
  } finally {
    running = false;
    keepAlive(false);
  }
}

async function stopQueue() {
  return withQueue(async q => {
    if (!q) return null;
    for (const j of q.jobs) {
      if (j.state === 'wait') j.state = 'stopped';
      else if (j.state === 'run' && j.tabId != null) browser.tabs.sendMessage(j.tabId, { type: 'stopCollect', jobId: j.id }).catch(() => {});
    }
    await saveQueue(q);
    badge(q);
    return q;
  });
}
async function clearQueue() {
  await withQueue(async q => { if (q && !q.jobs.some(j => j.state === 'run' || j.state === 'wait')) await session.remove('queue'); });
  const q = await getQueue();
  if (q && q.jobs.some(j => j.state === 'run' || j.state === 'wait')) return;
  clearTimeout(badgeTimer);
  browser.action.setBadgeText({ text: '' });
  setQueueBadge(false);
}

/* ---------- одно видео: данные с открытой страницы видео, иначе страница /watch без cookies
   (без входа — не попадает в историю; длительности там может не быть), запасной путь — oEmbed ---------- */
async function fetchVideoInfo(id) {
  try {
    const r = await fetch(`https://www.youtube.com/watch?v=${id}`, { credentials: 'omit' });
    if (r.ok) { const info = extract.parseWatchHtml(await r.text(), id); if (info) return info; }
  } catch { /* дальше oEmbed */ }
  const url = 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id);
  const r = await fetch(url, { credentials: 'omit' });
  const info = r.ok ? extract.parseOembed(await r.json()) : null;
  if (!info) throw new Error(t('errVideoNotFound'));
  return info;
}
async function runVideo(job) {
  // плеер страницы ещё не был готов (нет длительности) — дополнить загрузкой страницы; данные со страницы важнее
  let d = job.page;
  if (!d || !d.lengthSeconds) {
    let f = null;
    try { f = await fetchVideoInfo(job.ref); } catch (e) { if (!d) throw e; }
    if (f) d = d ? { ...f, ...Object.fromEntries(Object.entries(d).filter(([, x]) => x != null && x !== '')) } : f;
  }
  const db = await store.loadAll();
  const wasOn = !!db.videos[job.ref];
  const v = {
    id: job.ref, title: d.title, channelName: d.channelName, channelId: d.channelId, channelHandle: d.channelHandle,
    durationText: d.lengthSeconds ? util.durationText(d.lengthSeconds) : '',
    viewsText: d.viewsText || util.viewsText(d.viewCount), publishedExact: d.publishDate || null, publishedText: d.publishedText || null,
    ...(job.type === 'short' ? { type: 'short' } : {}),
  };
  // теги одиночного видео — его собственные; уже лежащее на полке видео в «Отдельные видео» не переносится
  const { set, remove, stats } = store.mergeCollected(db, { kind: 'videos', name: t('sourceSingles') }, [v], { tags: job.tags, ownTags: true, revive: true, keepSources: true });
  await store.apply({ set, remove });
  return { found: 1, fresh: stats.fresh, updated: stats.updated, wasOn, name: d.title || job.name };
}

/* ---------- канал или плейлист: прокрутка страницы во вкладке ---------- */
function sameTarget(c, job) {
  if (!c || c.kind !== job.kind) return false;
  if (job.kind === 'playlist') return c.playlistId === (job.playlistId || job.ref);
  if (job.channelId && c.channelId) return c.channelId === job.channelId;
  if (job.handle && c.handle) return c.handle.toLowerCase() === job.handle.toLowerCase();
  return c.key === 'c:' + String(job.ref || '').toLowerCase();
}
// дождаться загрузки вкладки; fresh — навигация только что начата: сначала дождаться «loading»
function waitComplete(tabId, { fresh = true, timeout = 180000 } = {}) {
  return new Promise((resolve, reject) => {
    let done = false, sawLoading = !fresh;
    const fin = err => {
      if (done) return;
      done = true;
      browser.tabs.onUpdated.removeListener(on);
      clearTimeout(tm);
      err ? reject(err) : resolve();
    };
    const on = (id, info) => {
      if (id !== tabId) return;
      if (info.status === 'loading') sawLoading = true;
      if (info.status === 'complete' && sawLoading) fin();
    };
    browser.tabs.onUpdated.addListener(on);
    const tm = setTimeout(() => fin(new Error(t('errTabTimeout'))), timeout);
    browser.tabs.get(tabId).then(tab => { if (tab.status === 'loading') sawLoading = true; else if (tab.status === 'complete' && sawLoading) fin(); }).catch(e => fin(e));
  });
}

const waiters = new Map(); // jobId → {resolve, reject, tabId}
// content script появляется, когда готова разметка страницы: при медленной сети (и с перезагрузкой themeRefresh) это бывает и через минуты —
// ждать до 90 с, а пока вкладка ещё грузится — до 5 мин. Ответ: 'ok', 'loading' (страница так и не загрузилась), 'silent'
async function sendCollect(jobId, tabId) {
  const t0 = Date.now();
  for (;;) {
    if (!waiters.has(jobId)) return 'ok';
    try { await browser.tabs.sendMessage(tabId, { type: 'collect', jobId }); return 'ok'; } catch { await util.sleep(500); }
    const loading = await browser.tabs.get(tabId).then(t => t.status === 'loading', () => false);
    if (Date.now() - t0 > (loading ? 300000 : 90000)) return loading ? 'loading' : 'silent';
  }
}
async function collectInTab(jobId, tabId) {
  const p = new Promise((resolve, reject) => waiters.set(jobId, { resolve, reject, tabId, pulse: Date.now() }));
  const fail = msg => { const w = waiters.get(jobId); if (w) { waiters.delete(jobId); w.reject(new Error(msg)); } };
  // страница перезагрузилась посреди сбора (в новом профиле YouTube сам перезагружает её с themeRefresh=1) —
  // прежний content script пропал: дать команду новому
  const onUpd = (id, info) => { if (id === tabId && info.status === 'complete' && waiters.has(jobId)) sendCollect(jobId, tabId); };
  browser.tabs.onUpdated.addListener(onUpd);
  const tm = setTimeout(() => fail(t('errCollectTimeout')), 15 * 60 * 1000);
  let watch = null;
  try {
    const sent = await sendCollect(jobId, tabId);
    if (sent !== 'ok') { waiters.delete(jobId); throw new Error(sent === 'loading' ? t('errTabTimeout') : t('errNoContent')); }
    // пульс — collectProgress раз в 1–2 с. Пропал: страница перезагрузилась и ещё грузится, не догрузилась или зависла —
    // через 30 с повторять команду (повтор того же сбора content script не начинает заново); сдаться через 3 мин тишины,
    // а пока вкладка грузится — через 5 мин («Страница не загрузилась»)
    const w0 = waiters.get(jobId);
    if (w0) w0.pulse = Date.now();
    watch = setInterval(async () => {
      const w = waiters.get(jobId);
      if (!w || Date.now() - w.pulse <= 30000) return;
      const loading = await browser.tabs.get(tabId).then(tb => tb.status === 'loading', () => false);
      const quiet = Date.now() - w.pulse;
      if (quiet > (loading ? 300000 : 180000)) fail(loading ? t('errTabTimeout') : t('errNoPulse'));
      else browser.tabs.sendMessage(tabId, { type: 'collect', jobId }).catch(() => {});
    }, 10000);
    return await p;
  } finally {
    clearTimeout(tm);
    clearInterval(watch);
    browser.tabs.onUpdated.removeListener(onUpd);
  }
}
browser.tabs.onRemoved.addListener(tabId => {
  for (const [id, w] of waiters) if (w.tabId === tabId) { waiters.delete(id); w.reject(new Error(t('errTabClosed'))); }
});

// «как на канале»: сначала «Видео», потом Shorts, потом трансляции
const TAB_ORDER = { shorts: 100000, streams: 200000 };
async function runCollect(job) {
  let tabId = job.tabId, own = false;
  if (tabId != null) {
    let tab = null;
    try { tab = await browser.tabs.get(tabId); } catch { tab = null; }
    if (!tab) tabId = null;
    else {
      const c = links.classify(tab.url || '');
      const onPlace = sameTarget(c, job) && (job.kind !== 'channel' || c.tab === (job.tab || 'videos'));
      if (!onPlace) { await browser.tabs.update(tabId, { url: job.url }); await waitComplete(tabId); }
    }
  }
  // своя вкладка: прежнего документа в ней нет, поэтому полной загрузки (со всеми превью) не ждём —
  // команда уходит, как только content script появится; закрывается вкладка и при ошибке
  if (tabId == null) {
    const tab = await browser.tabs.create({ url: job.url, active: false });
    tabId = tab.id;
    own = true;
  }
  try {
    await updateJob(job.id, { tabId, ownTab: own });
    const msg = await collectInTab(job.id, tabId);
    if (msg.error) throw new Error(msg.error);
    const info = msg.info || {};
    const db = await store.loadAll();
    const spec = job.kind === 'channel'
      ? { kind: 'channel', name: (info.kind === 'channel' && info.title) || job.name, channelId: info.channelId || job.channelId,
          handle: info.handle || job.handle, url: info.handle ? 'https://www.youtube.com/' + info.handle : job.url.replace(/\/(videos|shorts|streams)$/, ''),
          ...(job.saveTabs ? { tabs: job.saveTabs } : {}) }
      : { kind: 'playlist', name: (info.kind === 'playlist' && info.title) || job.name, playlistId: job.playlistId || job.ref, url: job.url };
    // вкладки канала: Shorts и трансляции — с отметкой type; места — после «Видео» (у источника канала одно место на видео: v.orders)
    let videos = msg.videos || [];
    if (job.tab === 'shorts' || job.tab === 'streams') {
      const base = job.tab === 'shorts' ? TAB_ORDER.shorts : TAB_ORDER.streams, type = job.tab === 'shorts' ? 'short' : 'live';
      videos = videos.map(v => ({ ...v, type, order: v.order != null ? base + v.order : v.order }));
    }
    const { set, remove, stats } = store.mergeCollected(db, spec, videos, { tags: job.tags });
    await store.apply({ set, remove });
    return { state: msg.stopped ? 'stopped' : 'done', found: stats.found, fresh: stats.fresh, updated: stats.updated, skipped: stats.skipped, name: tabName(job.tab) ? spec.name + ' · ' + tabName(job.tab) : spec.name };
  } finally {
    if (own) browser.tabs.remove(tabId).catch(() => {});
  }
}

/* ---------- значок: ход загрузки (общий для всех вкладок) ---------- */
let badgeTimer = null;
function badge(q) {
  const a = browser.action;
  clearTimeout(badgeTimer);
  if (!q || !q.jobs.length) { a.setBadgeText({ text: '' }); setQueueBadge(false); return; }
  const active = q.jobs.some(j => j.state === 'run' || j.state === 'wait');
  setQueueBadge(true);
  if (active) {
    const found = q.jobs.reduce((s, j) => s + (j.found || 0), 0);
    a.setBadgeBackgroundColor({ color: '#3ea6ff' });
    if (a.setBadgeTextColor) a.setBadgeTextColor({ color: '#000000' });
    a.setBadgeText({ text: found > 9999 ? '9k+' : String(found || '…') });
    return;
  }
  const err = q.jobs.some(j => j.state === 'error');
  a.setBadgeBackgroundColor({ color: err ? '#ff4e45' : '#2ba640' });
  if (a.setBadgeTextColor) a.setBadgeTextColor({ color: '#ffffff' });
  a.setBadgeText({ text: err ? '!' : '✓' });
  badgeTimer = setTimeout(() => { a.setBadgeText({ text: '' }); setQueueBadge(false); }, 10000);
}

/* ---------- значок: зелёная галочка у вкладки, чьё видео уже на полке (Виктор, 13.12.2026) ----------
   Галочка своя у каждой вкладки (setBadgeText с tabId): переключили вкладку — значок показывает её состояние.
   Пока на значке ход загрузки или её итог, галочки вкладок убраны — виден общий значок. */
let queueBadge = false;
function setQueueBadge(on) { if (queueBadge !== on) { queueBadge = on; refreshTabBadges(); } }
async function tabBadge(tab) {
  if (!tab || tab.id == null || tab.id < 0) return;
  const a = browser.action, tabId = tab.id;
  try {
    const c = !queueBadge && tab.url ? links.classify(tab.url) : null;
    const key = c && c.kind === 'video' ? 'v:' + c.id : null;
    if (key && (await browser.storage.local.get(key))[key]) {
      await a.setBadgeText({ tabId, text: '✓' });
      await a.setBadgeBackgroundColor({ tabId, color: '#2ba640' });
      if (a.setBadgeTextColor) await a.setBadgeTextColor({ tabId, color: '#ffffff' });
    } else {
      // null — своё у вкладки убрать: она показывает общий значок (пустой или ход загрузки)
      await a.setBadgeText({ tabId, text: null });
      await a.setBadgeBackgroundColor({ tabId, color: null });
      if (a.setBadgeTextColor) await a.setBadgeTextColor({ tabId, color: null });
    }
  } catch { /* вкладку закрыли */ }
}
// все вкладки YouTube (адрес других вкладок без разрешения tabs не виден — у них галочки и не бывает)
async function refreshTabBadges() {
  try { for (const tab of await browser.tabs.query({ url: '*://www.youtube.com/*' })) tabBadge(tab); } catch { /* нет доступа к youtube.com */ }
}
let tabBadgeTimer = null;
const refreshTabBadgesSoon = () => { clearTimeout(tabBadgeTimer); tabBadgeTimer = setTimeout(refreshTabBadges, 300); };
// переход внутри YouTube меняет адрес без перезагрузки — onUpdated с url; ушли с YouTube — адреса нет, галочка снимается.
// Без фильтра properties: с фильтром ['url', 'status'] (Firefox 162, 13.12.2026) галочка при переходе во вкладке не обновлялась
browser.tabs.onUpdated.addListener((tabId, info, tab) => { if (info.url || info.status === 'complete') tabBadge(tab); });
browser.tabs.onActivated.addListener(({ tabId }) => { browser.tabs.get(tabId).then(tabBadge, () => {}); });
// видео добавили, удалили, вернули из корзины — у открытых вкладок галочка появляется или пропадает
browser.storage.onChanged.addListener((ch, area) => { if (area === 'local' && Object.keys(ch).some(k => k.startsWith('v:'))) refreshTabBadgesSoon(); });

/* ---------- полка — вкладкой: уже открытая вкладка полки выходит вперёд, иначе открывается новая ---------- */
async function openShelf() {
  const base = browser.runtime.getURL('library/library.html');
  const ctx = (await browser.runtime.getContexts({ contextTypes: ['TAB'] })).find(c => (c.documentUrl || '').startsWith(base) && c.tabId >= 0);
  if (ctx) {
    try {
      const tab = await browser.tabs.update(ctx.tabId, { active: true });
      await browser.windows.update(tab.windowId, { focused: true });
      return true;
    } catch { /* вкладку только что закрыли */ }
  }
  await browser.tabs.create({ url: base, active: true });
  return true;
}

/* ---------- полоски с YouTube: только для видео с полки ---------- */
async function onSeen(items, source = 'youtube') {
  if (!Array.isArray(items) || !items.length) return;
  const got = await browser.storage.local.get(items.map(i => 'v:' + i.id));
  if (!Object.keys(got).length) return;
  const db = store.emptyDb();
  for (const k in got) db.videos[k.slice(2)] = got[k];
  const { set } = store.seenPatch(db, items, source);
  if (Object.keys(set).length) await browser.storage.local.set(set);
}

/* ---------- сообщения ---------- */
const fromExtension = sender => !sender.tab || (sender.url || '').startsWith(browser.runtime.getURL(''));
browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || !msg.type) return;
  switch (msg.type) {
    case 'add': return fromExtension(sender) ? addJobs(msg) : undefined;
    case 'stopQueue': return stopQueue();
    case 'clearQueue': return clearQueue();
    case 'openShelf': return openShelf();
    case 'collectProgress':
      // фоновую вкладку Firefox почти не отрисовывает — YouTube не видит низ списка и не грузит продолжение;
      // warmup заставляет её рисоваться, не показывая (вкладка остаётся фоновой)
      if (sender.tab && !sender.tab.active) browser.tabs.warmup(sender.tab.id).catch(() => {});
      { const w = waiters.get(msg.jobId); if (w) w.pulse = Date.now(); }
      updateJob(msg.jobId, { found: msg.found });
      return;
    case 'collected': { const w = waiters.get(msg.jobId); if (w) { waiters.delete(msg.jobId); w.resolve(msg); } return; }
    case 'seen': onSeen(msg.items); return;
    case 'watchProgress': onSeen([{ id: msg.id, percent: msg.percent }], 'watch'); return;
  }
});

browser.runtime.onInstalled.addListener(() => store.init());

// фоновую страницу выгрузили посреди задачи — продолжить с неё заново (слияние повторяемо)
(async () => {
  const q = await getQueue();
  if (!q || q.finishedAt) { refreshTabBadges(); return; }
  await withQueue(async q2 => { if (!q2) return; for (const j of q2.jobs) if (j.state === 'run') j.state = 'wait'; await saveQueue(q2); });
  run();
})();
