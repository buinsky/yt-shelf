/* Окно кнопки на панели: добавить открытый канал / плейлист / видео или список ссылок — с тегами.
   Загрузку ведёт background: окно можно закрыть. Макет — docs/макет/кнопка.html. */
'use strict';
const { util, links, store, ic, logo, PALETTE } = YTS;
const t = util.t, esc = util.esc;
const $ = s => document.querySelector(s);

// queue — очередь загрузки (идёт или только что закончилась); jobs — показать её целиком вместо формы (сразу после «Добавить»
// в этом окне или по «Подробнее»); last — итог загрузки, закончившейся до открытия окна: строка над формой (Виктор, 13.12.2026:
// окно, открытое снова после добавления, — сразу форма, без «Добавить ещё»)
// pls — плейлисты открытой страницы («Плейлисты» библиотеки YouTube, вкладка «Плейлисты» канала): {loading, items, more, failed};
// plSel — отмеченные в списке (id плейлистов); tabYT — во вкладке YouTube (её можно перевести на «Плейлисты», 14.12.2026)
const S = { tab: 'page', page: { kind: null }, tabId: null, tabYT: false, db: store.emptyDb(), picked: new Set(), tabs: new Set(['videos']), list: '', queue: null, jobs: false, last: null, newTag: false, perm: true,
  pls: null, plSel: new Set() };

/* ---------- данные ---------- */
async function detectPage(tab) {
  const c = tab && tab.url ? links.classify(tab.url) || (links.isPlaylistsFeed(tab.url) ? { kind: 'playlists', url: tab.url } : null) : null;
  if (!c) return { kind: null };
  // страница ещё грузится — content script появится позже: несколько попыток за ~4 с
  let info = null;
  for (let i = 0; i < 14 && !info; i++) {
    try { info = await browser.tabs.sendMessage(tab.id, { type: 'whatPage' }); } catch { info = null; }
    if (!info) await util.sleep(300);
  }
  const tabTitle = (tab.title || '').replace(/\s*-\s*YouTube\s*$/, '');
  const p = { ...c, tabTitle: /^(https?:\/\/|www\.|youtube\.com\/)/.test(tabTitle) ? '' : tabTitle };
  if (info && info.kind === c.kind) {
    if (info.title) p.title = info.title;
    if (info.channelName) p.channelName = info.channelName;
    if (info.channelHandle) p.channelHandle = info.channelHandle;
    if (info.channelId) p.channelId = info.channelId;
    if (info.handle) p.handle = info.handle;
    if (c.kind === 'video' && info.playlist && info.playlist.playlistId) p.playlist = info.playlist;
    // открытое видео: данные со страницы — background не нужно загружать её заново
    if (c.kind === 'video' && info.videoId === c.id && info.title) {
      p.meta = { title: info.title, channelName: info.channelName || '', channelHandle: info.channelHandle || null, channelId: info.channelId || null,
        lengthSeconds: info.lengthSeconds || null, viewCount: info.viewCount ?? null, publishDate: info.publishDate || null };
    }
  }
  p.title = p.title || p.tabTitle || p.id;
  return p;
}
function shelfSource() {
  const p = S.page;
  if (p.kind === 'channel') return store.findSource(S.db, { kind: 'channel', channelId: p.channelId, handle: p.handle });
  if (p.kind === 'playlist') return store.findSource(S.db, { kind: 'playlist', playlistId: p.playlistId || p.id });
  return null;
}
// вкладки канала для загрузки (13.12.2026): запомненные у источника; открыта вкладка Shorts или «Трансляции» — и она
function initTabs() {
  const p = S.page, src = p.kind === 'channel' ? shelfSource() : null;
  const tabs = new Set(src && src.tabs && src.tabs.length ? src.tabs : ['videos']);
  if (p.tab === 'shorts' || p.tab === 'streams') tabs.add(p.tab);
  S.tabs = tabs;
}
function tabChips() {
  return `<div class="lbl">${esc(t('channelTabsLabel'))}</div><div class="chips">` + links.TABS.map(tab =>
    `<button class="chip ${S.tabs.has(tab) ? 'on' : ''}" style="--c:#3ea6ff" data-ctab="${tab}">${S.tabs.has(tab) ? ic('check', 'xs') : ''}${esc(tab === 'videos' ? t('typeVideos') : tab === 'shorts' ? t('typeShorts') : t('typeLive'))}</button>`).join('') + `</div>`;
}
const countIn = sid => Object.values(S.db.videos).filter(v => (v.sources || []).includes(sid)).length;

