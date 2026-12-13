/* Окно полки: слева источники и теги, справа сетка видео. Что показывать — список в заголовке: «Все», «Неразобранное»
   или «Полка» (Виктор, 13.12.2026: вместо двух частей окна со сплиттером из 0.4.0; выбор запоминается).
   Корзина открывается на всё окно вместо сетки. Каждое действие пишется в журнал этой сессии Firefox (storage.session) —
   любое можно отменить, не только последнее. Данные — shared/store.js; окно перерисовывается по storage.onChanged. */
'use strict';
const { util, links, store, ic, logo, PALETTE } = YTS;
const t = util.t, esc = util.esc;
const $ = s => document.querySelector(s);

let db = store.emptyDb();
// части окна: main — видео полки (какие — state.show), trash — корзина (на всё окно вместо main)
const PANES = ['main', 'trash'];
const SHOWS = ['all', 'in', 'shelf'];
const newPane = () => ({ scope: 'all', inc: new Set(), exc: new Set(), untagged: false, hideWatched: false, sel: new Set(), last: null, vis: [] });
const P = { main: newPane(), trash: newPane() };
// view: main или trash; show: all — все видео, in — неразобранное, shelf — полка; card — что видно на карточке;
// sorts — порядок у каждого источника (ключ all — у «всех»); trashSort — порядок корзины.
// show, card и sorts хранятся в settings (storage.local), остальное — в адресе
// types — какие видео показывать: обычные, Shorts, трансляции (13.12.2026)
const state = { q: '', view: 'main', show: 'all', edit: null, card: { thumb: true, channel: true, stats: true }, types: { video: true, short: true, live: true }, sorts: {}, trashSort: 'deleted' };
const typeOf = v => (v && (v.type === 'short' || v.type === 'live') ? v.type : 'video');
// ссылка на видео: Shorts — в плеере Shorts
const vidUrl = id => links.videoUrl(id, typeOf(db.videos[id] || (db.deleted[id] && db.deleted[id].video)));
const paneEl = p => document.getElementById('pane-' + p);
const paneOf = node => { const el = node && (node.nodeType === 1 ? node : node.parentElement); const pn = el && el.closest('.pane'); return pn ? pn.dataset.pane : null; };
const activePane = () => (state.view === 'trash' ? 'trash' : 'main');
const selPane = () => PANES.find(p => P[p].sel.size) || null;
const clearSel = (except = null) => { for (const p of PANES) if (p !== except) P[p].sel.clear(); };

/* ---------- состояние окна в адресе: F5 его не сбрасывает ---------- */
const HP = { main: 'm', trash: 't' };
function readHash() {
  const h = new URLSearchParams(location.hash.slice(1));
  state.view = h.get('v') === 'trash' ? 'trash' : 'main';
  state.q = h.get('q') || '';
  state.trashSort = h.get('to') || 'deleted';
  for (const p of PANES) {
    const k = HP[p], s = P[p];
    s.scope = h.get(k + 's') || 'all';
    s.inc = new Set((h.get(k + 'i') || '').split(',').filter(Boolean));
    s.exc = new Set((h.get(k + 'x') || '').split(',').filter(Boolean));
    s.untagged = h.get(k + 'u') === '1';
    s.hideWatched = h.get(k + 'h') === '1';
  }
}
function writeHash() {
  const h = new URLSearchParams();
  if (state.view === 'trash') h.set('v', 'trash');
  if (state.q) h.set('q', state.q);
  if (state.trashSort !== 'deleted') h.set('to', state.trashSort);
  for (const p of PANES) {
    const k = HP[p], s = P[p];
    if (s.scope !== 'all') h.set(k + 's', s.scope);
    if (s.inc.size) h.set(k + 'i', [...s.inc].join(','));
    if (s.exc.size) h.set(k + 'x', [...s.exc].join(','));
    if (s.untagged) h.set(k + 'u', '1');
    if (s.hideWatched) h.set(k + 'h', '1');
  }
  history.replaceState(null, '', '#' + h.toString());
}

/* ---------- настройки окна (storage.local settings): что показывать, вид карточек, порядок источников ---------- */
function applySettings(s) {
  s = s || {};
  state.show = SHOWS.includes(s.show) ? s.show : 'all';
  const c = s.card || {};
  state.card = { thumb: c.thumb !== false, channel: c.channel !== false, stats: c.stats !== false };
  const ty = s.types || {};
  state.types = { video: ty.video !== false, short: ty.short !== false, live: ty.live !== false };
  state.sorts = s.sorts && typeof s.sorts === 'object' ? { ...s.sorts } : {};
}
async function saveSettings(patch) {
  try {
    const { settings } = await browser.storage.local.get('settings');
    const s = { ...(settings || {}), ...patch };
    delete s.layout;   // раскладка двух частей окна (0.4.0) больше не нужна
    if (s.sorts) s.sorts = Object.fromEntries(Object.entries(s.sorts).filter(([k]) => k === 'all' || db.sources[k]));
    await browser.storage.local.set({ settings: s });
  } catch { /* настройка не сохранилась — не страшно */ }
}

/* ---------- журнал действий: storage.session «journal» — живёт до закрытия Firefox, новые записи в конце ----------
   Запись: {id, at, label, titles (до трёх названий видео), n, diff (store.changeDiff), undone, undoDiff}.
   «Отменить» возвращает только то, что сделало это действие (store.revertDiff), — сделанное позже не теряется;
   отменённое можно «Повторить». Ctrl+Z и «Вернуть» в подсказке — то же самое для последнего или своего действия. */
const JOURNAL_MAX = 200;
let journal = [];
async function loadJournal() {
  try { journal = (await browser.storage.session.get('journal')).journal || []; } catch { journal = []; }
}
async function saveJournal() {
  for (let i = 0; i < 5; i++) {
    try { await browser.storage.session.set({ journal }); return; } catch { journal = journal.slice(Math.ceil(journal.length / 2)); }   // не поместилось — отбросить старую половину
  }
}
const videoTitles = ids => ids.slice(0, 3).map(id => { const v = db.videos[id] || (db.deleted[id] && db.deleted[id].video); return (v && v.title) || id; });
// записать изменение и строку журнала; msg — подсказка внизу (и строка журнала, если нет label); ids — видео, чьи названия видны в журнале
async function act(ch, msg, { ids = [], label = '', toastUndo = true } = {}) {
  if (!ch) return null;
  const titles = videoTitles(ids);
  const u = await store.apply(ch);
  if (!u) { if (msg) toast(msg); return null; }
  await loadJournal();
  const e = { id: util.uid('a'), at: util.now(), label: label || msg || '', titles, n: ids.length, diff: store.changeDiff(ch, u), undone: false, undoDiff: null };
  journal.push(e);
  if (journal.length > JOURNAL_MAX) journal.splice(0, journal.length - JOURNAL_MAX);
  await saveJournal();
  renderJournal();
  if (msg) toast(msg, toastUndo ? e.id : null);
  return e.id;
}
// отменить строку журнала; redo — вернуть отменённое
async function undoEntry(id, redo = false) {
  await loadJournal();
  const e = journal.find(x => x.id === id);
  if (!e || e.undone !== redo) { renderJournal(); return; }
  const diff = redo ? e.undoDiff : e.diff;
  const ch = store.revertDiff(await browser.storage.local.get(store.diffKeys(diff)), diff);
  const u = await store.apply(ch);
  e.undone = !redo;
  e.undoDiff = redo ? null : (u ? store.changeDiff(ch, u) : []);
  await saveJournal();
  renderJournal();
  toast(redo ? t('redoneWhat', e.label) : t('undoneWhat', e.label));
}
async function undo() {
  await loadJournal();
  const e = [...journal].reverse().find(x => !x.undone);
  if (!e) { toast(t('nothingToUndo')); return; }
  await undoEntry(e.id);
}
const timeOf = iso => new Date(iso).toLocaleTimeString(util.locale(), { hour: '2-digit', minute: '2-digit' });
function renderJournal() {
  $('#journalCnt').textContent = journal.length || '';
  const el = $('#jlist');
  if (!el) return;
  if (!journal.length) { el.innerHTML = `<div class="jempty">${esc(t('journalEmpty'))}</div>`; return; }
  el.innerHTML = [...journal].reverse().map(e => {
    const more = e.n > e.titles.length ? ' ' + t('andMore', e.n - e.titles.length) : '';
    const titles = e.titles.length ? `<div class="jt" title="${esc(e.titles.join('\n'))}">${esc(e.titles.map(x => `«${x}»`).join(', ') + more)}</div>` : '';
    const btn = e.undone
      ? `<span class="jst">${esc(t('undoneMark'))}</span><button class="pill" data-j="${e.id}" data-redo="1">${esc(t('redo'))}</button>`
      : `<button class="pill" data-j="${e.id}">${esc(t('undoAction'))}</button>`;
    return `<div class="jrow${e.undone ? ' off' : ''}"><span class="jtime">${esc(timeOf(e.at))}</span><div class="jmain"><div class="jl">${esc(e.label)}</div>${titles}</div><div class="jact">${btn}</div></div>`;
  }).join('');
}
function openJournal() {
  openModal(`<h2>${esc(t('journalTitle'))}</h2><p class="note jnote">${esc(t('journalNote'))}</p><div class="jlist" id="jlist"></div>
    <div class="btns"><button class="pill primary" data-m="cancel">${esc(t('close'))}</button></div>`, dlg => {
    renderJournal();
    dlg.addEventListener('click', e => {
      const b = e.target.closest('[data-j]');
      if (b) { undoEntry(b.dataset.j, b.dataset.redo === '1'); return; }
      if (e.target.closest('[data-m]')) closeModal();
    });
  }, 'wide');
}

