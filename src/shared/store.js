/* Полка в storage.local: схема, загрузка, изменения с отменой, слияние загруженных видео.
   Ключи: meta, v:<id видео>, s:<id источника>, t:<id тега>, d:<id удалённого видео>.
   Каждая сущность — отдельный ключ: окно полки и фоновая загрузка не затирают изменения друг друга.
   Функции-построители (addTag, deleteVideos …) не пишут сами: они возвращают {set, remove}, а пишет apply(). */
(function (g) {
  'use strict';
  const YTS = g.YTS = g.YTS || {};
  // 1 — первая; 2 — «неразобрано» стало явной отметкой v.inbox вместо «нет своих тегов и не kept» (12.12.2026):
  //     теги, выбранные при добавлении, видео не разбирают;
  // 3 — v.orders {id источника: место} — порядок в каждом канале и плейлисте, а не одно v.order на все; видео канала —
  //     в источнике канала, откуда бы ни пришло (13.12.2026)
  const SCHEMA = 3;
  const local = () => g.browser.storage.local;
  const U = () => YTS.util;
  const now = () => U().now();
  const clone = o => JSON.parse(JSON.stringify(o));
  const J = x => JSON.stringify(x === undefined ? null : x);

  const defaultMeta = () => ({ schema: SCHEMA, createdAt: now(), sourceOrder: [], tagOrder: [] });
  const emptyDb = () => ({ meta: null, videos: {}, sources: {}, tags: {}, deleted: {} });

  function put(db, key, val) {
    if (key === 'meta') { db.meta = val ?? null; return; }
    const p = key.slice(0, 2), id = key.slice(2);
    const map = p === 'v:' ? db.videos : p === 's:' ? db.sources : p === 't:' ? db.tags : p === 'd:' ? db.deleted : null;
    if (!map) return;
    if (val === undefined) delete map[id]; else map[id] = val;
  }

  async function loadAll() {
    const all = await local().get(null);
    const db = emptyDb();
    for (const k in all) put(db, k, all[k]);
    if (!db.meta) db.meta = defaultMeta();
    return db;
  }

  async function init() {
    const { meta } = await local().get('meta');
    if (!meta) await local().set({ meta: defaultMeta() });
    else if ((meta.schema || 1) < SCHEMA) await migrate(meta);
  }
  // запись видео старой схемы → схема 2: kept → inbox
  function normVideo(v) {
    if (!v || typeof v !== 'object') return v;
    if (!('inbox' in v)) v.inbox = !v.kept;
    delete v.kept;
    return v;
  }
  // Переходы между версиями схемы: полка пользователя не должна пропадать при обновлении. Повторный запуск безвреден.
  async function migrate(meta) {
    const all = await local().get(null);
    const set = {};
    if ((meta.schema || 1) < 2) {
      // в схеме 1 разобранным считалось и видео с тегами, выбранными при добавлении, — отличить их нельзя;
      // разобранным остаётся только отмеченное «Разобрано» (kept)
      for (const k in all) {
        if (k.startsWith('v:') && !('inbox' in all[k])) set[k] = normVideo({ ...all[k] });
        else if (k.startsWith('d:') && all[k] && all[k].video && !('inbox' in all[k].video)) set[k] = { ...all[k], video: normVideo({ ...all[k].video }) };
      }
    }
    if ((meta.schema || 1) < 3) {
      // одно v.order — место при последней загрузке (канала или плейлиста, какой загружался последним): лучшего не знаем,
      // пишем его всем каналам и плейлистам видео; обновление источника перепишет точно. Видео канала — в источник канала.
      const db = emptyDb();
      for (const k in all) put(db, k, set[k] || all[k]);
      const channels = Object.values(db.sources).filter(s => s.kind === 'channel');
      for (const v of Object.values(db.videos)) {
        const nv = { ...v, sources: [...(v.sources || [])], orders: { ...(v.orders || {}) } };
        if (v.order != null) for (const sid of nv.sources) { const s = db.sources[sid]; if (s && s.kind !== 'videos' && nv.orders[sid] == null) nv.orders[sid] = v.order; }
        for (const s of channels) if (!nv.sources.includes(s.id) && ofChannel(nv, s)) nv.sources.push(s.id);
        if (J(nv.sources) !== J(v.sources || []) || J(nv.orders) !== J(v.orders || {})) set['v:' + v.id] = nv;
      }
    }
    set.meta = { ...meta, schema: SCHEMA };
    await local().set(set);
  }

  // записать изменения; вернуть обратные — для «Отменить»
  async function apply(ch) {
    if (!ch) return null;
    const set = ch.set || {}, remove = (ch.remove || []).filter(k => !(k in set));
    const keys = [...Object.keys(set), ...remove];
    if (!keys.length) return null;
    const prev = await local().get(keys);
    if (Object.keys(set).length) await local().set(set);
    if (remove.length) await local().remove(remove);
    const undo = { set: {}, remove: [] };
    for (const k of keys) { if (k in prev) undo.set[k] = prev[k]; else undo.remove.push(k); }
    return undo;
  }

  /* Журнал действий (окно полки): что сделало изменение — по полям записей, чтобы потом отменить именно его,
     не затирая того, что сделано после (Виктор, 13.12.2026: случайно нажал «На полку» — найти и исправить).
     ch — записанное изменение {set, remove}, undo — что вернул apply (прежние значения).
     Запись: {k, add} — ключ создан; {k, del} — ключ удалён; {k, f: [поля], b: {было}, a: {стало}} — поля изменились
     (поля, которого не было, нет и в b / a). */
  function changeDiff(ch, undo) {
    const out = [], setK = (ch && ch.set) || {}, before = (undo && undo.set) || {};
    for (const k of new Set([...Object.keys(setK), ...((ch && ch.remove) || [])])) {
      const b = before[k], a = k in setK ? setK[k] : undefined;
      if (b === undefined && a === undefined) continue;
      if (b === undefined) { out.push({ k, add: a }); continue; }
      if (a === undefined) { out.push({ k, del: b }); continue; }
      const d = { k, f: [], b: {}, a: {} };
      for (const f of new Set([...Object.keys(b), ...Object.keys(a)])) {
        if (f === 'updatedAt' || J(b[f]) === J(a[f])) continue;
        d.f.push(f);
        if (f in b) d.b[f] = b[f];
        if (f in a) d.a[f] = a[f];
      }
      if (d.f.length) out.push(d);
    }
    return out;
  }
  // обратное изменение к записи журнала — по нынешним значениям cur (storage.local по ключам записи):
  // поле возвращается, только если с тех пор его не меняли; у списков (теги, источники видео, порядок тегов)
  // убирается добавленное и возвращается убранное, остальное не трогается
  function revertDiff(cur, diff) {
    const set = {}, remove = [];
    const has = (list, x) => list.some(y => J(y) === J(x));
    for (const d of diff || []) {
      const c = cur[d.k];
      if ('add' in d) { if (c !== undefined) remove.push(d.k); continue; }
      if ('del' in d) { if (c === undefined) set[d.k] = d.del; continue; }
      if (c === undefined) continue;   // запись с тех пор удалили — возвращать нечего
      const n = clone(c);
      let changed = false;
      for (const f of d.f) {
        const bv = d.b[f], av = d.a[f], cv = n[f];
        if ((Array.isArray(bv) || Array.isArray(av)) && (cv == null || Array.isArray(cv))) {
          const B = bv || [], A = av || [];
          const r = (cv || []).filter(x => !(has(A, x) && !has(B, x)));
          for (const x of B) if (!has(A, x) && !has(r, x)) r.push(x);
          if (J(r) !== J(cv || [])) { n[f] = r; changed = true; }
        } else if (J(cv) === J(av)) {
          if (f in d.b) n[f] = bv; else delete n[f];
          changed = true;
        }
      }
      if (changed) { if (d.k.startsWith('v:')) n.updatedAt = now(); set[d.k] = n; }
    }
    return { set, remove };
  }
  const diffKeys = diff => (diff || []).map(d => d.k);

  // storage.onChanged → обновить копию полки в памяти
  function onChanged(db, changes) { for (const k in changes) put(db, k, changes[k].newValue); }

  /* ---------- чтение ---------- */
  // в «Неразобранном» (верхняя часть окна полки) — пока видео не положили на «Полку» (нижняя часть); теги не в счёт
  const isUnsorted = v => v.inbox !== false;
  function inheritedTags(db, v) {
    const s = new Set();
    for (const sid of v.sources || []) { const src = db.sources[sid]; if (src) for (const t of src.tags || []) if (db.tags[t]) s.add(t); }
    return s;
  }
  function allTags(db, v) { const s = inheritedTags(db, v); for (const t of v.tags || []) if (db.tags[t]) s.add(t); return s; }
  // дата публикации для сортировки и «N назад»: точная, иначе приблизительная; неизвестна — '' (у Shorts с вкладки канала даты нет, 13.12.2026)
  const videoDate = v => v.publishedExact || v.publishedApprox || '';
  function orderedSources(db) {
    const order = (db.meta && db.meta.sourceOrder) || [];
    const all = Object.values(db.sources);
    return all.sort((a, b) => (order.indexOf(a.id) + 1 || 1e9) - (order.indexOf(b.id) + 1 || 1e9) || (a.createdAt || '').localeCompare(b.createdAt || ''));
  }
  function orderedTags(db) {
    const order = (db.meta && db.meta.tagOrder) || [];
    return Object.values(db.tags).sort((a, b) => (order.indexOf(a.id) + 1 || 1e9) - (order.indexOf(b.id) + 1 || 1e9) || a.name.localeCompare(b.name));
  }
  function findSource(db, spec) {
    for (const s of Object.values(db.sources)) {
      if (s.kind !== spec.kind) continue;
      if (spec.kind === 'videos') return s;
      if (spec.kind === 'playlist' && spec.playlistId && s.playlistId === spec.playlistId) return s;
      if (spec.kind === 'channel') {
        if (spec.channelId && s.channelId === spec.channelId) return s;
        if (spec.handle && s.handle && s.handle.toLowerCase() === spec.handle.toLowerCase()) return s;
      }
    }
    return null;
  }
  const tagByName = (db, name) => Object.values(db.tags).find(t => U().norm(t.name) === U().norm(name)) || null;
  // видео этого канала (источник kind = channel)? Сверяем id канала, если он есть у обоих, иначе @handle, иначе имя
  // (у карточек плейлиста в фоновой вкладке есть только имя канала; переименованный вручную источник по имени не сверяется)
  function ofChannel(v, s) {
    if (!v || !s || s.kind !== 'channel') return false;
    if (v.channelId && s.channelId) return v.channelId === s.channelId;
    if (v.channelHandle && s.handle) return v.channelHandle.toLowerCase() === s.handle.toLowerCase();
    return !!(v.channelName && s.name && !s.renamed && U().norm(v.channelName.trim()) === U().norm(s.name.trim()));
  }

  /* ---------- построители изменений ---------- */
  function videosPatch(db, ids, fn) {
    const set = {};
    for (const id of ids) {
      const v = db.videos[id];
      if (!v) continue;
      const nv = fn(clone(v));
      if (nv) { nv.updatedAt = now(); set['v:' + id] = nv; }
    }
    return { set };
  }
  // inbox: true / false — заодно переложить видео в «Неразобранное» или на «Полку» (видео бросили на тег другой части окна);
  // без него тег видео не перекладывает (сам по себе тег не разбирает видео — 12.12.2026)
  const addTag = (db, ids, tagId, { inbox } = {}) => videosPatch(db, ids, v => {
    let ch = false;
    if (!v.tags.includes(tagId)) { v.tags.push(tagId); ch = true; }
    if (typeof inbox === 'boolean' && (v.inbox !== false) !== inbox) { v.inbox = inbox; ch = true; }
    return ch ? v : null;
  });
  const removeTag = (db, ids, tagId) => videosPatch(db, ids, v => v.tags.includes(tagId) ? (v.tags = v.tags.filter(t => t !== tagId), v) : null);
  const setInbox = (db, ids, val) => videosPatch(db, ids, v => ((v.inbox !== false) === val ? null : (v.inbox = val, v)));
  const setProgress = (db, ids, p, source = 'manual') => videosPatch(db, ids, v => (v.progress = p, v.progressSource = source, v.progressAt = now(), v));

  function deleteVideos(db, ids) {
    const set = {}, remove = [], at = now();
    for (const id of ids) {
      const v = db.videos[id];
      if (!v) continue;
      set['d:' + id] = { at, video: v };
      remove.push('v:' + id);
    }
    return { set, remove };
  }
  function restoreVideos(db, ids) {
    const set = {}, remove = [];
    for (const id of ids) {
      const d = db.deleted[id];
      if (!d) continue;
      if (d.video) set['v:' + id] = normVideo({ ...d.video, sources: (d.video.sources || []).filter(s => db.sources[s]), tags: (d.video.tags || []).filter(t => db.tags[t]) });
      remove.push('d:' + id);
    }
    return { set, remove };
  }

  function createTag(db, name, color) {
    const id = U().uid('t');
    const meta = clone(db.meta || defaultMeta());
    meta.tagOrder = [...(meta.tagOrder || []), id];
    return { id, set: { ['t:' + id]: { id, name: String(name).trim(), color, createdAt: now() }, meta } };
  }
  function updateTag(db, id, patch) {
    const t = db.tags[id];
    return t ? { set: { ['t:' + id]: { ...t, ...patch } } } : null;
  }
  function deleteTag(db, id) {
    const set = {}, remove = ['t:' + id];
    for (const v of Object.values(db.videos)) if ((v.tags || []).includes(id)) set['v:' + v.id] = { ...v, tags: v.tags.filter(t => t !== id) };
    for (const s of Object.values(db.sources)) if ((s.tags || []).includes(id)) set['s:' + s.id] = { ...s, tags: s.tags.filter(t => t !== id) };
    const meta = clone(db.meta || defaultMeta());
    meta.tagOrder = (meta.tagOrder || []).filter(t => t !== id);
    set.meta = meta;
    return { set, remove };
  }
  /* ---------- свои плейлисты (источник kind = list, Виктор, 13.12.2026): видео собирают сами, порядок — свой ----------
     Видео в своём плейлисте остаётся и в своём канале или «Отдельных видео»; место — v.orders[id плейлиста]. */
  const listMembers = (db, listId) => Object.values(db.videos).filter(v => (v.sources || []).includes(listId))
    .sort((a, b) => ((a.orders || {})[listId] ?? 1e9) - ((b.orders || {})[listId] ?? 1e9));
  // новый плейлист из видео ids — в этом порядке; tags — теги источника (их получат и видео, положенные в него потом)
  function createList(db, name, ids, tags = []) {
    const id = U().uid('s'), at = now();
    const meta = clone(db.meta || defaultMeta());
    meta.sourceOrder = [...(meta.sourceOrder || []), id];
    const set = { ['s:' + id]: { id, kind: 'list', name: String(name).trim(), tags: [...new Set(tags)].filter(tg => db.tags[tg]), createdAt: at }, meta };
    ids.filter(vid => db.videos[vid]).forEach((vid, n) => {
      const v = clone(db.videos[vid]);
      v.sources = [...(v.sources || []), id];
      v.orders = { ...(v.orders || {}), [id]: n };
      v.updatedAt = at;
      set['v:' + vid] = v;
    });
    return { id, set };
  }
  // добавить в конец плейлиста (уже лежащие в нём остаются на своих местах)
  function addToList(db, listId, ids) {
    let next = listMembers(db, listId).reduce((m, v) => Math.max(m, (v.orders || {})[listId] ?? -1), -1) + 1;
    return videosPatch(db, ids, v => {
      v.sources = v.sources || [];
      if (v.sources.includes(listId)) return null;
      v.sources.push(listId);
      v.orders = { ...(v.orders || {}), [listId]: next++ };
      return v;
    });
  }
  const removeFromList = (db, listId, ids) => videosPatch(db, ids, v => {
    if (!(v.sources || []).includes(listId)) return null;
    v.sources = v.sources.filter(s => s !== listId);
    if (v.orders) delete v.orders[listId];
    return v;
  });
  // переставить видео ids перед видео beforeId (null — в конец); места всех видео плейлиста — подряд с 0
  function moveInList(db, listId, ids, beforeId) {
    const all = listMembers(db, listId), moving = all.filter(v => ids.includes(v.id)), rest = all.filter(v => !ids.includes(v.id));
    let at = beforeId ? rest.findIndex(v => v.id === beforeId) : rest.length;
    if (at < 0) at = rest.length;
    const set = {};
    [...rest.slice(0, at), ...moving, ...rest.slice(at)].forEach((v, n) => {
      if ((v.orders || {})[listId] === n) return;
      set['v:' + v.id] = { ...v, orders: { ...(v.orders || {}), [listId]: n }, updatedAt: now() };
    });
    return { set };
  }

  function updateSource(db, id, patch) {
    const s = db.sources[id];
    return s ? { set: { ['s:' + id]: { ...s, ...patch } } } : null;
  }
  // удалить источник: неразобранные видео без других источников уходят с полки, разобранные остаются;
  // свой плейлист удаляется без видео: они остаются на полке
  function deleteSource(db, id) {
    const set = {}, remove = ['s:' + id], at = now();
    const own = db.sources[id] && db.sources[id].kind === 'list';
    let gone = 0, stay = 0;
    for (const v of Object.values(db.videos)) {
      if (!(v.sources || []).includes(id)) continue;
      const nv = { ...v, sources: v.sources.filter(s => s !== id) };
      if (nv.orders && id in nv.orders) { nv.orders = { ...nv.orders }; delete nv.orders[id]; }
      if (!nv.sources.length && isUnsorted(nv) && !own) { set['d:' + v.id] = { at, video: nv }; remove.push('v:' + v.id); gone++; }
      else { set['v:' + v.id] = nv; if (!nv.sources.length) stay++; }
    }
    const meta = clone(db.meta || defaultMeta());
    meta.sourceOrder = (meta.sourceOrder || []).filter(s => s !== id);
    set.meta = meta;
    return { set, remove, gone, stay };
  }

  /* ---------- слияние загруженного ---------- */
  // spec — источник {kind: channel|playlist|videos, name, channelId, handle, playlistId, url, tabs};
  // videos — [{id, title, channelName, channelId, channelHandle, durationText, viewsText, publishedText, publishedExact, progress, order, type}];
  // tags — теги источника, а при ownTags — свои теги каждого видео (одиночные видео).
  // revive — вернуть с полки удалённые (видео, добавленное по ссылке явно); keepSources — видео, уже лежащее на полке, не заносить в этот источник
  function mergeCollected(db, spec, videos, { tags = [], ownTags = false, revive = false, keepSources = false } = {}) {
    const at = now(), set = {}, remove = [];
    let src = findSource(db, spec);
    const created = !src;
    src = created
      ? { id: U().uid('s'), kind: spec.kind, name: spec.name || '', channelId: spec.channelId || null, handle: spec.handle || null,
          playlistId: spec.playlistId || null, url: spec.url || null, tags: [], createdAt: at, importedAt: null }
      : clone(src);
    if (spec.name && !src.renamed && src.kind !== 'videos') src.name = spec.name;
    if (!src.name) src.name = spec.name || '';
    for (const k of ['channelId', 'handle', 'playlistId', 'url']) if (spec[k] && !src[k]) src[k] = spec[k];
    // канал: какие вкладки загружать (videos, shorts, streams); нет поля — только «Видео»
    if (spec.kind === 'channel' && Array.isArray(spec.tabs) && spec.tabs.length) src.tabs = [...spec.tabs];
    if (!ownTags) for (const t of tags) if (db.tags[t] && !src.tags.includes(t)) src.tags.push(t);
    if (src.kind !== 'videos') src.importedAt = at;
    set['s:' + src.id] = src;
    if (created) {
      const meta = clone(db.meta || defaultMeta());
      meta.sourceOrder = [...(meta.sourceOrder || []), src.id];
      set.meta = meta;
    }
    let fresh = 0, updated = 0, skipped = 0;
    const seen = new Set();
    const channels = Object.values(db.sources).filter(s => s.kind === 'channel');
    for (const nv of videos) {
      if (!nv || !nv.id || seen.has(nv.id)) continue;
      seen.add(nv.id);
      let old = db.videos[nv.id];
      if (db.deleted[nv.id]) {
        if (!revive) { skipped++; continue; }
        remove.push('d:' + nv.id);
        const dv = db.deleted[nv.id].video;
        if (dv) old = normVideo({ ...dv, sources: (dv.sources || []).filter(s => db.sources[s]), tags: (dv.tags || []).filter(t => db.tags[t]) });
      }
      const v = old ? clone(old) : { id: nv.id, title: '', sources: [], tags: [], inbox: true, progress: null, progressSource: null, progressAt: null, addedAt: at, note: '' };
      if (nv.title) v.title = nv.title;
      for (const k of ['channelName', 'channelId', 'channelHandle', 'viewsText']) if (nv[k]) v[k] = nv[k];
      // short — Shorts, live — трансляция; обычное видео поля не имеет. Карточка без отметки отметку не снимает
      if (nv.type === 'short' || nv.type === 'live') v.type = nv.type;
      if (!v.channelName && spec.kind === 'channel') v.channelName = src.name;
      if (!v.channelId && spec.kind === 'channel' && src.channelId) v.channelId = src.channelId;
      if (nv.durationText) { v.durationText = nv.durationText; v.durationSec = U().durationSec(nv.durationText); }
      if (nv.publishedText) {
        v.publishedText = nv.publishedText;
        if (!v.publishedApprox) v.publishedApprox = U().approxDate(nv.publishedText);
      }
      if (nv.publishedExact) v.publishedExact = nv.publishedExact;
      if (nv.progress != null) { v.progress = nv.progress; v.progressSource = 'youtube'; v.progressAt = at; }
      // место в этом канале или плейлисте: у каждого источника своё (плейлист — по порядку плейлиста, 13.12.2026)
      if (nv.order != null && spec.kind !== 'videos') { v.order = nv.order; v.orders = { ...(v.orders || {}), [src.id]: nv.order }; }
      if (!v.sources.includes(src.id) && !(keepSources && old && v.sources.length)) v.sources.push(src.id);
      if (spec.kind === 'channel' && !v.channelHandle && src.handle) v.channelHandle = src.handle;
      // видео канала, который уже на полке, — и в источник этого канала (пришло из плейлиста или отдельным видео)
      for (const s of channels) if (s.id !== src.id && !v.sources.includes(s.id) && ofChannel(v, s)) v.sources.push(s.id);
      if (ownTags) for (const t of tags) if (db.tags[t] && !v.tags.includes(t)) v.tags.push(t);
      v.updatedAt = at;
      set['v:' + v.id] = v;
      old && db.videos[nv.id] ? updated++ : fresh++;
    }
    // канал: его видео, уже лежащие на полке (из плейлиста, отдельные, не догруженные со страницы канала), — тоже в источник канала
    let linked = 0;
    if (spec.kind === 'channel') {
      for (const v of Object.values(db.videos)) {
        if (seen.has(v.id) || (v.sources || []).includes(src.id) || !ofChannel(v, src)) continue;
        set['v:' + v.id] = { ...v, sources: [...(v.sources || []), src.id], updatedAt: at };
        linked++;
      }
    }
    // источник «Отдельные видео» без единого видео не создавать
    if (created && spec.kind === 'videos' && !Object.values(set).some(x => x && x.sources && x.sources.includes(src.id))) {
      delete set['s:' + src.id];
      if (set.meta) set.meta.sourceOrder = set.meta.sourceOrder.filter(s => s !== src.id);
    }
    return { set, remove, stats: { found: seen.size, fresh, updated, skipped, linked, sourceId: src.id, sourceName: src.name } };
  }

  // полоски, просмотры и длительность, замеченные на страницах YouTube, — только для видео с полки
  function seenPatch(db, items, source = 'youtube') {
    const set = {}, at = now();
    for (const it of items) {
      const v = db.videos[it.id];
      if (!v) continue;
      const nv = { ...v };
      let ch = false;
      if (it.percent != null && it.percent !== v.progress) { nv.progress = it.percent; nv.progressSource = source; nv.progressAt = at; ch = true; }
      if (it.viewsText && it.viewsText !== v.viewsText) { nv.viewsText = it.viewsText; ch = true; }
      // длительность: у видео, добавленного по ссылке, её может не быть — берём с первой же карточки на YouTube
      if (it.durationText && it.durationText !== v.durationText) { nv.durationText = it.durationText; nv.durationSec = U().durationSec(it.durationText); ch = true; }
      if (ch) set['v:' + v.id] = nv;
    }
    return { set };
  }

  /* ---------- экспорт и импорт файла ---------- */
  function exportData(db) {
    return { format: 'yt-shelf', version: 3, exportedAt: now(), meta: db.meta, sources: db.sources, tags: db.tags, deleted: db.deleted, videos: Object.values(db.videos) };
  }
  // объединить полку из файла с текущей: теги — по имени, источники — по каналу/плейлисту,
  // свои теги и источники видео — объединение, полоска — более свежая
  function importData(db, data) {
    if (!data || data.format !== 'yt-shelf' || !Array.isArray(data.videos)) throw new Error('format');
    const set = {}, remove = [], meta = clone(db.meta || defaultMeta());
    const work = { ...db, tags: { ...db.tags }, sources: { ...db.sources } };
    const tagMap = {}, srcMap = {};
    let tagsNew = 0, srcNew = 0, vidNew = 0, vidUpd = 0;
    for (const t of Object.values(data.tags || {})) {
      const ex = work.tags[t.id] || tagByName(work, t.name);
      if (ex) { tagMap[t.id] = ex.id; continue; }
      const nt = { id: t.id, name: t.name, color: t.color, createdAt: t.createdAt || now() };
      work.tags[nt.id] = nt; set['t:' + nt.id] = nt; tagMap[t.id] = nt.id; meta.tagOrder.push(nt.id); tagsNew++;
    }
    const mapTags = arr => [...new Set((arr || []).map(t => tagMap[t]).filter(Boolean))];
    for (const s of Object.values(data.sources || {})) {
      const ex = work.sources[s.id] || findSource(work, s);
      if (ex) {
        const ns = { ...ex, tags: [...new Set([...(ex.tags || []), ...mapTags(s.tags)])] };
        work.sources[ex.id] = ns; set['s:' + ex.id] = ns; srcMap[s.id] = ex.id; continue;
      }
      const ns = { ...s, tags: mapTags(s.tags) };
      work.sources[ns.id] = ns; set['s:' + ns.id] = ns; srcMap[s.id] = ns.id; meta.sourceOrder.push(ns.id); srcNew++;
    }
    const delIn = data.deleted || {};
    for (const id in delIn) if (!db.deleted[id] && !db.videos[id]) set['d:' + id] = delIn[id] && delIn[id].video ? { ...delIn[id], video: normVideo({ ...delIn[id].video }) } : delIn[id];
    for (const v of data.videos) {
      if (!v || !v.id || db.deleted[v.id]) continue;
      // файл версии 1 — «kept» вместо «inbox»; до версии 3 — одно order вместо orders по источникам
      const orders = {};
      for (const [sid, n] of Object.entries(v.orders || {})) if (srcMap[sid]) orders[srcMap[sid]] = n;
      if (!v.orders && v.order != null) for (const sid of v.sources || []) { const s = (data.sources || {})[sid]; if (srcMap[sid] && s && s.kind !== 'videos') orders[srcMap[sid]] = v.order; }
      const nv = normVideo({ ...v, tags: mapTags(v.tags), sources: [...new Set((v.sources || []).map(s => srcMap[s]).filter(Boolean))], orders });
      const old = db.videos[v.id];
      if (!old) { set['v:' + v.id] = nv; vidNew++; continue; }
      const m = { ...old };
      m.tags = [...new Set([...(old.tags || []), ...nv.tags])];
      m.sources = [...new Set([...(old.sources || []), ...nv.sources])];
      m.orders = { ...nv.orders, ...(old.orders || {}) };
      m.inbox = old.inbox !== false && nv.inbox !== false;   // разобрано хоть где-то — разобрано
      if ((nv.progressAt || '') > (old.progressAt || '')) { m.progress = nv.progress; m.progressSource = nv.progressSource; m.progressAt = nv.progressAt; }
      for (const k of ['title', 'channelName', 'channelId', 'durationText', 'durationSec', 'publishedExact', 'publishedApprox']) if (!m[k] && nv[k]) m[k] = nv[k];
      set['v:' + v.id] = m; vidUpd++;
    }
    set.meta = meta;
    return { set, remove, stats: { tagsNew, srcNew, vidNew, vidUpd } };
  }

  YTS.store = {
    SCHEMA, loadAll, init, apply, onChanged, emptyDb, changeDiff, revertDiff, diffKeys,
    isUnsorted, inheritedTags, allTags, videoDate, orderedSources, orderedTags, findSource, tagByName, ofChannel,
    addTag, removeTag, setInbox, setProgress, deleteVideos, restoreVideos,
    createTag, updateTag, deleteTag, updateSource, deleteSource, createList, addToList, removeFromList, moveInList, listMembers,
    mergeCollected, seenPatch, exportData, importData,
  };
})(globalThis);