/* ---------- плейлисты страницы: выбрать, какие положить на полку (Виктор, 14.12.2026: «добавить избранные плейлисты;
   я уже мог добавлять какой-либо плейлист и забыть об этом») ---------- */
// «Смотреть позже», «Понравившиеся», «Понравившаяся музыка» сразу не отмечены: в них обычно сотни видео
const SYSTEM_PL = /^(WL|LL|LM)$/;
const plSource = x => store.findSource(S.db, { kind: 'playlist', playlistId: x.playlistId });
// плейлист уже ждёт в очереди загрузки (добавили только что)
const plQueued = x => !!(S.queue && S.queue.jobs.some(j => j.kind === 'playlist' && (j.playlistId || j.ref) === x.playlistId && (j.state === 'wait' || j.state === 'run')));
const plKnown = x => !!plSource(x) || plQueued(x);
// канал открыт на вкладке «Плейлисты» — его плейлисты тоже можно выбрать
const channelPlaylistsTab = p => p.kind === 'channel' && p.tab === 'playlists' && !p.fromVideo;
async function loadPlaylists() {
  S.pls = { loading: true, items: [], more: false };
  render();
  let res = null;
  try { res = await browser.tabs.sendMessage(S.tabId, { type: 'listPlaylists' }); } catch { res = null; }
  const items = (res && Array.isArray(res.items) ? res.items : []).filter(x => x && x.playlistId);
  S.pls = { loading: false, items, more: !!(res && res.more), failed: !res };
  // сразу отмечены новые; уже лежащие на полке — нет (отметить — значит проверить в них новые видео)
  S.plSel = new Set(items.filter(x => !plKnown(x) && !SYSTEM_PL.test(x.playlistId)).map(x => x.playlistId));
  render();
}
function plRow(x) {
  const src = plSource(x), sel = S.plSel.has(x.playlistId);
  const n = x.count != null ? (x.course ? util.tn('nLessons', x.count) : util.tn('nVideos', x.count)) : '';
  const meta = [x.owner, n].filter(Boolean).join(' · ');
  let st = '';
  if (src) {
    const when = src.importedAt ? new Date(src.importedAt).toLocaleDateString(util.locale()) : '—';
    // на полке переименован — показать, под каким именем его искать
    const as = src.name && src.name !== x.title ? ' · ' + t('plOnShelfAs', src.name) : '';
    st = `<span class="on">✓ ${esc(t('onShelfCount', countIn(src.id), when) + as)}</span>`;
  } else if (plQueued(x)) st = `<span class="on q">${esc(t('jobWait'))}</span>`;
  const img = x.thumbId ? `<img src="https://i.ytimg.com/vi/${esc(x.thumbId)}/mqdefault.jpg" alt="">` : `<span class="noimg">${ic('playlist', 'xs')}</span>`;
  return `<button class="plr ${sel ? 'sel' : ''}" data-pl="${esc(x.playlistId)}" role="checkbox" aria-checked="${sel}"><span class="cb">${sel ? ic('check', 'xs') : ''}</span>${img}`
    + `<span class="b"><span class="n" title="${esc(x.title)}">${esc(x.title || x.playlistId)}</span>${meta ? `<span class="m">${esc(meta)}</span>` : ''}${st}</span></button>`;
}
function playlistsTab() {
  const p = S.page, L = S.pls;
  const back = p.back ? `<button class="link2 back" data-act="plBack">${esc(t('backToChannel'))}</button>` : '';
  const head = back + `<div class="src"><span class="ava pl">${ic('playlist')}</span><div><div class="t">${esc(p.back ? t('channelPlaylistsTitle', p.back.title) : t('plsFeedTitle'))}</div>`
    + `<div class="s">${esc(p.back ? t('playlistsWord') : t('plsFeedSub'))}</div></div></div>`;
  if (!L || L.loading) return head + `<div class="lbl"><span class="spin"></span>${esc(t('plsLoading'))}</div>`;
  if (!L.items.length) return head + `<div class="empty">${esc(p.back ? t('plsNoneChannel') : t('plsNone'))}</div>`;
  const fresh = L.items.filter(x => !plKnown(x)), known = L.items.filter(plKnown);
  const nSel = L.items.filter(x => S.plSel.has(x.playlistId)).length;
  const sysNote = fresh.some(x => SYSTEM_PL.test(x.playlistId)) ? `<p class="note">${esc(t('plsSystemNote'))}</p>` : '';
  return head
    + `<div class="plh"><span>${esc(t('plsSummary', L.items.length, fresh.length, known.length))}</span>`
    + (fresh.length ? `<button class="link2" data-act="plAll">${esc(t('plsSelNew'))}</button>` : '') + (nSel ? `<button class="link2" data-act="plNone">${esc(t('plsSelNone'))}</button>` : '') + `</div>`
    + `<div class="pls">` + (fresh.length ? (known.length ? `<div class="plsec">${esc(t('plsNewHead'))}</div>` : '') + fresh.map(plRow).join('') : '')
    + (known.length ? `<div class="plsec">${esc(t('plsOldHead'))}</div>` + known.map(plRow).join('') : '') + `</div>`
    + (L.more ? `<p class="note warnc">${esc(t('plsMore'))}</p>` : '') + sysNote + `<p class="note">${esc(t('plsNote'))}</p>`
    + `<div class="lbl">${esc(t('plsTags'))}</div>${tagChips()}`
    // список длинный — окно прокручивается целиком, кнопка «Добавить» прижата к низу окна
    + `<div class="plfoot"><button class="primary" data-act="addPlaylists" ${nSel ? '' : 'disabled'}>${esc(nSel ? t('addN', nSel) : t('addWord'))}</button></div>`;
}
// перейти на «Плейлисты» библиотеки YouTube: страница без канала, плейлиста и видео — в этой же вкладке (окно кнопки остаётся
// открытым и показывает список, когда страница загрузится); иначе — в новой вкладке (окно закроется, его открывают там снова)
async function openPlaylistsFeed() {
  const url = links.PLAYLISTS_FEED;
  if (S.tabId == null || !S.tabYT || S.page.kind) { await browser.tabs.create({ url }); window.close(); return; }
  await browser.tabs.update(S.tabId, { url });
  S.tab = 'page';
  S.page = { kind: 'playlists', url };
  S.pls = { loading: true, items: [], more: false };
  render();
  for (let i = 0; i < 90; i++) {
    await util.sleep(500);
    const tb = await browser.tabs.get(S.tabId).catch(() => null);
    if (!tb) return;
    if (tb.status === 'complete' && links.isPlaylistsFeed(tb.url || '')) { S.page = await detectPage(tb); break; }
  }
  if (S.page.kind === 'playlists') loadPlaylists();
  else render();
}
const showable = q => !!(q && q.jobs && q.jobs.length && (!q.finishedAt || Date.now() - Date.parse(q.finishedAt) < 10 * 60000));
const active = q => !!(q && q.jobs.some(j => j.state === 'run' || j.state === 'wait'));
const summary = q => ({ fresh: q.jobs.reduce((s, j) => s + (j.state === 'done' || j.state === 'stopped' ? (j.fresh || 0) : 0), 0), errors: q.jobs.filter(j => j.state === 'error') });