/* ---------- отбор и сортировка ---------- */
const tagName = id => (db.tags[id] ? db.tags[id].name : '');
// корзина: удалённые видео (ключи d:) — их не возвращает повторная загрузка канала или плейлиста
const trashList = () => Object.entries(db.deleted).map(([id, d]) => ({ title: '', tags: [], sources: [], ...(d && d.video), id, deletedAt: d && d.at }));
// все видео части, без отбора: в main — все, неразобранные или с полки (state.show)
function baseList(p) {
  const ty = state.types, byType = v => ty[typeOf(v)];
  if (p === 'trash') return trashList().filter(byType);
  const vs = Object.values(db.videos).filter(byType);
  return state.show === 'all' ? vs : vs.filter(v => store.isUnsorted(v) === (state.show === 'in'));
}
// дата публикации; неизвестна (Shorts с вкладки канала) — 0: такие видео в конце и при «сначала новые», и при «сначала старые»
const dt = v => Date.parse(store.videoDate(v)) || 0;
const SORTS = {
  new: (a, b) => dt(b) - dt(a) || (a.order ?? 1e9) - (b.order ?? 1e9),
  old: (a, b) => (dt(a) || 9e15) - (dt(b) || 9e15) || (dt(a) ? (b.order ?? -1) - (a.order ?? -1) : (a.order ?? 1e9) - (b.order ?? 1e9)),
  added: (a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''),
  // числа в названии — по значению: «Урок 2» раньше «Урок 10»
  title: (a, b) => (a.title || '').localeCompare(b.title || '', util.locale(), { numeric: true }),
  short: (a, b) => (a.durationSec ?? 1e9) - (b.durationSec ?? 1e9),
  long: (a, b) => (b.durationSec ?? -1) - (a.durationSec ?? -1),
  deleted: (a, b) => (b.deletedAt || '').localeCompare(a.deletedAt || ''),
};
// «как в плейлисте» / «как на канале» — место видео в выбранном источнике (v.orders); у своего плейлиста — его порядок
const posSource = () => { const s = db.sources[P.main.scope]; return s && s.kind !== 'videos' ? s : null; };
// выбран свой плейлист — его можно переставлять перетаскиванием (в порядке «как в плейлисте»)
const ownList = () => { const s = db.sources[P.main.scope]; return state.view === 'main' && s && s.kind === 'list' ? s : null; };
const reorderable = () => !!ownList() && sortOf('main') === 'pos';
// у каждого источника свой порядок; плейлист (и свой) по умолчанию — как в плейлисте (Виктор, 13.12.2026), остальное — сначала новые
const defaultSort = scope => (db.sources[scope] && ['playlist', 'list'].includes(db.sources[scope].kind) ? 'pos' : 'new');
function sortOf(p) {
  if (p === 'trash') return SORTS[state.trashSort] ? state.trashSort : 'deleted';
  const v = state.sorts[P.main.scope] || defaultSort(P.main.scope);
  if (v === 'pos') return posSource() ? 'pos' : 'new';
  return SORTS[v] && v !== 'deleted' ? v : 'new';
}
function comparator(p) {
  const k = sortOf(p);
  if (k !== 'pos') return SORTS[k];
  const sid = P.main.scope, at = v => (v.orders && v.orders[sid] != null ? v.orders[sid] : 1e9);
  return (a, b) => at(a) - at(b) || SORTS.new(a, b);
}
function setSort(p, val) {
  if (p === 'trash') { state.trashSort = val; renderGrid(p); writeHash(); return; }
  const sc = P.main.scope;
  if (val === defaultSort(sc)) delete state.sorts[sc]; else state.sorts[sc] = val;
  renderGrid(p);
  saveSettings({ sorts: state.sorts });
}
// отбор части: источник → «без тегов» → теги «И» и «НЕ» (свои + теги источников) → «скрыть просмотренные» → поиск → порядок
function visible(p) {
  const s = P[p];
  let vs = baseList(p);
  if (s.scope !== 'all') vs = vs.filter(v => (v.sources || []).includes(s.scope));
  if (s.untagged) vs = vs.filter(v => !store.allTags(db, v).size);
  if (s.inc.size || s.exc.size) vs = vs.filter(v => {
    const tg = store.allTags(db, v);
    for (const x of s.inc) if (!tg.has(x)) return false;
    for (const x of s.exc) if (tg.has(x)) return false;
    return true;
  });
  if (s.hideWatched) vs = vs.filter(v => !(v.progress >= 90));
  const q = util.norm(state.q.trim());
  if (q) {
    const words = q.split(/\s+/);
    vs = vs.filter(v => {
      const hay = util.norm([v.title, v.channelName, ...[...store.allTags(db, v)].map(tagName)].join(' '));
      return words.every(w => hay.includes(w));
    });
  }
  return vs.sort(comparator(p));
}
const hasFilters = p => { const s = P[p]; return s.scope !== 'all' || s.untagged || s.inc.size > 0 || s.exc.size > 0 || !!state.q.trim(); };

/* ---------- отрисовка ---------- */
const SHOW_IC = { all: 'grid', in: 'inbox', shelf: 'shelf' };
const showLabel = s => (s === 'in' ? t('unsorted') : s === 'shelf' ? t('shelfPane') : t('showAll'));
const allLabel = p => (p === 'trash' ? t('allTrash') : state.show === 'in' ? t('allUnsorted') : state.show === 'shelf' ? t('allShelf') : t('allVideos'));
const allIc = p => (p === 'trash' ? 'del' : SHOW_IC[state.show]);
// каркас части: заголовок во всю ширину (что показывать, отбор, порядок, вид карточек) и под ним — левая колонка и сетка
function paneHtml(p) {
  const trash = p === 'trash';
  return `<div class="pane-h">`
    + (trash ? `<div class="ptitle">${ic('del', 's')}<span>${esc(t('trash'))}</span><span class="ptotal"></span></div>`
      : `<button class="viewbtn" data-show-menu title="${esc(t('showTitle'))}"><span class="vic"></span><span class="vlabel"></span><span class="ptotal"></span>${ic('chevron', 's')}</button>`)
    + `<div class="chips"></div><span class="spacer"></span>`
    + `<div class="tools"><label class="tgl"><input type="checkbox" class="hideWatched"><span>${esc(t('hideWatched'))}</span></label>`
    + `<select class="sort" title="${esc(t('sortTitle'))}"></select>`
    + `<button class="iconbtn" data-card-menu title="${esc(t('cardViewTitle'))}">${ic('tune', 's')}</button>`
    + (trash ? `<button class="iconbtn" data-close-trash title="${esc(t('closeTrash'))}">${ic('close')}</button>` : '') + `</div></div>`
    + `<div class="pane-b"><aside class="side">`
    + `<section class="sec src"><div class="sec-h"><span class="t">${esc(t('sources'))}</span>`
    + (trash ? '' : `<button class="smallbtn" data-add-src title="${esc(t('addSourceTitle'))}">${ic('plus', 's')}</button>`)
    + `</div><div class="sec-b srcList"></div></section>`
    + `<section class="sec tags"><div class="sec-h" title="${esc(t('tagsHint'))}"><span class="t">${esc(t('tags'))}</span>`
    + `<button class="link" data-tag-reset hidden>${esc(t('reset'))}</button>`
    + `<button class="smallbtn" data-new-tag title="${esc(t('newTagTitle'))}">${ic('plus', 's')}</button></div>`
    + `<div class="sec-b tagList"></div></section>`
    + `</aside><div class="main">` + (trash ? `<div class="tnote">${esc(t('trashNote'))}</div>` : '')
    + `<div class="scroll"><div class="grid"></div></div></div></div>`;
}

const SRC_IC = { playlist: 'playlist', list: 'ownlist', videos: 'video' };
const srcColor = id => { let h = 0; for (const c of id) h = (h * 31 + c.charCodeAt(0)) >>> 0; return ['#8e24aa', '#ef6c00', '#00897b', '#3949ab', '#c2185b', '#6d4c41', '#00838f', '#7cb342'][h % 8]; };
// kind: own — свой тег видео, src — тег источника, inh — унаследованный, ro — только показать (корзина)
function chipHtml(tagId, kind, owner) {
  const tg = db.tags[tagId];
  if (!tg) return '';
  const x = kind === 'inh' || kind === 'ro' ? '' : `<button class="x" data-x="${kind}:${owner}:${tagId}" title="${esc(t('removeTag'))}">${ic('close', 'xs')}</button>`;
  const title = kind === 'inh' ? t('tagFromSource') : kind === 'src' ? t('sourceTag') : '';
  return `<span class="chip ${kind === 'inh' ? 'inh' : ''}" style="--c:${tg.color}"${title ? ` title="${esc(title)}"` : ''}><span class="cl">${esc(tg.name)}</span>${x}</span>`;
}