/* ---------- отрисовка ---------- */
function tagChips({ inherited = [], selected = S.picked } = {}) {
  let h = inherited.map(id => { const tg = S.db.tags[id]; return tg ? `<span class="chip inh" style="--c:${tg.color}" title="${esc(t('tagFromSource'))}">${esc(tg.name)}</span>` : ''; }).join('');
  h += store.orderedTags(S.db).filter(tg => !inherited.includes(tg.id)).map(tg =>
    `<button class="chip ${selected.has(tg.id) ? 'on' : ''}" style="--c:${tg.color}" data-t="${tg.id}">${selected.has(tg.id) ? ic('check', 'xs') : ''}${esc(tg.name)}</button>`).join('');
  h += S.newTag ? `<span class="chip add"><input id="newTag" placeholder="${esc(t('newTagPlaceholder'))}"></span>` : `<button class="chip add" data-act="newtag">${ic('plus', 'xs')}${esc(t('tagWord'))}</button>`;
  return `<div class="chips">${h}</div>`;
}

function pageTab() {
  const p = S.page;
  if (!p.kind) return `<div class="empty">${esc(t('noVideoHere'))}<br><button class="link2" data-tab="list">${esc(t('goToList'))}</button>`
    + `<br><button class="link2" data-act="openFeed">${ic('playlist', 'xs')}${esc(t('openPlaylistsFeed'))}</button></div>`;
  if (p.kind === 'playlists') return playlistsTab();
  if (p.kind === 'video') {
    const v = S.db.videos[p.id];
    const dv = !v && S.db.deleted[p.id]; // видео в корзине: добавить его явно — значит вернуть на полку
    // видео открыто внутри плейлиста — предложить весь плейлист (курс) отдельной кнопкой; плейлист уже на полке — так и сказать
    const pl = p.playlist;
    const plOn = pl && store.findSource(S.db, { kind: 'playlist', playlistId: pl.playlistId });
    const plTxt = plOn ? t('playlistOnShelfBtn', pl.title || plOn.name) : pl && pl.title ? t('addWholePlaylist', pl.title) : t('addPlaylist');
    const plBtn = pl ? `<button class="second" data-act="playlistOfVideo">${ic('playlist', 'xs')}<span>${esc(plTxt)}${pl.count && !plOn ? ' · ' + esc(util.tn('nVideos', pl.count)) : ''}</span></button>` : '';
    const ch = plBtn + (p.channelName ? `<button class="link2" data-act="channelOfVideo">${ic('channel', 'xs')}${esc(t('addWholeChannel', p.channelName))}</button>` : '');
    const head = `<div class="vid"><img src="https://i.ytimg.com/vi/${esc(p.id)}/mqdefault.jpg" alt=""><div><div class="t">${esc(v ? v.title : p.title)}</div>`
      + `<div class="s">${p.type === 'short' ? `<span class="vmark">${esc(t('shortMark'))}</span>` : ''}${esc(p.channelName || (v && v.channelName) || '')}${v && v.durationText ? ' · ' + esc(v.durationText) : ''}</div>`
      + (v ? `<div class="on">✓ ${esc(t('videoOnShelf'))}</div>` : dv ? `<div class="on del">${ic('del', 'xs')} ${esc(t('videoInTrash'))}</div>` : '') + `</div></div>`;
    if (v) {
      const inh = [...store.inheritedTags(S.db, v)];
      return head + `<div class="lbl">${esc(t('videoTagsLive'))}</div>${tagChips({ inherited: inh, selected: new Set(v.tags || []) })}` + ch;
    }
    return head + `<div class="lbl">${esc(t('tagsLabel'))}</div>${tagChips()}<button class="primary" data-act="addPage">${esc(dv ? t('restoreVideo') : t('addVideo'))}</button>` + ch;
  }
  const src = shelfSource();
  const ava = p.kind === 'channel'
    ? `<span class="ava">${esc((p.title || '?')[0].toUpperCase())}</span>`
    : `<span class="ava pl">${ic('playlist')}</span>`;
  const sub = p.kind === 'channel' ? t('channelSub', p.handle || p.channelId || p.id) : t('playlistSub');
  const onShelf = src ? `<div class="on">${esc(t('onShelfCount', countIn(src.id), src.importedAt ? new Date(src.importedAt).toLocaleDateString(util.locale()) : '—'))}</div>` : '';
  const lbl = src ? t('sourceTagsLabel') : p.kind === 'channel' ? t('tagsForChannel') : t('tagsForPlaylist');
  const btn = src ? t('refreshSource') : p.kind === 'channel' ? t('addChannel') : t('addPlaylist');
  return `<div class="src">${ava}<div><div class="t">${esc(p.title)}</div><div class="s">${esc(sub)}</div>${onShelf}</div></div>`
    + (p.kind === 'channel' ? tabChips() : '')
    + `<div class="lbl">${esc(lbl)}</div>${tagChips({ inherited: src ? src.tags || [] : [] })}`
    + `<button class="primary" data-act="addPage" ${p.kind === 'channel' && !S.tabs.size ? 'disabled' : ''}>${esc(btn)}</button>`
    + (channelPlaylistsTab(p) ? channelPlaylistsBtn() : '')
    + `<p class="note">${esc(p.fromVideo ? t('noteOpensTab') : t('noteScroll'))}</p>`;
}
// канал на вкладке «Плейлисты»: выбрать его плейлисты списком
function channelPlaylistsBtn() {
  const L = S.pls;
  if (L && !L.loading && !L.items.length) return '';
  const busy = !L || L.loading;
  return `<button class="second" data-act="pickPlaylists" ${busy ? 'disabled' : ''}>${busy ? '<span class="spin"></span>' : ic('playlist', 'xs')}<span>${esc(busy ? t('plsLoading') : t('pickChannelPlaylists', L.items.length))}</span></button>`;
}