function renderSide(p) {
  const s = P[p], el = paneEl(p), base = baseList(p), trash = p === 'trash';
  const per = {}, tagCount = {};
  let untagged = 0;
  for (const v of base) {
    for (const sid of v.sources || []) per[sid] = (per[sid] || 0) + 1;
    const tg = store.allTags(db, v);
    if (!tg.size) untagged++;
    for (const id of tg) tagCount[id] = (tagCount[id] || 0) + 1;
  }
  const editing = (kind, id) => state.edit && state.edit.pane === p && state.edit.kind === kind && state.edit.id === id;
  let h = `<div class="row ${s.scope === 'all' ? 'on' : ''}" data-scope="all">${ic(allIc(p), 's')}<span class="nm">${esc(allLabel(p))}</span><span class="cnt">${base.length}</span></div>`;
  for (const src of store.orderedSources(db)) {
    const n = per[src.id] || 0;
    // источники видны все (их обновляют и настраивают здесь же); в «Полке» и корзине — только те, где есть видео
    if ((trash || state.show === 'shelf') && !n && s.scope !== src.id) continue;
    const ava = src.kind === 'channel'
      ? `<span class="ava" style="background:${srcColor(src.id)}">${esc((src.name || '?')[0].toUpperCase())}</span>`
      : `<span class="ava plain${src.kind === 'list' ? ' own' : ''}" ${src.kind === 'list' ? `title="${esc(t('ownListTitle'))}"` : ''}>${ic(SRC_IC[src.kind] || 'video', 's')}</span>`;
    const name = editing('source', src.id) ? `<input class="ren" value="${esc(src.name)}">` : `<span class="nm1" title="${esc(src.name)}">${esc(src.name || t('noName'))}</span>`;
    const chips = (src.tags || []).map(tid => chipHtml(tid, 'src', src.id)).join('');
    h += `<div class="row src ${s.scope === src.id ? 'on' : ''} ${n ? '' : 'zero'}" data-scope="${src.id}" data-kind="${src.kind}">${ava}<div class="nm">${name}${chips ? `<div class="schips">${chips}</div>` : ''}</div><span class="cnt">${n}</span></div>`;
  }
  if (!trash && !Object.keys(db.sources).length) h += `<div class="empty-note">${esc(t('noSourcesYet'))}</div>`;
  el.querySelector('.srcList').innerHTML = h;

  let th = '';
  for (const tg of store.orderedTags(db)) {
    const inc = s.inc.has(tg.id), exc = s.exc.has(tg.id), ed = editing('tag', tg.id);
    const name = ed ? `<input class="ren" value="${esc(tg.name)}">` : `<span class="nm">${esc(tg.name)}</span>`;
    th += `<div class="row tag ${inc ? 'inc' : ''} ${exc ? 'exc' : ''}" data-tag="${tg.id}" draggable="${ed || trash ? 'false' : 'true'}" style="--c:${tg.color}" title="${esc(t('tagRowTitle'))}">`
      + `<span class="tdot"></span>${name}${exc ? `<span class="neg">${esc(t('notWord'))}</span>` : ''}${inc ? ic('check', 'xs') : ''}<span class="cnt">${tagCount[tg.id] || 0}</span></div>`;
  }
  if (untagged || s.untagged) th += `<div class="row untag ${s.untagged ? 'inc' : ''}" data-untagged title="${esc(t('untaggedTitle'))}"><span class="tdot"></span><span class="nm">${esc(t('untagged'))}</span>${s.untagged ? ic('check', 'xs') : ''}<span class="cnt">${untagged}</span></div>`;
  if (state.edit && state.edit.kind === 'newtag' && state.edit.pane === p) th += `<div class="row" style="--c:${nextColor()}"><span class="tdot"></span><input class="ren" placeholder="${esc(t('newTagPlaceholder'))}"></div>`;
  else if (!Object.keys(db.tags).length) th += `<div class="empty-note">${esc(t('noTagsYet'))}</div>`;
  el.querySelector('.tagList').innerHTML = th;
  el.querySelector('[data-tag-reset]').hidden = !(s.inc.size || s.exc.size || s.untagged);
}
const nextColor = () => PALETTE[Object.keys(db.tags).length % PALETTE.length];

function sortOptions(p) {
  const o = [];
  const ps = p === 'main' && posSource();
  if (ps) o.push(['pos', ps.kind === 'channel' ? t('sortChannel') : t('sortPlaylist')]);
  o.push(['new', t('sortNew')], ['old', t('sortOld')], ['added', t('sortAdded')], ['title', t('sortTitleAz')], ['short', t('sortShort')], ['long', t('sortLong')]);
  if (p === 'trash') o.push(['deleted', t('sortDeleted')]);
  return o;
}
function renderHead(p, n) {
  const s = P[p], el = paneEl(p);
  if (p === 'main') {
    const vb = el.querySelector('.viewbtn');
    if (vb.dataset.show !== state.show) { vb.dataset.show = state.show; vb.querySelector('.vic').innerHTML = ic(SHOW_IC[state.show], 's'); vb.querySelector('.vlabel').textContent = showLabel(state.show); }
  }
  el.querySelector('.ptotal').textContent = baseList(p).length;
  let h = '';
  const fchip = (inner, key, cls = '') => `<span class="fchip ${cls}">${inner}<button data-f="${key}" title="${esc(t('removeFilter'))}">${ic('close', 'xs')}</button></span>`;
  if (s.scope !== 'all') { const src = db.sources[s.scope]; h += fchip(esc(src ? src.name : ''), 'scope'); }
  if (s.untagged) h += fchip(esc(t('untagged')), 'untagged');
  s.inc.forEach(id => { const tg = db.tags[id]; if (tg) h += fchip(`<span class="tdot" style="--c:${tg.color}"></span>${esc(tg.name)}`, 'inc:' + id); });
  s.exc.forEach(id => { const tg = db.tags[id]; if (tg) h += fchip(esc(t('withoutTag', tg.name)), 'exc:' + id, 'exc'); });
  if (state.q.trim()) h += fchip(`«${esc(state.q.trim())}»`, 'q');
  if (h) h += `<span class="count">${esc(util.tn('nVideos', n))}</span><button class="link" data-f="all">${esc(t('resetAll'))}</button>`;
  el.querySelector('.chips').innerHTML = h;
  const sel = el.querySelector('.sort'), opts = sortOptions(p), key = opts.map(o => o[0] + o[1]).join('|');
  if (sel.dataset.k !== key) { sel.innerHTML = opts.map(([v, l]) => `<option value="${v}">${esc(l)}</option>`).join(''); sel.dataset.k = key; }
  sel.value = sortOf(p);
  el.querySelector('.hideWatched').checked = s.hideWatched;
}

// карточка; state.card — что на ней видно (Виктор, 13.12.2026): превью, канал, строка «просмотры · когда»
function cardHtml(v, p) {
  const trash = p === 'trash', o = state.card;
  const inh = store.inheritedTags(db, v);
  const own = (v.tags || []).filter(id => db.tags[id]);
  const chips = own.map(id => chipHtml(id, trash ? 'ro' : 'own', v.id)).join('') + [...inh].filter(id => !own.includes(id)).map(id => chipHtml(id, 'inh', v.id)).join('');
  const onShelf = !trash && !store.isUnsorted(v);
  // в «Всех» видно, какие видео уже на полке
  const mark = onShelf && state.show === 'all' ? `<span class="onshelf" title="${esc(t('onShelfTitle'))}">${ic('shelf', 'xs')}<span>${esc(t('onShelf'))}</span></span>` : '';
  const prog = v.progress > 0 ? `<div class="prog"><i style="width:${Math.min(100, v.progress)}%"></i></div>` : '';
  const chk = `<span class="chk" title="${esc(t('selectTitle'))}">${ic('check', 'xs')}</span>`;
  // «На полку» — у неразобранного видео, видна при наведении
  const move = !trash && !onShelf ? `<button class="tomove" data-move="${esc(v.id)}" title="${esc(t('toShelfTitle'))}">${ic('down', 'xs')}<span>${esc(t('toShelf'))}</span></button>` : '';
  const ty = typeOf(v);
  const vtype = ty === 'video' ? '' : `<span class="vtype ${ty}">${esc(ty === 'short' ? t('shortMark') : t('liveMark'))}</span>`;
  const line = [];
  if (!o.thumb && v.durationText) line.push(v.durationText);
  if (o.stats) line.push(...[util.viewsLabel(v.viewsText), util.relTime(store.videoDate(v))].filter(Boolean));
  let sub = '';
  if (o.channel && v.channelName) sub += `<div class="sub">${esc(v.channelName)}</div>`;
  if (line.length || (!o.thumb && (mark || vtype))) sub += `<div class="sub">${o.thumb ? '' : mark + vtype}${esc(line.join(' · '))}</div>`;
  if (trash && v.deletedAt) sub += `<div class="sub">${esc(t('deletedWhen', util.relTime(v.deletedAt)))}</div>`;
  const thumb = o.thumb
    ? `<div class="thumb"><img src="https://i.ytimg.com/vi/${esc(v.id)}/hq720.jpg" loading="lazy" draggable="false" alt="">`
      + (v.durationText ? `<span class="dur">${esc(v.durationText)}</span>` : '') + `${vtype}${prog}${chk}${move}${mark}</div>`
    : '';
  return `<div class="card${trash ? ' deleted' : ''}${o.thumb ? '' : ' nothumb'}" data-id="${esc(v.id)}" draggable="${trash ? 'false' : 'true'}">${thumb}`
    + `<div class="meta">${o.thumb ? '' : chk}<div class="txt"><div class="title" title="${esc(v.title)}">${esc(v.title || v.id)}</div>${sub}`
    + (chips ? `<div class="ctags">${chips}</div>` : '')
    + `</div><button class="more" data-more="${esc(v.id)}" title="${esc(t('actionsTitle'))}">${ic('more', 's')}</button></div>`
    + (o.thumb ? '' : prog + move) + `</div>`;
}
// превью: hq720 → mqdefault → заглушка (обработчик на весь документ: inline onerror в расширении запрещён CSP)
document.addEventListener('error', e => {
  const img = e.target;
  if (!(img instanceof HTMLImageElement) || !img.closest('.thumb')) return;
  if (!img.dataset.f) { img.dataset.f = '1'; img.src = img.src.replace('hq720', 'mqdefault'); }
  else { const d = document.createElement('div'); d.className = 'noimg'; img.replaceWith(d); }
}, true);