function itemLabel(it) {
  if (it.kind === 'channel') {
    const s = store.findSource(S.db, { kind: 'channel', channelId: it.channelId, handle: it.handle });
    return { name: s ? s.name : it.id, st: s ? t('stUpdate') : t('stNewChannel') };
  }
  if (it.kind === 'playlist') {
    const s = store.findSource(S.db, { kind: 'playlist', playlistId: it.id });
    return { name: s ? s.name : t('playlistWord', it.id.length > 14 ? it.id.slice(0, 14) + '…' : it.id), st: s ? t('stUpdate') : t('stNewPlaylist') };
  }
  const v = S.db.videos[it.id];
  const dv = !v && S.db.deleted[it.id];
  return { name: v ? v.title : dv && dv.video && dv.video.title || (it.type === 'short' ? t('shortWord', it.id) : t('videoWord', it.id)), st: v ? t('stVideoOn') : dv ? t('stInTrash') : t('stNewVideo') };
}
function parsedHtml() {
  if (!S.list.trim()) return '';
  const { items, bad } = links.parse(S.list);
  const k = { channel: 'channel', playlist: 'playlist', video: 'video' };
  const by = { channel: 0, playlist: 0, video: 0 };
  const rows = items.map(it => {
    const l = itemLabel(it);
    by[it.kind]++;
    return `<div class="pr"><span class="k">${ic(k[it.kind], 'xs')}</span><span class="n" title="${esc(l.name)}">${esc(l.name)}</span><span class="st">${esc(l.st)}</span></div>`;
  }).join('');
  const parts = [by.channel && t('cntChannels', by.channel), by.playlist && t('cntPlaylists', by.playlist), by.video && t('cntVideos', by.video)].filter(Boolean).join(', ');
  return (rows ? `<div class="parsed">${rows}</div>` : '') + `<div class="sum">${esc(parts || t('nothingToAdd'))}${bad ? ' · ' + esc(t('badLines', bad)) : ''}</div>`;
}
const listItems = () => links.parse(S.list).items;
function listTab() {
  const n = listItems().length;
  return `<textarea id="links" placeholder="${esc(t('linksPlaceholder'))}" spellcheck="false">${esc(S.list)}</textarea>`
    + `<div id="parsedBox">${parsedHtml()}</div>`
    + `<div class="lbl">${esc(t('tagsForAll'))}</div>${tagChips()}`
    + `<button class="primary" id="addList" data-act="addList" ${n ? '' : 'disabled'}>${esc(n ? t('addN', n) : t('addWord'))}</button>`
    + `<p class="note">${esc(t('noteList'))}</p>`
    + `<button class="link2" data-act="openFeed">${ic('playlist', 'xs')}${esc(t('openPlaylistsFeed'))}</button>`;
}