// только что переложенные видео подсвечиваются, число в заголовке «подпрыгивает»
let arrived = null;
function flash(ids) {
  if (!ids.length) return;
  arrived = { ids: new Set(ids), until: Date.now() + 1500 };
  const n = paneEl('main').querySelector('.ptotal');
  if (n) { n.classList.remove('bump'); void n.offsetWidth; n.classList.add('bump'); }
}

const cardCache = new Map();
function renderGrid(p) {
  const s = P[p], el = paneEl(p), g = el.querySelector('.grid');
  const vs = visible(p);
  s.vis = vs.map(v => v.id);
  const visSet = new Set(s.vis);
  s.sel = new Set([...s.sel].filter(id => visSet.has(id)));
  renderHead(p, vs.length);
  g.classList.toggle('selmode', s.sel.size > 0);
  g.classList.toggle('nothumb', !state.card.thumb);
  if (!vs.length) {
    const filtered = hasFilters(p), any = Object.keys(db.videos).length > 0;
    let msg, btn = '';
    if (p === 'trash') msg = Object.keys(db.deleted).length ? t('nothingFound') : t('trashEmpty');
    else if (filtered) msg = t('nothingFound');
    else if (!any) msg = t('emptyShelf');
    else msg = state.show === 'in' ? t('allSorted') : t('shelfEmpty');
    if (filtered) btn = `<button class="pill" data-f="all">${esc(t('resetFilters'))}</button>`;
    else if (p === 'main' && !any) btn = `<button class="pill primary" data-act="add">${esc(t('addWord'))}</button>`;
    g.innerHTML = `<div class="empty">${esc(msg)}${btn ? '<br>' + btn : ''}</div>`;
    return;
  }
  const fresh = p === 'main' && arrived && Date.now() < arrived.until ? arrived.ids : null;
  // карточки переиспользуются по id, чтобы превью не перезагружались при каждом щелчке
  const nodes = vs.map(v => {
    const html = cardHtml(v, p), key = p + ':' + v.id;
    let c = cardCache.get(key);
    if (!c || c.html !== html) {
      const tpl = document.createElement('template');
      tpl.innerHTML = html;
      c = { html, el: tpl.content.firstElementChild };
      cardCache.set(key, c);
    }
    c.el.classList.toggle('sel', s.sel.has(v.id));
    c.el.classList.toggle('arrived', !!(fresh && fresh.has(v.id)));
    c.el.classList.remove('drop', 'ins');
    return c.el;
  });
  g.replaceChildren(...nodes);
}
// панель выделения: «На полку» — если выделены неразобранные, «В неразобранное» — если с полки (в «Всех» бывают обе)
function renderSelbar() {
  const p = selPane(), b = $('#selbar');
  b.hidden = !p;
  if (!p) return;
  const vs = [...P[p].sel].map(id => db.videos[id]).filter(Boolean);
  const ol = p === 'main' && ownList();
  const show = { 'only-in': p === 'main' && vs.some(store.isUnsorted), 'only-shelf': p === 'main' && vs.some(v => !store.isUnsorted(v)), 'not-trash': p !== 'trash', 'only-trash': p === 'trash',
    'only-list': !!ol && vs.some(v => (v.sources || []).includes(ol.id)) };
  for (const [cls, on] of Object.entries(show)) for (const x of b.querySelectorAll('.' + cls)) x.hidden = !on;
  b.querySelector('.n').textContent = t('selectedN', P[p].sel.size);
}
function applyView() {
  const trash = state.view === 'trash';
  paneEl('trash').hidden = !trash;
  paneEl('main').hidden = trash;
  $('#trashBtn').classList.toggle('on', trash);
}
function validate() {
  for (const p of PANES) {
    const s = P[p];
    if (s.scope !== 'all' && !db.sources[s.scope]) s.scope = 'all';
    for (const id of [...s.inc, ...s.exc]) if (!db.tags[id]) { s.inc.delete(id); s.exc.delete(id); }
  }
  if (!SORTS[state.trashSort]) state.trashSort = 'deleted';
}
function render() {
  validate();
  applyView();
  const p = activePane();
  renderSide(p);
  renderGrid(p);
  $('#trashCnt').textContent = Object.keys(db.deleted).length;
  renderSelbar();
  writeHash();
  const ren = $('#panes input.ren');
  if (ren && document.activeElement !== ren) { ren.focus(); ren.select(); }
}
let renderQueued = false;
function scheduleRender() {
  if (renderQueued) return;
  renderQueued = true;
  setTimeout(() => { renderQueued = false; render(); }, 30);
}

/* ---------- что показывать, вид карточек ---------- */
function setShow(s) {
  if (state.show === s) return;
  state.show = s;
  clearSel();
  render();
  saveSettings({ show: s });
}
function showMenu(x, y) {
  openMenu(x, y, () => {
    const all = Object.values(db.videos), nIn = all.filter(store.isUnsorted).length;
    const cnt = { all: all.length, in: nIn, shelf: all.length - nIn };
    return SHOWS.map(s => ({ radio: true, ic: SHOW_IC[s], label: showLabel(s), cnt: cnt[s], check: state.show === s, act: () => setShow(s) }));
  });
}
function cardViewMenu(x, y) {
  const opts = [['thumb', t('cardThumb')], ['channel', t('cardChannel')], ['stats', t('cardStats')]];
  const types = [['video', t('typeVideos')], ['short', t('typeShorts')], ['live', t('typeLive')]];
  openMenu(x, y, () => {
    const all = state.view === 'trash' ? trashList() : Object.values(db.videos), cnt = { video: 0, short: 0, live: 0 };
    for (const v of all) cnt[typeOf(v)]++;
    return [{ header: t('cardShowHeader') }, ...opts.map(([k, label]) => ({ radio: true, label, check: state.card[k], keep: true, act: () => setCard(k, !state.card[k]) })),
      'sep', { header: t('typesHeader') }, ...types.map(([k, label]) => ({ radio: true, label, cnt: cnt[k], check: state.types[k], keep: true, act: () => setTypes(k, !state.types[k]) }))];
  });
}
function setTypes(k, val) {
  state.types = { ...state.types, [k]: val };
  render();
  return saveSettings({ types: state.types });
}
function setCard(k, val) {
  state.card = { ...state.card, [k]: val };
  render();
  return saveSettings({ card: state.card });
}

/* ---------- действия ---------- */
// ссылка YouTube — новой вкладкой справа от вкладки полки; background: true — не переключаясь (средняя кнопка мыши)
let shelfTab = null;
async function openUrl(url, { background = false } = {}) {
  if (!/^https:\/\/(www\.)?youtube\.com\//.test(url)) return;
  if (!shelfTab) shelfTab = await browser.tabs.getCurrent().catch(() => null);
  const cur = shelfTab && await browser.tabs.get(shelfTab.id).catch(() => null);
  await browser.tabs.create({ url, active: !background, ...(cur ? { windowId: cur.windowId, index: cur.index + 1, openerTabId: cur.id } : {}) });
}
const openVideo = (id, opt) => openUrl(vidUrl(id), opt);
async function copyLink(id) {
  try { await navigator.clipboard.writeText(vidUrl(id)); toast(t('linkCopied')); } catch { toast(vidUrl(id)); }
}
const lacking = (ids, tagId) => ids.filter(id => db.videos[id] && !(db.videos[id].tags || []).includes(tagId)).length;
// тег сам видео не перекладывает: неразобранное с тегом остаётся неразобранным
async function addTag(ids, tagId) {
  const n = lacking(ids, tagId);
  if (!n) { toast(t('tagAlreadyThere', tagName(tagId))); return; }
  await act(store.addTag(db, ids, tagId), t('tagAdded', tagName(tagId), n), { ids });
}
async function removeTag(ids, tagId) {
  await act(store.removeTag(db, ids, tagId), t('tagRemoved', tagName(tagId)), { ids });
}
// на полку (to = shelf) или обратно в неразобранное (to = in)
async function moveTo(ids, to) {
  const inbox = to === 'in';
  const moving = ids.filter(id => db.videos[id] && store.isUnsorted(db.videos[id]) !== inbox);
  if (!moving.length) return;
  for (const p of PANES) for (const id of moving) P[p].sel.delete(id);
  flash(moving);
  await act(store.setInbox(db, moving, inbox), inbox ? t('movedToInbox', moving.length) : t('movedToShelf', moving.length), { ids: moving });
}
/* свои плейлисты: «Создать плейлист» из выделенных (Виктор, 13.12.2026) — в порядке сетки; новый плейлист сразу открывается,
   его название можно ввести (по умолчанию — общий тег видео, иначе «Новый плейлист») */
const lists = () => store.orderedSources(db).filter(s => s.kind === 'list');
function listName(ids) {
  const vs = ids.map(id => db.videos[id]).filter(Boolean);
  const common = vs.length ? (vs[0].tags || []).filter(tg => db.tags[tg] && vs.every(v => (v.tags || []).includes(tg))) : [];
  return common.length === 1 ? tagName(common[0]) : t('newListName');
}
// теги, которые видны у всех этих видео (свои и от источников), — теги нового плейлиста: они видны под ним в «Источниках»
// (Виктор, 13.12.2026: «почему после создания своего плейлиста под ним не отображаются теги?»)
function commonTags(ids) {
  const sets = ids.map(id => db.videos[id]).filter(Boolean).map(v => store.allTags(db, v));
  return sets.length ? store.orderedTags(db).map(tg => tg.id).filter(id => sets.every(s => s.has(id))) : [];
}
// byGrid — в порядке сетки (выделенные видео); иначе — в порядке ids (из тега — по названию)
async function createListFrom(ids, name = listName(ids), { byGrid = true } = {}) {
  const vis = P.main.vis;
  ids = ids.filter(id => db.videos[id]);
  if (byGrid) ids.sort((a, b) => (vis.indexOf(a) + 1 || 1e9) - (vis.indexOf(b) + 1 || 1e9));
  if (!ids.length) return;
  const ch = store.createList(db, name, ids, commonTags(ids));
  clearSel();
  // новый плейлист — открыть целиком: без отбора по тегам и поиска
  const s = P.main;
  s.scope = ch.id; s.inc.clear(); s.exc.clear(); s.untagged = false;
  setQ('');
  state.edit = { kind: 'source', id: ch.id, pane: 'main' };
  await act(ch, t('listCreated', name, ids.length), { ids });
}
async function toList(listId, ids) {
  const s = db.sources[listId];
  const n = ids.filter(id => db.videos[id] && !(db.videos[id].sources || []).includes(listId)).length;
  if (!s || !n) { if (s) toast(t('listHasAll', s.name)); return; }
  await act(store.addToList(db, listId, ids), t('addedToList', s.name, n), { ids });
}
async function fromList(listId, ids) {
  const s = db.sources[listId];
  if (!s) return;
  for (const p of PANES) ids.forEach(id => P[p].sel.delete(id));
  await act(store.removeFromList(db, listId, ids), t('removedFromList', s.name, ids.length), { ids });
}
async function reorderList(ids, beforeId) {
  const s = ownList();
  if (!s || ids.includes(beforeId)) return;
  await act(store.moveInList(db, s.id, ids, beforeId || null), t('listReordered', s.name), { ids });
}
// пункты меню «Свои плейлисты»: создать из этих видео, положить в плейлист или убрать (галочка — все видео уже в нём)
function listMenuItems(ids) {
  const items = [{ ic: 'ownlist', label: ids.length > 1 ? t('createListN', ids.length) : t('createList'), act: () => createListFrom(ids) }];
  const ls = lists();
  if (ls.length) items.push({ header: t('ownLists') });
  for (const s of ls) {
    const all = ids.every(id => db.videos[id] && (db.videos[id].sources || []).includes(s.id));
    items.push({ radio: true, label: s.name || t('noName'), check: all, keep: true, act: () => (all ? fromList(s.id, ids) : toList(s.id, ids)) });
  }
  return items;
}
async function removeChip(key) {
  const [k, owner, tagId] = key.split(':');
  if (k === 'own') return removeTag([owner], tagId);
  const s = db.sources[owner];
  if (s) await act(store.updateSource(db, owner, { tags: (s.tags || []).filter(x => x !== tagId) }), t('sourceTagRemoved', tagName(tagId), s.name));
}
async function addSrcTag(sid, tagId) {
  const s = db.sources[sid];
  if (!s) return;
  if ((s.tags || []).includes(tagId)) { toast(t('sourceHasTag', s.name, tagName(tagId))); return; }
  const n = Object.values(db.videos).filter(v => (v.sources || []).includes(sid)).length;
  await act(store.updateSource(db, sid, { tags: [...(s.tags || []), tagId] }), t('sourceTagAdded', tagName(tagId), s.name, n));
}
async function deleteVideos(ids) {
  const msg = t('deletedN', ids.length);
  clearSel();
  await act(store.deleteVideos(db, ids), msg, { ids });
}
async function restoreVideos(ids) {
  const n = ids.filter(id => db.deleted[id]).length;
  clearSel();
  await act(store.restoreVideos(db, ids), t('restoredN', n), { ids });
}
const setProg = (ids, p) => act(store.setProgress(db, ids, p), p ? t('markedWatched') : t('progressReset'), { ids });
function toggleTag(p, id, alt) {
  const s = P[p];
  if (alt) { if (s.exc.has(id)) s.exc.delete(id); else { s.exc.add(id); s.inc.delete(id); } }
  else { if (s.inc.has(id)) s.inc.delete(id); else { s.inc.add(id); s.exc.delete(id); s.untagged = false; } }
  render();
}
function toggleUntagged(p) {
  const s = P[p];
  s.untagged = !s.untagged;
  if (s.untagged) s.inc.clear();
  render();
}
async function deleteTag(id) {
  const n = Object.values(db.videos).filter(v => store.allTags(db, v).has(id)).length;
  const name = tagName(id);
  await act(store.deleteTag(db, id), t('tagDeleted', name, n));
}
async function deleteSource(sid) {
  const s = db.sources[sid];
  const ch = store.deleteSource(db, sid);
  for (const p of PANES) if (P[p].scope === sid) P[p].scope = 'all';
  await act(ch, s.kind === 'list' ? t('listDeleted', s.name) : t('sourceDeleted', s.name, ch.gone, ch.stay));
}
async function commitEdit(val) {
  const ed = state.edit;
  if (!ed) return;
  state.edit = null;
  val = (val || '').trim();
  if (ed.kind === 'newtag') {
    if (val && !store.tagByName(db, val)) { await act(store.createTag(db, val, nextColor()), t('tagCreated', val), { toastUndo: false }); return; }
  } else if (ed.kind === 'tag') {
    const tg = db.tags[ed.id];
    if (tg && val && val !== tg.name) { await act(store.updateTag(db, ed.id, { name: val }), '', { label: t('logTagRenamed', tg.name, val) }); return; }
  } else if (ed.kind === 'source') {
    const s = db.sources[ed.id];
    if (s && val && val !== s.name) { await act(store.updateSource(db, ed.id, { name: val, renamed: true }), '', { label: t('logSourceRenamed', s.name, val) }); return; }
  }
  render();
}
function sourceItem(s) {
  if (s.kind === 'channel') {
    const c = s.handle ? links.channel({ handle: s.handle }) : s.channelId ? links.channel({ channelId: s.channelId }) : links.classify(s.url || '');
    return c && { ...c, channelId: s.channelId, handle: s.handle, name: s.name };
  }
  if (s.kind === 'playlist') return { ...links.playlist(s.playlistId), name: s.name };
  return null;
}
async function refreshSource(s) {
  const it = sourceItem(s);
  if (!it) return;
  await browser.runtime.sendMessage({ type: 'add', items: [it], tags: [] });
  toast(t('refreshStarted', s.name));
}
function openTrash(on) {
  state.view = on ? 'trash' : 'main';
  clearSel();
  closeMenu();
  render();
}

/* ---------- меню ---------- */
let menuBuild = null, menuPos = null;
function openMenu(x, y, build, opt = {}) { menuBuild = build; menuPos = { x, y, opt }; drawMenu(); }
function drawMenu() {
  const m = $('#menu'), items = menuBuild();
  m.innerHTML = items.map((it, i) => {
    if (it === 'sep') return '<div class="msep"></div>';
    if (it.header) return `<div class="mh">${esc(it.header)}</div>`;
    if (it.swatches) return `<div class="sw">${PALETTE.map(c => `<b data-i="${i}" data-c="${c}" style="background:${c}" class="${c === it.cur ? 'cur' : ''}"></b>`).join('')}</div>`;
    if (it.tag) return `<div class="mi" data-i="${i}"><span class="mcheck">${it.check ? ic('check', 's') : ''}</span><span class="tdot" style="--c:${it.tag.color}"></span>${esc(it.tag.name)}</div>`;
    if (it.radio) return `<div class="mi" data-i="${i}"><span class="mcheck">${it.check ? ic('check', 's') : ''}</span>${it.ic ? ic(it.ic, 's') : ''}${esc(it.label)}${it.cnt != null ? `<span class="mcnt">${it.cnt}</span>` : ''}</div>`;
    return `<div class="mi ${it.danger ? 'danger' : ''}" data-i="${i}">${it.ic ? ic(it.ic, 's') : '<span class="ic s"></span>'}${esc(it.label)}</div>`;
  }).join('');
  m._items = items;
  m.hidden = false;
  m.style.left = '0px'; m.style.top = '0px';
  const r = m.getBoundingClientRect();
  let { x, y, opt } = menuPos;
  if (opt.above) y -= r.height + 8;
  m.style.left = Math.max(8, Math.min(x, innerWidth - r.width - 8)) + 'px';
  m.style.top = Math.max(8, Math.min(y, innerHeight - r.height - 8)) + 'px';
}
function closeMenu() { $('#menu').hidden = true; menuBuild = null; }

function tagItems(ids, header) {
  const items = [{ header }];
  for (const tg of store.orderedTags(db)) {
    const has = ids.every(id => db.videos[id] && (db.videos[id].tags || []).includes(tg.id));
    items.push({ tag: tg, check: has, keep: true, act: () => has ? removeTag(ids, tg.id) : addTag(ids, tg.id) });
  }
  if (items.length === 1) items.push({ header: t('noTagsYet') });
  return items;
}
function cardMenu(p, id, x, y) {
  const s = P[p], ids = s.sel.has(id) ? [...s.sel] : [id];
  if (p === 'trash') return openMenu(x, y, () => {
    const one = ids.length === 1, items = [];
    if (!ids.some(i => db.deleted[i])) return [{ header: t('nothingFound') }];
    if (one) items.push({ ic: 'play', label: t('openOnYoutube'), act: () => openVideo(id) }, { ic: 'link', label: t('copyLink'), act: () => copyLink(id) }, 'sep');
    items.push({ ic: 'reset', label: one ? t('restoreToShelf') : t('restoreToShelfN', ids.length), act: () => restoreVideos(ids) });
    return items;
  });
  openMenu(x, y, () => {
    const vs = ids.map(i => db.videos[i]).filter(Boolean), one = ids.length === 1, items = [];
    if (!vs.length) return [{ header: t('nothingFound') }];
    if (one) items.push({ ic: 'play', label: t('openOnYoutube'), act: () => openVideo(id) }, { ic: 'link', label: t('copyLink'), act: () => copyLink(id) }, 'sep');
    items.push(...tagItems(ids, one ? t('ownTags') : t('ownTagsOfN', ids.length)), 'sep');
    items.push(...listMenuItems(ids));
    const ol = ownList();
    if (ol && vs.some(v => (v.sources || []).includes(ol.id))) items.push({ ic: 'close', label: t('removeFromList', ol.name), act: () => fromList(ol.id, ids) });
    items.push('sep');
    if (vs.some(store.isUnsorted)) items.push({ ic: 'down', label: t('toShelf'), act: () => moveTo(ids, 'shelf') });
    if (vs.some(v => !store.isUnsorted(v))) items.push({ ic: 'up', label: t('backToInbox'), act: () => moveTo(ids, 'in') });
    items.push({ ic: 'eye', label: t('markWatched'), act: () => setProg(ids, 100) }, { ic: 'reset', label: t('resetProgress'), act: () => setProg(ids, 0) }, 'sep');
    items.push({ ic: 'del', label: one ? t('deleteFromShelf') : t('deleteFromShelfN', ids.length), danger: true, act: () => deleteVideos(ids) });
    return items;
  });
}
function tagMenu(p, id, x, y) {
  openMenu(x, y, () => {
    const tg = db.tags[id], s = P[p];
    if (!tg) return [{ header: t('nothingFound') }];
    return [
      { ic: 'tag', label: t('onlyThisTag'), act: () => { s.inc = new Set([id]); s.exc.clear(); s.untagged = false; render(); } },
      { ic: 'close', label: s.exc.has(id) ? t('unexclude') : t('exclude'), act: () => toggleTag(p, id, true) },
      // все видео с этим тегом (своим или тегом источника) — в новый свой плейлист, по названию («Урок 1, 2, …»)
      ...(p === 'main' ? [{ ic: 'ownlist', label: t('listFromTag'), act: () => createListFrom(Object.values(db.videos).filter(v => store.allTags(db, v).has(id)).sort(SORTS.title).map(v => v.id), tg.name, { byGrid: false }) }] : []),
      'sep',
      { ic: 'edit', label: t('rename'), act: () => { state.edit = { kind: 'tag', id, pane: p }; render(); } },
      { header: t('color') }, { swatches: true, cur: tg.color, act: c => act(store.updateTag(db, id, { color: c }), '', { label: t('logTagColor', tg.name) }) },
      'sep',
      { ic: 'del', label: t('deleteTag'), danger: true, act: () => deleteTag(id) },
    ];
  });
}
function srcMenu(p, sid, x, y) {
  openMenu(x, y, () => {
    const s = db.sources[sid];
    if (!s) return [{ header: t('nothingFound') }];
    const items = [];
    if (s.kind === 'channel' || s.kind === 'playlist') {
      const it = sourceItem(s);
      items.push({ ic: 'refresh', label: t('refreshSource'), act: () => refreshSource(s) });
      if (it) items.push({ ic: 'open', label: t('openOnYoutube'), act: () => openUrl(s.kind === 'channel' ? it.url.replace(/\/videos$/, '') : it.url) });
      items.push('sep');
    }
    // канал: с каких вкладок загружать при обновлении — «Видео», Shorts, «Трансляции» (хотя бы одна)
    if (s.kind === 'channel') {
      const tabs = s.tabs && s.tabs.length ? s.tabs : ['videos'];
      items.push({ header: t('channelTabsLabel') });
      for (const [tab, label] of [['videos', t('typeVideos')], ['shorts', t('typeShorts')], ['streams', t('typeLive')]]) {
        const on = tabs.includes(tab);
        items.push({ radio: true, label, check: on, keep: true, act: () => {
          const next = links.TABS.filter(x => (x === tab ? !on : tabs.includes(x)));
          if (!next.length) return;
          act(store.updateSource(db, sid, { tabs: next }), '', { label: t('logSourceTabs', s.name, next.map(x => (x === 'videos' ? t('typeVideos') : x === 'shorts' ? t('typeShorts') : t('typeLive'))).join(', ')) });
        } });
      }
      items.push('sep');
    }
    items.push({ header: t('sourceTagsHeader') });
    for (const tg of store.orderedTags(db)) {
      const has = (s.tags || []).includes(tg.id);
      items.push({ tag: tg, check: has, keep: true, act: () => act(store.updateSource(db, sid, { tags: has ? s.tags.filter(z => z !== tg.id) : [...(s.tags || []), tg.id] }), '',
        { label: has ? t('sourceTagRemoved', tg.name, s.name) : t('logSourceTagAdded', tg.name, s.name) }) });
    }
    items.push('sep', { ic: 'edit', label: t('rename'), act: () => { state.edit = { kind: 'source', id: sid, pane: p }; render(); } });
    items.push({ ic: 'del', label: s.kind === 'list' ? t('deleteList') : t('deleteSource'), danger: true, act: () => deleteSource(sid) });
    return items;
  });
}

/* ---------- подсказка, окна ---------- */
let toastTm;
// undoId — строка журнала, которую отменяет «Вернуть»
function toast(msg, undoId) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(msg)}</span>${undoId ? `<button data-undo="${esc(undoId)}">${esc(t('undo'))}</button>` : ''}`;
  el.hidden = false;
  clearTimeout(toastTm);
  toastTm = setTimeout(() => { el.hidden = true; }, undoId ? 7000 : 5000);
}
function openModal(html, mount, cls = '') { const b = $('#modal'); b.innerHTML = `<div class="dlg ${cls}">${html}</div>`; b.hidden = false; if (mount) mount(b.firstElementChild); }
function closeModal() { const b = $('#modal'); b.hidden = true; b.innerHTML = ''; }

function openAdd(text = '') {
  const picked = new Set();
  openModal(`<h2>${esc(t('addTitle'))}</h2>
    <label for="addUrl">${esc(t('addLinksLabel'))}</label>
    <textarea id="addUrl" spellcheck="false" placeholder="${esc(t('linksPlaceholder'))}">${esc(text)}</textarea>
    <div class="kind" id="addKind"></div>
    <label>${esc(t('tagsForAllOpt'))}</label>
    <div class="tagpick" id="addTags"></div>
    <p class="note">${esc(t('addNote'))}</p>
    <div class="btns"><button class="pill" data-m="cancel">${esc(t('cancel'))}</button><button class="pill primary" data-m="ok">${esc(t('addWord'))}</button></div>`, dlg => {
    const inp = dlg.querySelector('#addUrl'), kind = dlg.querySelector('#addKind'), tags = dlg.querySelector('#addTags');
    const upd = () => {
      const { items, bad } = links.parse(inp.value);
      const c = k => items.filter(i => i.kind === k).length;
      const parts = [c('channel') && t('cntChannels', c('channel')), c('playlist') && t('cntPlaylists', c('playlist')), c('video') && t('cntVideos', c('video'))].filter(Boolean);
      kind.textContent = parts.join(', ') + (bad ? (parts.length ? ' · ' : '') + t('badLines', bad) : '');
      kind.classList.toggle('bad', !items.length && !!inp.value.trim());
    };
    const draw = () => { tags.innerHTML = store.orderedTags(db).map(tg => `<button class="chip ${picked.has(tg.id) ? 'on' : ''}" style="--c:${tg.color}" data-t="${tg.id}">${esc(tg.name)}</button>`).join('') || `<span class="note" style="margin:0">${esc(t('noTagsYet'))}</span>`; };
    inp.addEventListener('input', upd); upd(); draw();
    tags.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (!b) return; picked.has(b.dataset.t) ? picked.delete(b.dataset.t) : picked.add(b.dataset.t); draw(); });
    const submit = () => submitAdd(inp.value, [...picked]);
    dlg.addEventListener('click', e => { const m = e.target.closest('[data-m]'); if (!m) return; if (m.dataset.m === 'cancel') closeModal(); else submit(); });
    inp.addEventListener('keydown', e => { if (e.key === 'Enter' && e.ctrlKey) submit(); });
    inp.focus();
  });
}
async function submitAdd(text, tags) {
  const items = links.parse(text).items;
  if (!items.length) { toast(t('noLinks')); return; }
  closeModal();
  await browser.runtime.sendMessage({ type: 'add', items: items.map(i => ({ ...i, name: i.kind === 'video' ? (db.videos[i.id] ? db.videos[i.id].title : t('videoWord', i.id)) : i.id })), tags });
  toast(t('addStarted', items.length));
}
function openHelp() {
  const keys = [['Ctrl+F', 'keySearch'], ['Ctrl+A', 'keySelectAll'], ['Esc', 'keyEsc'], ['Delete', 'keyDelete'], ['Enter', 'keyEnter'], ['Ctrl+Z', 'keyUndo'], ['Ctrl+V', 'keyPaste']];
  openModal(`<h2>${esc(t('helpTitle'))}</h2>
    <ul><li>${esc(t('help1'))}</li><li>${esc(t('help2'))}</li><li>${esc(t('help3'))}</li><li>${esc(t('help4'))}</li><li>${esc(t('help5'))}</li><li>${esc(t('help6'))}</li><li>${esc(t('help7'))}</li><li>${esc(t('help8'))}</li></ul>
    <h3>${esc(t('keysTitle'))}</h3>
    <table class="keys">${keys.map(([k, d]) => `<tr><td>${k.split('+').map(x => `<kbd>${esc(x)}</kbd>`).join('+')}</td><td>${esc(t(d))}</td></tr>`).join('')}</table>
    <div class="btns"><button class="pill primary" data-m="cancel">${esc(t('ok'))}</button></div>`, dlg => {
    dlg.addEventListener('click', e => { if (e.target.closest('[data-m]')) closeModal(); });
  });
}
function exportShelf() {
  const blob = new Blob([JSON.stringify(store.exportData(db), null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `yt-shelf-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
  toast(t('exported', Object.keys(db.videos).length));
}
$('#importFile').addEventListener('change', async e => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  try {
    const ch = store.importData(db, JSON.parse(await f.text()));
    await act(ch, t('imported', ch.stats.vidNew, ch.stats.vidUpd, ch.stats.tagsNew, ch.stats.srcNew));
  } catch { toast(t('importBad')); }
});