function jobsView() {
  const q = S.queue;
  const kIc = { channel: 'channel', playlist: 'playlist', video: 'video' };
  const rows = q.jobs.map(j => {
    let st;
    if (j.state === 'wait') st = `<div class="st">${esc(t('jobWait'))}</div>`;
    else if (j.state === 'run') st = `<div class="st"><span class="spin"></span>${esc(j.kind === 'video' ? t('jobRunVideo') : t('jobRun', j.found || 0))}</div><div class="bar"><i></i></div>`;
    else if (j.state === 'error') st = `<div class="st err">${esc(t('jobError', j.error || ''))}</div>`;
    else {
      const txt = j.kind === 'video' ? (j.wasOn ? t('jobVideoWasOn') : t('jobVideoAdded')) : t('jobDone', j.found || 0, j.fresh || 0);
      st = `<div class="st ${j.state === 'stopped' ? '' : 'ok'}">${j.state === 'stopped' ? esc(t('jobStopped')) + (j.found ? ' · ' + esc(t('jobDone', j.found, j.fresh || 0)) : '') : '✓ ' + esc(txt)}</div>`;
    }
    return `<div class="job"><span class="k">${ic(kIc[j.kind] || 'video', 'xs')}</span><div class="b"><div class="n" title="${esc(j.name)}">${esc(j.name)}</div>${st}</div></div>`;
  }).join('');
  const isActive = active(q);
  const { fresh } = summary(q);
  const tags = [...new Set(q.jobs.flatMap(j => j.tags || []))].map(id => S.db.tags[id] && S.db.tags[id].name).filter(Boolean);
  return `<div class="lbl" style="margin-top:0">${esc(isActive ? t('queueRunning') : t('queueDone'))}${tags.length ? ' · ' + esc(t('withTags', tags.join(', '))) : ''}</div><div class="jobs">${rows}</div>`
    + (isActive ? '' : `<div class="done">${esc(t('queueSummary', fresh))}</div>`)
    + `<div class="row2">${isActive ? `<button class="pill" data-act="stop">${esc(t('stop'))}</button>` : ''}<button class="pill" data-act="more">${esc(t('addMore'))}</button>`
    + (isActive ? '' : `<button class="pill" data-act="shelf">${esc(t('openShelf'))}</button>`) + `</div>`
    + (isActive ? `<p class="note">${esc(t('noteCanClose'))}</p>` : '');
}
// строка над формой: идёт загрузка — ход и «Остановить»; закончилась — итог, его можно скрыть
function queueBar() {
  const q = S.queue;
  if (q && active(q)) {
    const run = q.jobs.find(j => j.state === 'run'), waiting = q.jobs.filter(j => j.state === 'wait').length;
    const txt = (run ? t('qstatRun', run.name, run.found || 0) : t('jobWait')) + (waiting ? ' · ' + t('qstatWaiting', waiting) : '');
    return `<div class="qbar"><span class="spin"></span><span class="qt" title="${esc(txt)}">${esc(txt)}</span>`
      + `<button class="link2" data-act="jobs">${esc(t('queueDetails'))}</button><button class="link2" data-act="stop">${esc(t('stop'))}</button></div>`;
  }
  const s = q ? summary(q) : S.last;
  if (!s) return '';
  const err = s.errors.length ? t('qstatErr', s.errors.length, s.errors[0].error || '') : '';
  return `<div class="qbar ${err ? 'err' : 'ok'}"><span class="qt" title="${esc(s.errors.map(j => j.name + ': ' + j.error).join('\n'))}">${esc(err || '✓ ' + t('queueSummary', s.fresh))}</span>`
    + `<button class="qx" data-act="hideq" title="${esc(t('hideTitle'))}">${ic('close', 'xs')}</button></div>`;
}