/* ---------- ход загрузки (очередь в background) ---------- */
let qTimer = null;
function renderQueue(qu) {
  const el = $('#qstat');
  clearTimeout(qTimer);
  if (!qu || !qu.jobs || !qu.jobs.length) { el.hidden = true; return; }
  const run = qu.jobs.find(j => j.state === 'run');
  const waiting = qu.jobs.filter(j => j.state === 'wait').length;
  if (run || waiting) {
    el.innerHTML = `<span class="spin"></span>${esc(run ? t('qstatRun', run.name, run.found || 0) : t('jobWait'))}${waiting ? esc(' · ' + t('qstatWaiting', waiting)) : ''}`;
    el.hidden = false;
    return;
  }
  const fresh = qu.jobs.reduce((s, j) => s + (j.fresh || 0), 0);
  const err = qu.jobs.filter(j => j.state === 'error');
  el.textContent = err.length ? t('qstatErr', err.length, err[0].error || '') : '✓ ' + t('qstatDone', fresh);
  el.title = err.map(j => j.name + ': ' + j.error).join('\n');
  el.hidden = !qu.finishedAt || Date.now() - Date.parse(qu.finishedAt) > 60000;
  qTimer = setTimeout(() => { el.hidden = true; }, 15000);
}

/* ---------- события ---------- */
const q = $('#q');
const setQ = v => { state.q = v; q.value = v; $('#qClear').hidden = !v; };
function clearFilter(p, k) {
  const s = P[p];
  if (k === 'all') { s.scope = 'all'; s.inc.clear(); s.exc.clear(); s.untagged = false; setQ(''); }
  else if (k === 'scope') s.scope = 'all';
  else if (k === 'untagged') s.untagged = false;
  else if (k === 'q') setQ('');
  else { const [a, id] = k.split(':'); (a === 'inc' ? s.inc : s.exc).delete(id); }
  render();
}
function sideClick(p, e) {
  const s = P[p];
  const x = e.target.closest('[data-x]'); if (x) { removeChip(x.dataset.x); return; }
  if (e.target.closest('[data-add-src]')) { openAdd(); return; }
  if (e.target.closest('[data-new-tag]')) { state.edit = { kind: 'newtag', pane: p }; render(); return; }
  if (e.target.closest('[data-tag-reset]')) { s.inc.clear(); s.exc.clear(); s.untagged = false; render(); return; }
  const r = e.target.closest('[data-scope]'); if (r) { s.scope = r.dataset.scope; s.sel.clear(); render(); return; }
  if (e.target.closest('[data-untagged]')) { toggleUntagged(p); return; }
  const tg = e.target.closest('[data-tag]'); if (tg) toggleTag(p, tg.dataset.tag, e.altKey);
}
function gridClick(p, e) {
  const s = P[p];
  const f = e.target.closest('[data-f]'); if (f) { clearFilter(p, f.dataset.f); return; }
  if (e.target.closest('[data-act="add"]')) { openAdd(); return; }
  const x = e.target.closest('[data-x]'); if (x) { removeChip(x.dataset.x); return; }
  const mv = e.target.closest('[data-move]'); if (mv) { const id = mv.dataset.move; moveTo(s.sel.has(id) ? [...s.sel] : [id], 'shelf'); return; }
  const more = e.target.closest('[data-more]');
  if (more) { const r = more.getBoundingClientRect(); cardMenu(p, more.dataset.more, r.left - 220, r.bottom + 2); return; }
  const card = e.target.closest('.card');
  if (!card) { if (s.sel.size) { s.sel.clear(); render(); } return; }
  const id = card.dataset.id, mod = e.ctrlKey || e.metaKey;
  clearSel(p);
  if (e.shiftKey && s.last && s.vis.includes(s.last)) {
    const a = s.vis.indexOf(s.last), b = s.vis.indexOf(id);
    if (!mod) s.sel.clear();
    for (let i = Math.min(a, b); i <= Math.max(a, b); i++) s.sel.add(s.vis[i]);
  } else if (mod || e.target.closest('.chk') || s.sel.size) {
    s.sel.has(id) ? s.sel.delete(id) : s.sel.add(id);
    s.last = id;
  } else { openVideo(id); return; }
  render();
}
const panes = $('#panes');
panes.addEventListener('click', e => {
  const p = paneOf(e.target);
  if (!p || e.target.closest('input,select,label')) return;
  if (e.target.closest('.pane-h')) {
    const f = e.target.closest('[data-f]'); if (f) { clearFilter(p, f.dataset.f); return; }
    if (e.target.closest('[data-close-trash]')) { openTrash(false); return; }
    const b = e.target.closest('[data-show-menu], [data-card-menu]');
    if (b) {
      const r = b.getBoundingClientRect();
      if (b.matches('[data-show-menu]')) showMenu(r.left, r.bottom + 4); else cardViewMenu(r.right - 250, r.bottom + 4);
    }
    return;
  }
  if (e.target.closest('.side')) sideClick(p, e);
  else gridClick(p, e);
});
panes.addEventListener('change', e => {
  const p = paneOf(e.target);
  if (!p) return;
  if (e.target.matches('.sort')) setSort(p, e.target.value);
  else if (e.target.matches('.hideWatched')) { P[p].hideWatched = e.target.checked; renderGrid(p); renderSelbar(); writeHash(); }
});
panes.addEventListener('dblclick', e => {
  const p = paneOf(e.target);
  if (!p || !e.target.closest('.side') || e.target.closest('input')) return;
  const tg = e.target.closest('[data-tag]'); if (tg) { state.edit = { kind: 'tag', id: tg.dataset.tag, pane: p }; render(); return; }
  const s = e.target.closest('.row.src'); if (s) { state.edit = { kind: 'source', id: s.dataset.scope, pane: p }; render(); }
});
panes.addEventListener('keydown', e => {
  if (!e.target.classList.contains('ren')) return;
  e.stopPropagation();
  if (e.key === 'Enter') commitEdit(e.target.value);
  else if (e.key === 'Escape') { state.edit = null; render(); }
});
panes.addEventListener('focusout', e => { if (e.target.classList.contains('ren') && state.edit) commitEdit(e.target.value); });
// средняя кнопка мыши по карточке — видео в фоновой вкладке, как у ссылок
panes.addEventListener('mousedown', e => { if (e.button === 1 && e.target.closest('.card')) e.preventDefault(); });
panes.addEventListener('auxclick', e => {
  const card = e.button === 1 && e.target.closest('.card');
  if (card) { e.preventDefault(); openVideo(card.dataset.id, { background: true }); }
});
document.addEventListener('scroll', e => { if (!$('#menu').hidden && !(e.target.closest && e.target.closest('#menu'))) closeMenu(); }, { capture: true, passive: true });

$('#addBtn').addEventListener('click', () => openAdd());
$('#trashBtn').addEventListener('click', () => openTrash(state.view !== 'trash'));
$('#journalBtn').addEventListener('click', openJournal);
$('#helpBtn').addEventListener('click', openHelp);
$('#moreBtn').addEventListener('click', e => {
  const r = e.currentTarget.getBoundingClientRect();
  openMenu(r.right - 270, r.bottom + 4, () => [
    { ic: 'history', label: t('journalTitle'), act: openJournal },
    'sep',
    { ic: 'file', label: t('exportMenu'), act: exportShelf },
    { ic: 'file', label: t('importMenu'), act: () => $('#importFile').click() },
    'sep',
    { header: t('themeHeader') },
    ...[['dark', t('themeDark')], ['light', t('themeLight')], ['auto', t('themeAuto')]].map(([th, label]) =>
      ({ radio: true, label, check: YTS.theme.get() === th, keep: true, act: () => YTS.theme.set(th) })),
    'sep',
    { ic: 'help', label: t('helpTitle'), act: openHelp },
  ]);
});
$('#permBtn').addEventListener('click', async () => {
  const ok = await browser.permissions.request({ origins: ['*://www.youtube.com/*'] });
  $('#permBanner').hidden = ok;
});