function render() {
  const head = `<div class="ph">${logo(24)}<span class="name">${esc(t('extShortName'))}</span><button class="pill" data-act="shelf">${ic('open', 'xs')}${esc(t('openShelf'))}</button></div>`;
  let body = S.perm ? '' : `<div class="warn"><span>${esc(t('needPermission'))}</span><button class="pill" data-act="perm">${esc(t('grant'))}</button></div>`;
  if (S.queue && S.jobs) body += jobsView();
  else body += queueBar() + `<div class="seg"><button data-tab="page" class="${S.tab === 'page' ? 'on' : ''}">${esc(t('tabPage'))}</button><button data-tab="list" class="${S.tab === 'list' ? 'on' : ''}">${esc(t('tabList'))}</button></div>`
    + (S.tab === 'page' ? pageTab() : listTab());
  const ta = $('#links');
  const keep = ta ? { focus: document.activeElement === ta, s: ta.selectionStart, e: ta.selectionEnd, top: ta.scrollTop, h: ta.style.height } : null;
  // список плейлистов перерисовывается при каждой отметке и при изменениях полки — прокрутку сохранить
  const pls = $('.pls'), plsTop = pls ? pls.scrollTop : 0, pinTop = $('#pin').scrollTop;
  $('#pin').innerHTML = head + body;
  if (pls && $('.pls')) { $('.pls').scrollTop = plsTop; $('#pin').scrollTop = pinTop; }
  const ta2 = $('#links');
  if (ta2 && keep) { ta2.style.height = keep.h; ta2.scrollTop = keep.top; if (keep.focus) { ta2.focus(); ta2.setSelectionRange(keep.s, keep.e); } }
  const nt = $('#newTag');
  if (nt) nt.focus();
}

/* ---------- действия ---------- */
async function addItems(items) {
  if (!items.length) return;
  const q = await browser.runtime.sendMessage({ type: 'add', items, tags: [...S.picked] });
  S.queue = q;
  S.jobs = true;
  S.last = null;
  S.picked.clear();
  S.plSel.clear();
  render();
}
function addPlaylists() {
  addItems((S.pls ? S.pls.items : []).filter(x => S.plSel.has(x.playlistId)).map(x => ({ ...links.playlist(x.playlistId), name: x.title || x.playlistId })));
}
function addPage() {
  const p = S.page;
  addItems([{ kind: p.kind, url: p.url, id: p.id, handle: p.handle || null, channelId: p.channelId || null, playlistId: p.playlistId || null,
    name: p.title, tabId: p.kind === 'video' || p.fromVideo ? null : S.tabId, page: p.kind === 'video' ? p.meta || null : null,
    ...(p.kind === 'channel' ? { tabs: links.TABS.filter(x => S.tabs.has(x)) } : {}), ...(p.type === 'short' ? { type: 'short' } : {}) }]);
}
function addList() {
  addItems(listItems().map(it => ({ ...it, name: itemLabel(it).name })));
}
async function toggleVideoTag(tagId) {
  const v = S.db.videos[S.page.id];
  if (!v) return;
  await store.apply((v.tags || []).includes(tagId) ? store.removeTag(S.db, [v.id], tagId) : store.addTag(S.db, [v.id], tagId));
}
async function createTag(name) {
  name = name.trim();
  S.newTag = false;
  if (!name) { render(); return; }
  let tg = store.tagByName(S.db, name);
  if (!tg) {
    const ch = store.createTag(S.db, name, PALETTE[Object.keys(S.db.tags).length % PALETTE.length]);
    await store.apply(ch);
    store.onChanged(S.db, Object.fromEntries(Object.entries(ch.set).map(([k, v]) => [k, { newValue: v }])));
    tg = S.db.tags[ch.id];
  }
  if (S.page.kind === 'video' && S.db.videos[S.page.id] && S.tab === 'page' && !(S.queue && S.jobs)) await toggleVideoTag(tg.id);
  else S.picked.add(tg.id);
  render();
}