const searchChanged = () => { renderGrid(activePane()); renderSelbar(); writeHash(); };
q.addEventListener('input', () => { state.q = q.value; $('#qClear').hidden = !q.value; searchChanged(); });
$('#qClear').addEventListener('click', () => { setQ(''); searchChanged(); q.focus(); });
$('#qBtn').addEventListener('click', () => q.focus());

document.addEventListener('contextmenu', e => {
  if (e.target.closest('input,textarea,#modal')) return;
  const p = paneOf(e.target);
  if (!p) return;
  const card = e.target.closest('.card'), tg = e.target.closest('.row.tag'), src = e.target.closest('.row.src');
  if (card) { e.preventDefault(); cardMenu(p, card.dataset.id, e.clientX, e.clientY); }
  else if (tg) { e.preventDefault(); tagMenu(p, tg.dataset.tag, e.clientX, e.clientY); }
  else if (src) { e.preventDefault(); srcMenu(p, src.dataset.scope, e.clientX, e.clientY); }
});
$('#menu').addEventListener('click', async e => {
  const el = e.target.closest('[data-i]');
  if (!el) return;
  const it = $('#menu')._items[+el.dataset.i];
  if (it.swatches) { closeMenu(); it.act(el.dataset.c); return; }
  if (it.keep) { await it.act(); setTimeout(() => { if (menuBuild) drawMenu(); }, 60); return; }
  closeMenu();
  it.act();
});
document.addEventListener('mousedown', e => { if (!$('#menu').hidden && !e.target.closest('#menu')) closeMenu(); }, true);
$('#toast').addEventListener('click', e => { const b = e.target.closest('[data-undo]'); if (b) { $('#toast').hidden = true; undoEntry(b.dataset.undo); } });
$('#modal').addEventListener('mousedown', e => { if (e.target.id === 'modal') closeModal(); });
$('#selbar').addEventListener('click', e => {
  const b = e.target.closest('[data-s]'), p = selPane();
  if (!b || !p) return;
  const ids = [...P[p].sel];
  if (b.dataset.s === 'clear') { clearSel(); render(); }
  else if (b.dataset.s === 'del') deleteVideos(ids);
  else if (b.dataset.s === 'restore') restoreVideos(ids);
  else if (b.dataset.s === 'toShelf') moveTo(ids, 'shelf');
  else if (b.dataset.s === 'toInbox') moveTo(ids, 'in');
  else if (b.dataset.s === 'tags') { const r = b.getBoundingClientRect(); openMenu(r.left, r.top, () => tagItems(ids, t('ownTagsOfN', ids.length)), { above: true }); }
  else if (b.dataset.s === 'lists') { const r = b.getBoundingClientRect(); openMenu(r.left, r.top, () => listMenuItems(ids), { above: true }); }
  else if (b.dataset.s === 'unlist' && ownList()) fromList(ownList().id, ids);
});

document.addEventListener('keydown', e => {
  const inInput = !!(e.target.matches && e.target.matches('input,select,textarea'));
  const modal = !$('#modal').hidden;
  if (e.key === 'Escape') {
    if (!$('#menu').hidden) { closeMenu(); return; }
    if (modal) { closeModal(); return; }
    if (e.target === q) { q.blur(); return; }
    if (selPane()) { clearSel(); render(); return; }
    if (state.view === 'trash' && !inInput) openTrash(false);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.code === 'KeyF') { e.preventDefault(); q.focus(); q.select(); return; }
  if (inInput || modal) return;
  const sp = selPane();
  if (e.key === 'Delete' && sp && sp !== 'trash') deleteVideos([...P[sp].sel]);
  else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyA') {
    e.preventDefault();
    const p = activePane();
    clearSel(p);
    P[p].vis.forEach(id => P[p].sel.add(id));
    render();
  }
  else if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); undo(); }
  else if (e.key === 'Enter' && sp && P[sp].sel.size === 1) openVideo([...P[sp].sel][0]);
});
document.addEventListener('paste', e => {
  if (e.target.matches && e.target.matches('input,textarea')) return;
  const text = (e.clipboardData.getData('text') || '').trim();
  if (links.parse(text).items.length) { e.preventDefault(); openAdd(text); }
});

/* перетаскивание: тег → видео или источник; видео → на тег (дать тег), на свой плейлист (положить в него), на «Корзину» (удалить);
   в своём плейлисте (порядок «как в плейлисте») видео переставляют: бросить на видео — встанет перед ним, на пустое место — в конец;
   ссылка из браузера → «Добавить» */
const T_TAG = 'application/x-yt-shelf-tag', T_VID = 'application/x-yt-shelf-videos';
let dropEl = null, dropCls = 'drop';
function setDrop(el, cls = 'drop') {
  if (dropEl === el && dropCls === cls) return;
  if (dropEl) dropEl.classList.remove(dropCls);
  dropEl = el; dropCls = cls;
  if (el) el.classList.add(cls);
}
function dropTarget(node, types) {
  const el = node.nodeType === 1 ? node : node.parentElement;
  if (!el) return null;
  const p = paneOf(el);
  if (types.includes(T_TAG)) return p === 'main' ? el.closest('.card') || el.closest('.row.src') : null;
  if (types.includes(T_VID)) {
    if (el.closest('#trashBtn')) return $('#trashBtn');
    if (p !== 'main') return null;
    const tg = el.closest('.row.tag, .row.src[data-kind="list"]');
    if (tg) return tg;
    if (reorderable()) return el.closest('.card') || el.closest('.scroll');
  }
  return null;
}
document.addEventListener('dragstart', e => {
  const el = e.target.nodeType === 1 ? e.target : e.target.parentElement;
  if (paneOf(el) !== 'main') return;
  const tg = el.closest('.row.tag'), card = el.closest('.card');
  if (tg) {
    e.dataTransfer.setData(T_TAG, tg.dataset.tag);
    e.dataTransfer.setData('text/plain', tagName(tg.dataset.tag));
    e.dataTransfer.effectAllowed = 'copy';
  } else if (card) {
    const s = P.main, id = card.dataset.id, ids = s.sel.has(id) ? [...s.sel] : [id];
    e.dataTransfer.setData(T_VID, JSON.stringify(ids));
    e.dataTransfer.setData('text/plain', ids.map(vidUrl).join('\n'));
    e.dataTransfer.effectAllowed = 'copyMove';
    if (ids.length > 1) { const g = $('#dragGhost'); g.textContent = util.tn('nVideos', ids.length); e.dataTransfer.setDragImage(g, 20, 16); }
  }
});
document.addEventListener('dragover', e => {
  const types = [...e.dataTransfer.types];
  const tg = dropTarget(e.target, types);
  const reorder = !!tg && types.includes(T_VID) && (tg.classList.contains('card') || tg.classList.contains('scroll'));
  setDrop(tg, reorder ? 'ins' : 'drop');
  if (tg) { e.preventDefault(); e.dataTransfer.dropEffect = tg.id === 'trashBtn' || reorder ? 'move' : 'copy'; }
  else if (types.includes('text/uri-list') && !types.includes(T_VID) && !types.includes(T_TAG)) e.preventDefault();
});
document.addEventListener('drop', e => {
  const types = [...e.dataTransfer.types];
  const tg = dropTarget(e.target, types);
  setDrop(null);
  if (tg) {
    e.preventDefault();
    if (types.includes(T_TAG)) {
      const tagId = e.dataTransfer.getData(T_TAG);
      if (tg.classList.contains('card')) { const s = P.main, id = tg.dataset.id; addTag(s.sel.has(id) ? [...s.sel] : [id], tagId); }
      else addSrcTag(tg.dataset.scope, tagId);
      return;
    }
    const ids = JSON.parse(e.dataTransfer.getData(T_VID));
    if (tg.id === 'trashBtn') deleteVideos(ids);
    else if (tg.dataset.kind === 'list') toList(tg.dataset.scope, ids);
    else if (tg.classList.contains('card')) reorderList(ids, tg.dataset.id);
    else if (tg.classList.contains('scroll')) reorderList(ids, null);
    else addTag(ids, tg.dataset.tag);
    return;
  }
  if (types.includes('text/uri-list') && !types.includes(T_VID) && !types.includes(T_TAG)) {
    e.preventDefault();
    openAdd(e.dataTransfer.getData('text/uri-list').split(/\r?\n/).filter(l => l && !l.startsWith('#')).join('\n'));
  }
});
document.addEventListener('dragend', () => setDrop(null));
document.addEventListener('dragleave', e => { if (!e.relatedTarget) setDrop(null); });

/* ---------- запуск ---------- */
(async () => {
  for (const el of document.querySelectorAll('i[data-ic]')) el.outerHTML = ic(el.dataset.ic, el.dataset.c || '');
  $('#logo').innerHTML = logo(28);
  util.localize();
  for (const p of PANES) paneEl(p).innerHTML = paneHtml(p);
  readHash();
  setQ(state.q);
  await store.init();
  db = await store.loadAll();
  applySettings((await browser.storage.local.get('settings')).settings);
  await loadJournal();
  render();
  renderJournal();
  $('#permBanner').hidden = await browser.permissions.contains({ origins: ['*://www.youtube.com/*'] });
  renderQueue((await browser.storage.session.get('queue')).queue);
  browser.storage.onChanged.addListener((ch, area) => {
    if (area === 'local') { store.onChanged(db, ch); if (ch.settings) applySettings(ch.settings.newValue); scheduleRender(); }
    else if (area === 'session') {
      if (ch.queue) renderQueue(ch.queue.newValue);
      if (ch.journal) { journal = ch.journal.newValue || []; renderJournal(); }
    }
  });
})();