$('#pin').addEventListener('click', async e => {
  const tagBtn = e.target.closest('[data-t]');
  if (tagBtn) {
    const id = tagBtn.dataset.t;
    if (S.page.kind === 'video' && S.db.videos[S.page.id] && S.tab === 'page') { await toggleVideoTag(id); return; }
    S.picked.has(id) ? S.picked.delete(id) : S.picked.add(id);
    render();
    return;
  }
  const ct = e.target.closest('[data-ctab]');
  if (ct) { const x = ct.dataset.ctab; S.tabs.has(x) ? S.tabs.delete(x) : S.tabs.add(x); render(); return; }
  const pr = e.target.closest('[data-pl]');
  if (pr) {
    const id = pr.dataset.pl;
    S.plSel.has(id) ? S.plSel.delete(id) : S.plSel.add(id);
    render();
    return;
  }
  const tab = e.target.closest('[data-tab]');
  if (tab) { S.tab = tab.dataset.tab; render(); return; }
  const a = e.target.closest('[data-act]');
  if (!a) return;
  switch (a.dataset.act) {
    case 'shelf': await browser.runtime.sendMessage({ type: 'openShelf' }); window.close(); break;
    case 'perm': {
      const ok = await browser.permissions.request({ origins: ['*://www.youtube.com/*'] });
      S.perm = ok; render(); break;
    }
    case 'newtag': S.newTag = true; render(); break;
    case 'addPage': addPage(); break;
    case 'addList': addList(); break;
    case 'addPlaylists': addPlaylists(); break;
    case 'openFeed': openPlaylistsFeed(); break;
    case 'plAll': for (const x of S.pls.items) if (!plKnown(x)) S.plSel.add(x.playlistId); render(); break;
    case 'plNone': S.plSel.clear(); render(); break;
    case 'pickPlaylists':
      S.page = { kind: 'playlists', url: S.page.url, back: S.page };
      S.picked.clear();
      render();
      break;
    case 'plBack': S.page = S.page.back; S.picked.clear(); render(); break;
    case 'stop': S.queue = await browser.runtime.sendMessage({ type: 'stopQueue' }); render(); break;
    case 'jobs': S.jobs = true; render(); break;
    // к форме: закончившуюся очередь убрать (её итог больше не нужен), идущая продолжается — над формой её ход
    case 'more': case 'hideq':
      S.jobs = false;
      S.last = null;
      if (!active(S.queue)) { S.queue = null; await browser.runtime.sendMessage({ type: 'clearQueue' }); }
      render();
      break;
    case 'channelOfVideo': {
      const p = S.page;
      const c = p.channelHandle ? links.channel({ handle: p.channelHandle }) : null;
      if (!c) break;
      S.page = { ...c, title: p.channelName, fromVideo: true };
      S.picked.clear();
      initTabs();
      render();
      break;
    }
    case 'playlistOfVideo': {
      const pl = S.page.playlist;
      if (!pl) break;
      S.page = { ...links.playlist(pl.playlistId), title: pl.title || pl.playlistId, fromVideo: true };
      S.picked.clear();
      render();
      break;
    }
  }
});
$('#pin').addEventListener('input', e => {
  if (e.target.id !== 'links') return;
  S.list = e.target.value;
  $('#parsedBox').innerHTML = parsedHtml();
  const n = listItems().length, b = $('#addList');
  b.disabled = !n;
  b.textContent = n ? t('addN', n) : t('addWord');
});
$('#pin').addEventListener('keydown', e => {
  if (e.target.id === 'newTag') {
    if (e.key === 'Enter') createTag(e.target.value);
    else if (e.key === 'Escape') { e.preventDefault(); S.newTag = false; render(); }
  } else if (e.target.id === 'links' && e.key === 'Enter' && e.ctrlKey) addList();
});
$('#pin').addEventListener('focusout', e => {
  if (e.target.id === 'newTag' && S.newTag) { const v = e.target.value; setTimeout(() => { if (S.newTag) createTag(v); }); }
});

/* ---------- запуск ---------- */
(async () => {
  document.documentElement.lang = util.locale();
  await store.init();
  S.db = await store.loadAll();
  S.perm = await browser.permissions.contains({ origins: ['*://www.youtube.com/*'] });
  const qs = new URLSearchParams(location.search);
  let tab = null;
  try { tab = qs.get('tabId') ? await browser.tabs.get(+qs.get('tabId')) : (await browser.tabs.query({ active: true, currentWindow: true }))[0]; } catch { tab = null; }
  S.tabId = tab ? tab.id : null;
  // адрес вкладки виден только у youtube.com (host_permissions): другую вкладку на «Плейлисты» не переводим
  S.tabYT = !!(tab && tab.url && links.isYouTube(tab.url));
  S.page = await detectPage(tab);
  if (!S.page.kind) S.tab = 'list';
  initTabs();
  // окно открыли снова: всегда форма. Идёт загрузка — её ход строкой над формой; закончилась недавно — итог строкой,
  // а сама очередь убирается (как по «Добавить ещё»), чтобы в следующий раз не показываться
  const q = (await browser.storage.session.get('queue')).queue || null;
  if (active(q)) S.queue = q;
  else if (showable(q)) { S.last = summary(q); browser.runtime.sendMessage({ type: 'clearQueue' }).catch(() => {}); }
  render();
  // «Плейлисты» библиотеки или вкладка «Плейлисты» канала — список плейлистов страницы (догружается в content script)
  if (S.page.kind === 'playlists' || channelPlaylistsTab(S.page)) loadPlaylists();
  browser.storage.onChanged.addListener((ch, area) => {
    if (area === 'session' && ch.queue) {
      const nq = ch.queue.newValue || null;
      if (S.queue || active(nq)) { S.queue = showable(nq) ? nq : null; render(); }
    } else if (area === 'local') {
      store.onChanged(S.db, ch);
      if (!S.newTag && (S.queue || S.tab === 'page')) render();
    }
  });
})();
