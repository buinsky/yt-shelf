// Проверка расширения во временном профиле Firefox: окно полки, окно кнопки, добавление видео, плейлиста и канала.
// node dev/test-ext.mjs [--headed] [--out <папка для снимков>] [--only page,video,playlist,channel,shelf,view,store,…]
// view — окно полки на тестовых видео, без загрузки YouTube (полка временного профиля очищается); store — хранилище;
// chanpl, plchan — канал и плейлист курса в обоих порядках (YouTube)
import { launch, sleep } from './bidi.mjs';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
const opt = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const OUT = opt('--out') || join(process.env.TEMP || '.', 'yts-test');
const ONLY = (opt('--only') || 'page,video,playlist,channel,shelf').split(',');
mkdirSync(OUT, { recursive: true });

const CHANNEL = 'https://www.youtube.com/@dgryzlovart/videos';
const PLAYLIST = opt('--playlist') || 'https://www.youtube.com/playlist?list=PLjEaoINr3zgGUwGwXlj9kBe7TrVWNjkyv';
const VIDEO = 'https://www.youtube.com/watch?v=NNw_J46tojA';
const COURSE = 'https://www.youtube.com/watch?v=uQfPqud95mo&list=PLy1fGX_BWzcmmXct2z-H_0Jo3UEK-tq_l';
const COURSE_PL = 'https://www.youtube.com/playlist?list=PLy1fGX_BWzcmmXct2z-H_0Jo3UEK-tq_l';

const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
// YTS_W, YTS_H — размер окна Firefox (снимки для AMO: 1280×885 даёт страницу 1280×800)
// YTS_PROFILE — копия профиля со входом в YouTube (вместо временного; с ней — YTS_EXT_UUID), см. docs/архитектура.md
const ff = await launch({ headless: !argv.includes('--headed'), width: +process.env.YTS_W || 1400, height: +process.env.YTS_H || 900, profile: process.env.YTS_PROFILE || null });
try {
  const ext = await ff.install();
  log('расширение:', JSON.stringify(ext));
  const lib = await ff.openExt('library/library.html');
  await ff.waitFor(lib, () => !!document.querySelector('#pane-main .ptotal') && document.querySelector('#pane-main .ptotal').textContent !== '');
  log('окно полки:', JSON.stringify(await ff.run(lib, async () => ({
    title: document.title, perm: await browser.permissions.contains({ origins: ['*://www.youtube.com/*'] }),
    banner: document.querySelector('#permBanner').hidden, empty: document.querySelector('#pane-main .grid').textContent.trim().slice(0, 80),
    addBtn: document.querySelector('#addBtn').textContent, rel: YTS.util.relTime('2026-11-01'), sub: browser.i18n.getMessage('jobDone', ['5', '3']),
  }))));
  await ff.shot(lib, join(OUT, '01-пустая-полка.png'));

  // ход очереди — из storage.session через страницу расширения
  const queue = () => ff.run(lib, async () => (await browser.storage.session.get('queue')).queue || null);
  const waitQueue = async (ms) => {
    const t0 = Date.now();
    let last = '';
    for (;;) {
      const q = await queue();
      const s = q ? q.jobs.map(j => `${j.kind}:${j.state}:${j.found || 0}${j.error ? ':' + j.error : ''}`).join(' | ') : 'нет очереди';
      if (s !== last) { log('  очередь:', s); last = s; }
      if (q && q.finishedAt) return q;
      if (Date.now() - t0 > ms) { log('  не дождался очереди'); return q; }
      await sleep(1500);
    }
  };
  const add = (items, tags = []) => ff.run(lib, async (items, tags) => { await browser.runtime.sendMessage({ type: 'add', items: items.map(u => YTS.links.classify(u)), tags }); return true; }, items, tags);
  const counts = () => ff.run(lib, async () => {
    const all = await browser.storage.local.get(null);
    const ks = Object.keys(all);
    return { videos: ks.filter(k => k.startsWith('v:')).length, sources: ks.filter(k => k.startsWith('s:')).map(k => `${all[k].kind}:${all[k].name}`), tags: ks.filter(k => k.startsWith('t:')).length };
  });

  if (ONLY.includes('page')) {
    // окно кнопки на странице канала, открытой в обычной вкладке
    const yt = await ff.newTab(CHANNEL);
    await sleep(4000);
    const tabId = await ff.run(lib, async () => (await browser.tabs.query({ url: '*://www.youtube.com/*' }))[0]?.id);
    const pop = await ff.openExt('popup/popup.html?tabId=' + tabId);
    await ff.waitFor(pop, () => !!document.querySelector('.card, .empty, .seg'), { timeout: 20000 });
    await sleep(1500);
    log('окно кнопки на канале:', JSON.stringify(await ff.run(pop, async () => document.body.innerText.replace(/\s+/g, ' ').slice(0, 400))));
    await ff.shot(pop, join(OUT, '02-кнопка-канал.png'));
    await ff.closeTab(pop);
    await ff.closeTab(yt);
  }

  if (ONLY.includes('watch')) {
    log('— видео, открытое во вкладке: окно кнопки → «Добавить видео»');
    const yt = await ff.newTab(VIDEO);
    await sleep(5000);
    const tabId = await ff.run(lib, async () => (await browser.tabs.query({ url: '*://www.youtube.com/watch*' }))[0]?.id);
    const pop = await ff.openExt('popup/popup.html?tabId=' + tabId);
    await ff.waitFor(pop, () => !!document.querySelector('[data-act="addPage"], .empty'), { timeout: 45000 });
    log('  окно кнопки:', JSON.stringify(await ff.run(pop, async () => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300))));
    await ff.shot(pop, join(OUT, '02-кнопка-видео.png'));
    log('  данные страницы в окне кнопки:', JSON.stringify(await ff.run(pop, async () => S.page.meta || null)));
    await ff.run(pop, async () => { document.querySelector('[data-act="addPage"]').click(); return true; });
    const qw = await waitQueue(30000);
    log('  задача:', JSON.stringify(qw && qw.jobs[0] && { page: qw.jobs[0].page, err: qw.jobs[0].error }));
    await sleep(800);
    await ff.shot(pop, join(OUT, '02-кнопка-видео-готово.png'));
    log('  видео:', JSON.stringify(await ff.run(lib, async () => (await browser.storage.local.get('v:NNw_J46tojA'))['v:NNw_J46tojA'])));
    await ff.closeTab(pop);
    await ff.closeTab(yt);
    await ff.run(lib, async () => { await browser.storage.local.remove('v:NNw_J46tojA'); return true; });
  }

  if (ONLY.includes('video')) {
    log('— одно видео по ссылке, с тегом');
    await ff.run(lib, async () => { const ch = YTS.store.createTag(await YTS.store.loadAll(), 'смотреть', '#3ea6ff'); await YTS.store.apply(ch); return ch.id; });
    const tagId = await ff.run(lib, async () => Object.values(await browser.storage.local.get(null)).find(x => x && x.name === 'смотреть').id);
    await add([VIDEO], [tagId]);
    const q = await waitQueue(60000);
    log('  итог:', JSON.stringify(q && q.jobs.map(j => ({ s: j.state, name: j.name, fresh: j.fresh, err: j.error }))));
    log('  видео:', JSON.stringify(await ff.run(lib, async () => Object.values(await browser.storage.local.get(null)).filter(x => x && x.id === 'NNw_J46tojA'))));
  }

  if (ONLY.includes('playlist')) {
    log('— плейлист (своя фоновая вкладка)');
    await add([PLAYLIST]);
    const q = await waitQueue(12 * 60000);
    log('  итог:', JSON.stringify(q && q.jobs.slice(-1).map(j => ({ s: j.state, name: j.name, found: j.found, fresh: j.fresh, err: j.error }))));
    log('  полка:', JSON.stringify(await counts()));
    log('  примеры и видео без даты:', JSON.stringify(await ff.run(lib, async () => {
      const vs = Object.entries(await browser.storage.local.get(null)).filter(([k]) => k.startsWith('v:')).map(([, v]) => v);
      const pick = v => ({ id: v.id, t: (v.title || '').slice(0, 40), d: v.durationText, views: v.viewsText, pub: v.publishedText, ord: v.order, prog: v.progress });
      return { sample: vs.slice(0, 2).map(pick), noDate: vs.filter(v => !v.publishedApprox && !v.publishedExact).map(pick).slice(0, 5), noDur: vs.filter(v => !v.durationText).length };
    })));  }

  if (ONLY.includes('channel')) {
    log('— канал (своя фоновая вкладка, прокрутка)');
    await add([CHANNEL]);
    const q = await waitQueue(11 * 60000);
    log('  итог:', JSON.stringify(q && q.jobs.slice(-1).map(j => ({ s: j.state, name: j.name, found: j.found, fresh: j.fresh, err: j.error }))));
    log('  полка:', JSON.stringify(await counts()));
    log('  примеры и видео без даты:', JSON.stringify(await ff.run(lib, async () => {
      const vs = Object.entries(await browser.storage.local.get(null)).filter(([k]) => k.startsWith('v:')).map(([, v]) => v);
      const pick = v => ({ id: v.id, t: (v.title || '').slice(0, 40), d: v.durationText, views: v.viewsText, pub: v.publishedText, ord: v.order, prog: v.progress });
      return { sample: vs.slice(0, 2).map(pick), noDate: vs.filter(v => !v.publishedApprox && !v.publishedExact).map(pick).slice(0, 5), noDur: vs.filter(v => !v.durationText).length };
    })));  }

  // канал и плейлист курса того же канала, в обоих порядках: видео курса должны быть в обоих источниках,
  // а в плейлисте — по порядку плейлиста (Виктор, 13.12.2026)
  for (const order of ['chanpl', 'plchan']) {
    if (!ONLY.includes(order)) continue;
    log(`— ${order === 'chanpl' ? 'канал, затем плейлист курса' : 'плейлист курса, затем канал'} (полка очищается)`);
    await ff.run(lib, async () => { await browser.storage.local.clear(); await YTS.store.init(); return true; });
    for (const url of order === 'chanpl' ? [CHANNEL, COURSE_PL] : [COURSE_PL, CHANNEL]) {
      await add([url]);
      const q = await waitQueue(12 * 60000);
      log('  итог:', JSON.stringify(q && q.jobs.slice(-1).map(j => ({ s: j.state, name: j.name, found: j.found, fresh: j.fresh, updated: j.updated, err: j.error }))));
    }
    log('  видео курса:', JSON.stringify(await ff.run(lib, async () => {
      const db = await YTS.store.loadAll();
      const pl = Object.values(db.sources).find(s => s.kind === 'playlist');
      const name = id => (db.sources[id] ? db.sources[id].kind : '?');
      const vs = Object.values(db.videos).filter(v => pl && (v.sources.includes(pl.id) || /Мини-курс/.test(v.title || '')));
      return { sources: Object.values(db.sources).map(s => `${s.kind}:${s.name}`), all: Object.keys(db.videos).length,
        course: vs.map(v => ({ t: (v.title || '').replace(/^.*Урок (\d+).*$/, 'урок $1'), src: v.sources.map(name).join('+'), ord: v.order, ords: v.orders, ch: v.channelHandle || v.channelId || v.channelName })) };
    })));
  }

  if (ONLY.includes('shelf')) {
    await ff.reload(lib);
    await sleep(2500);
    await ff.shot(lib, join(OUT, '03-полка.png'));
    log('сетка:', JSON.stringify(await ff.run(lib, async () => ({
      cards: document.querySelectorAll('.card').length, side: document.querySelector('#pane-main .side').innerText.replace(/\s+/g, ' ').slice(0, 300),
      first: [...document.querySelectorAll('.card')].slice(0, 3).map(c => c.innerText.replace(/\s+/g, ' ')),
    }))));
  }

  if (ONLY.includes('view')) {
    log('— окно полки 0.5.0: список «Все / Неразобранное / Полка», журнал, вид карточек, метки, порядок плейлиста (тестовые видео)');
    const ids = ['dQw4w9WgXcQ', 'jNQXAC9IVRw', '9bZkp7q19f0', 'kJQP7kiw5Fk', 'NNw_J46tojA', 'uQfPqud95mo', 'HLxSbc4Gbf0', 'aaaaaaaaaaa'];
    await ff.run(lib, async ids => {
      await browser.storage.local.clear();
      await browser.storage.session.remove('journal');
      await YTS.store.init();
      const now = new Date().toISOString();
      const set = {
        't:t_a': { id: 't_a', name: 'blender', color: '#2ba640', createdAt: now },
        't:t_b': { id: 't_b', name: 'в первую очередь', color: '#3ea6ff', createdAt: now },
        't:t_l': { id: 't_l', name: 'Создание 3D персонажа в Blender уроки', color: '#26c6da', createdAt: now },
        's:s_c': { id: 's_c', kind: 'channel', name: 'Тестовый канал', channelId: 'UCtest', handle: '@test', url: 'https://www.youtube.com/@test', tags: [], createdAt: now },
        's:s_p': { id: 's_p', kind: 'playlist', name: 'Мини-курс по созданию анимационного персонажа', playlistId: 'PLtest', tags: ['t_l'], createdAt: now },
        's:s_v': { id: 's_v', kind: 'videos', name: 'Отдельные видео', tags: [], createdAt: now },
      };
      // #1–#5 — канал (неразобранные), #6–#8 — отдельные (на полке); #3, #5, #1, #6 — ещё и плейлист, по порядку 0–3
      const plPos = { 2: 0, 4: 1, 0: 2, 5: 3 };
      ids.forEach((id, i) => {
        const sources = [i < 5 ? 's_c' : 's_v'], orders = i < 5 ? { s_c: i } : {};
        if (i in plPos) { sources.push('s_p'); orders.s_p = plPos[i]; }
        set['v:' + id] = { id, title: 'Тестовое видео ' + (i + 1), channelName: i < 5 ? 'Тестовый канал' : 'Другой канал', durationText: `${3 + i}:0${i}`, durationSec: 180 + i * 61,
          viewsText: `${i + 1} тыс.`, publishedApprox: `2026-1${i % 2}-0${i + 1}`, progress: i === 2 ? 50 : null, sources, orders,
          tags: i === 5 ? ['t_a'] : i === 6 ? ['t_b'] : [], inbox: i < 5, addedAt: now, updatedAt: now, order: i, note: '' };
      });
      await browser.storage.local.set(set);
      history.replaceState(null, '', location.pathname);
      return true;
    }, ids);
    await ff.reload(lib); await sleep(1500);
    const view = () => ff.run(lib, async () => {
      const main = document.querySelector('#pane-main'), trash = document.querySelector('#pane-trash');
      const el = main.hidden ? trash : main;
      return { pane: el.dataset.pane, head: el.querySelector('.pane-h').innerText.replace(/\s+/g, ' ').trim(),
        cards: [...el.querySelectorAll('.card')].map(c => c.querySelector('.title').textContent.replace('Тестовое видео ', '#') + (c.querySelector('.onshelf') ? '(п)' : '')).join(' '),
        sort: el.querySelector('.sort').value, hash: location.hash, journal: document.querySelector('#journalCnt').textContent,
        toast: document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').innerText.replace(/\s+/g, ' ') };
    });
    const video = id => ff.run(lib, async id => { const db = await YTS.store.loadAll(), v = db.videos[id]; return v ? { inbox: v.inbox, tags: v.tags } : db.deleted[id] ? 'в корзине' : 'нет'; }, id);
    const pickShow = s => ff.run(lib, async s => {
      document.querySelector('[data-show-menu]').click();
      await new Promise(r => setTimeout(r, 150));
      const items = [...document.querySelectorAll('#menu .mi')].map(x => x.innerText.replace(/\s+/g, ' ').trim());
      document.querySelectorAll('#menu .mi')[['all', 'in', 'shelf'].indexOf(s)].click();
      await new Promise(r => setTimeout(r, 300));
      return items;
    }, s);
    const dnd = (fromSel, toSel) => ff.run(lib, async (fromSel, toSel) => {
      const dt = new DataTransfer(), from = document.querySelector(fromSel), to = document.querySelector(toSel);
      const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      fire(from, 'dragstart'); fire(to, 'dragover');
      const hl = [...document.querySelectorAll('.drop')].map(x => x.id || x.className.split(' ')[0]);
      fire(to, 'drop'); fire(from, 'dragend');
      await new Promise(r => setTimeout(r, 400));
      return hl;
    }, fromSel, toSel);

    log('  открыто (по умолчанию «Все»):', JSON.stringify(await view()));
    log('  левая колонка:', JSON.stringify(await ff.run(lib, async () => document.querySelector('#pane-main .side').innerText.replace(/\s+/g, ' '))));
    await ff.shot(lib, join(OUT, '12-все.png'));

    // №25: длинная метка тега у источника — в несколько строк, в пределах строки источника
    log('  длинная метка у источника:', JSON.stringify(await ff.run(lib, async () => {
      const row = document.querySelector('#pane-main .row.src[data-scope="s_p"]'), chip = row.querySelector('.chip');
      const r = row.getBoundingClientRect(), c = chip.getBoundingClientRect(), cnt = row.querySelector('.cnt').getBoundingClientRect();
      return { chipH: Math.round(c.height), chipRight: Math.round(c.right), cntLeft: Math.round(cnt.left), rowRight: Math.round(r.right), fits: c.right <= cnt.left + 1 };
    })));

    await ff.run(lib, async id => { document.querySelector(`#pane-main .card[data-id="${id}"] [data-move]`).click(); return true; }, ids[0]);
    await sleep(500);
    log('  #1 кнопкой «На полку» в «Всех»:', JSON.stringify(await video(ids[0])), JSON.stringify(await view()));
    await ff.shot(lib, join(OUT, '13-на-полку-в-всех.png'));

    log('  меню списка:', JSON.stringify(await pickShow('in')));
    log('  «Неразобранное»:', JSON.stringify(await view()), JSON.stringify(await ff.run(lib, async () => (await browser.storage.local.get('settings')).settings)));
    await ff.reload(lib); await sleep(1200);
    log('  после F5 — выбор запомнился:', JSON.stringify(await view()));
    log('  выделение в неразобранном:', JSON.stringify(await ff.run(lib, async () => {
      document.querySelector('#pane-main .card .thumb').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
      await new Promise(r => setTimeout(r, 100));
      const b = document.querySelector('#selbar');
      return { hidden: b.hidden, buttons: [...b.querySelectorAll('button')].filter(x => !x.hidden).map(x => x.innerText.trim() || x.dataset.s) };
    })));
    await ff.run(lib, async () => { clearSel(); render(); return true; });
    await pickShow('shelf');
    log('  «Полка»:', JSON.stringify(await view()));
    log('  выделение на полке:', JSON.stringify(await ff.run(lib, async () => {
      document.querySelector('#pane-main .card .thumb').dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }));
      await new Promise(r => setTimeout(r, 100));
      const b = document.querySelector('#selbar');
      return { buttons: [...b.querySelectorAll('button')].filter(x => !x.hidden).map(x => x.innerText.trim() || x.dataset.s) };
    })));
    await ff.shot(lib, join(OUT, '14-полка-выделение.png'));
    await ff.run(lib, async () => { clearSel(); render(); return true; });
    await pickShow('all');

    // №28: журнал — отменить не последнее действие; сделанное после него остаётся
    await ff.run(lib, async ids => { await moveTo([ids[1]], 'shelf'); await addTag([ids[1]], 't_b'); await setProg([ids[3]], 100); return true; }, ids);
    await sleep(400);
    log('  после «На полку» #2, тега #2 и «просмотрено» #4:', JSON.stringify(await video(ids[1])), JSON.stringify(await view()));
    await ff.run(lib, async () => { document.querySelector('#journalBtn').click(); return true; });
    await sleep(300);
    log('  журнал:', JSON.stringify(await ff.run(lib, async () => [...document.querySelectorAll('.jrow')].map(r => r.innerText.replace(/\s+/g, ' ').trim()))));
    await ff.shot(lib, join(OUT, '15-журнал.png'));
    // отменить «На полку» #2 (третья строка сверху: новые — сверху)
    await ff.run(lib, async () => { document.querySelectorAll('.jrow')[2].querySelector('[data-j]').click(); return true; });
    await sleep(500);
    log('  отменили «На полку» #2 — тег остался:', JSON.stringify(await video(ids[1])), JSON.stringify(await ff.run(lib, async () => [...document.querySelectorAll('.jrow')].map(r => r.innerText.replace(/\s+/g, ' ').trim()))));
    await ff.shot(lib, join(OUT, '16-журнал-отменено.png'));
    await ff.run(lib, async () => { document.querySelectorAll('.jrow')[2].querySelector('[data-j]').click(); return true; });
    await sleep(500);
    log('  «Повторить»:', JSON.stringify(await video(ids[1])));
    await ff.run(lib, async () => { closeModal(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', code: 'KeyZ', ctrlKey: true, bubbles: true })); return true; });
    await sleep(500);
    log('  Ctrl+Z — отменено последнее («просмотрено» #4):', JSON.stringify(await ff.run(lib, async id => (await YTS.store.loadAll()).videos[id].progress, ids[3])), JSON.stringify(await view()));
    // «Вернуть» в подсказке отменяет своё действие
    await ff.run(lib, async ids => { await deleteVideos([ids[6]]); return true; }, ids);
    await sleep(300);
    await ff.run(lib, async () => { document.querySelector('#toast [data-undo]').click(); return true; });
    await sleep(500);
    log('  удалили #7 и «Вернуть» в подсказке:', JSON.stringify(await video(ids[6])));

    // №27: вид карточек
    const cardMenuPick = k => ff.run(lib, async k => {
      document.querySelector('#pane-main [data-card-menu]').click();
      await new Promise(r => setTimeout(r, 150));
      const items = [...document.querySelectorAll('#menu .mi')];
      items[['thumb', 'channel', 'stats'].indexOf(k)].click();
      await new Promise(r => setTimeout(r, 300));
      const out = items.map(x => x.innerText.trim());
      closeMenu();
      return out;
    }, k);
    log('  меню вида карточек:', JSON.stringify(await cardMenuPick('thumb')));
    const cardInfo = () => ff.run(lib, async () => { const c = document.querySelector('#pane-main .card'); return { cls: c.className, img: !!c.querySelector('img'), lines: [...c.querySelectorAll('.sub')].map(x => x.innerText.trim()), h: Math.round(c.getBoundingClientRect().height) }; });
    log('  без превью:', JSON.stringify(await cardInfo()));
    await ff.shot(lib, join(OUT, '17-без-превью.png'));
    await cardMenuPick('channel'); await cardMenuPick('stats');
    log('  без превью, канала и строки просмотров:', JSON.stringify(await cardInfo()), JSON.stringify(await ff.run(lib, async () => (await browser.storage.local.get('settings')).settings.card)));
    await ff.shot(lib, join(OUT, '18-только-название.png'));
    await cardMenuPick('thumb');
    log('  превью без канала и строки:', JSON.stringify(await cardInfo()));
    await cardMenuPick('channel'); await cardMenuPick('stats');

    // №30: плейлист — по порядку плейлиста, у каждого источника свой порядок
    await ff.run(lib, async () => { document.querySelector('#pane-main .row.src[data-scope="s_p"]').click(); return true; });
    await sleep(300);
    log('  плейлист (порядок по умолчанию):', JSON.stringify(await view()), JSON.stringify(await ff.run(lib, async () => [...document.querySelectorAll('#pane-main .sort option')].map(o => o.textContent))));
    await ff.shot(lib, join(OUT, '19-плейлист.png'));
    await ff.run(lib, async () => { const s = document.querySelector('#pane-main .sort'); s.value = 'title'; s.dispatchEvent(new Event('change', { bubbles: true })); return true; });
    await sleep(300);
    await ff.run(lib, async () => { document.querySelector('#pane-main .row.src[data-scope="s_c"]').click(); return true; });
    await sleep(300);
    log('  канал:', JSON.stringify(await view()));
    await ff.run(lib, async () => { document.querySelector('#pane-main .row.src[data-scope="s_p"]').click(); return true; });
    await sleep(300);
    log('  снова плейлист — свой порядок запомнился:', JSON.stringify(await view()), JSON.stringify(await ff.run(lib, async () => (await browser.storage.local.get('settings')).settings.sorts)));
    await ff.run(lib, async () => { const s = document.querySelector('#pane-main .sort'); s.value = 'pos'; s.dispatchEvent(new Event('change', { bubbles: true })); document.querySelector('#pane-main .row[data-scope="all"]').click(); return true; });
    await sleep(300);

    // перетаскивание: видео на тег — только тег; на «Корзину» — удалить
    log('  #4 перетащили на тег «blender», подсветка:', JSON.stringify(await dnd(`#pane-main .card[data-id="${ids[3]}"]`, '#pane-main .row.tag[data-tag="t_a"]')), JSON.stringify(await video(ids[3])));
    log('  тег «в первую очередь» перетащили на #5:', JSON.stringify(await dnd('#pane-main .row.tag[data-tag="t_b"]', `#pane-main .card[data-id="${ids[4]}"]`)), JSON.stringify(await video(ids[4])));
    log('  #5 перетащили на «Корзину», подсветка:', JSON.stringify(await dnd(`#pane-main .card[data-id="${ids[4]}"]`, '#trashBtn')), JSON.stringify(await video(ids[4])));
    await ff.run(lib, async () => { document.querySelector('#trashBtn').click(); return true; });
    await sleep(400);
    log('  корзина:', JSON.stringify(await view()));
    await ff.shot(lib, join(OUT, '20-корзина.png'));
    await ff.run(lib, async () => { document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; });
    await sleep(300);
    log('  Esc — снова полка:', JSON.stringify(await view()));
    await ff.run(lib, async () => { await YTS.theme.set('light'); return true; });
    await sleep(500);
    await ff.shot(lib, join(OUT, '21-светлая.png'));
    await ff.run(lib, async () => { document.querySelector('#journalBtn').click(); return true; });
    await sleep(300);
    await ff.shot(lib, join(OUT, '22-журнал-светлая.png'));
    await ff.run(lib, async () => { closeModal(); await YTS.theme.set('dark'); return true; });
  }

  if (ONLY.includes('lists')) {
    log('— свои плейлисты: «Создать плейлист» из выделенных и из тега, перетаскивание, порядок, удаление (тестовые видео)');
    const ids = ['dQw4w9WgXcQ', 'jNQXAC9IVRw', '9bZkp7q19f0', 'kJQP7kiw5Fk', 'NNw_J46tojA', 'uQfPqud95mo'];
    const titles = ['Курс. Урок 2', 'Курс. Урок 10', 'Курс. Вводный урок', 'Курс. Урок 1', 'Другое видео', 'Ещё видео'];
    await ff.run(lib, async (ids, titles) => {
      await browser.storage.local.clear();
      await browser.storage.session.remove('journal');
      await YTS.store.init();
      const now = new Date().toISOString();
      const set = { 't:t_k': { id: 't_k', name: 'Курс BLENDER 5.0 для начинающих', color: '#8d6e63', createdAt: now },
        's:s_v': { id: 's_v', kind: 'videos', name: 'Отдельные видео', tags: [], createdAt: now } };
      ids.forEach((id, i) => { set['v:' + id] = { id, title: titles[i], channelName: 'Prokopchik Evgeniy', durationText: '10:00', viewsText: '1 тыс.', publishedApprox: '2026-0' + (i + 1) + '-01',
        sources: ['s_v'], orders: {}, tags: i < 4 ? ['t_k'] : [], inbox: true, addedAt: now, updatedAt: now, note: '' }; });
      await browser.storage.local.set(set);
      await browser.storage.local.set({ settings: { show: 'all' } });
      history.replaceState(null, '', location.pathname);
      return true;
    }, ids, titles);
    await ff.reload(lib); await sleep(1500);
    const st = () => ff.run(lib, async () => {
      const el = document.querySelector('#pane-main');
      return { scope: P.main.scope, head: el.querySelector('.chips').innerText.replace(/\s+/g, ' ').trim(), sort: el.querySelector('.sort').value,
        cards: [...el.querySelectorAll('.card .title')].map(x => x.textContent.replace('Курс. ', '')).join(' | '),
        sources: [...el.querySelectorAll('.row.src')].map(r => r.dataset.kind + ':' + r.innerText.replace(/\s+/g, ' ').trim()).join(' / '),
        edit: !!el.querySelector('input.ren'), toast: document.querySelector('#toast').hidden ? '' : document.querySelector('#toast').innerText.replace(/\s+/g, ' ') };
    });
    // отбор по тегу, порядок «по названию» (числа по значению), выделить всё → «В плейлист» → «Создать плейлист»
    await ff.run(lib, async () => {
      document.querySelector('#pane-main .row.tag[data-tag="t_k"]').click();
      await new Promise(r => setTimeout(r, 200));
      const s = document.querySelector('#pane-main .sort'); s.value = 'title'; s.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 200));
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'a', code: 'KeyA', ctrlKey: true, bubbles: true }));
      await new Promise(r => setTimeout(r, 200));
      return true;
    });
    log('  тег, по названию, выделено всё:', JSON.stringify(await st()), JSON.stringify(await ff.run(lib, async () => [...document.querySelectorAll('#selbar button')].filter(b => !b.hidden).map(b => b.innerText.trim() || b.dataset.s))));
    log('  меню «В плейлист»:', JSON.stringify(await ff.run(lib, async () => {
      document.querySelector('#selbar [data-s="lists"]').click();
      await new Promise(r => setTimeout(r, 150));
      const items = [...document.querySelectorAll('#menu .mi, #menu .mh')].map(x => x.innerText.trim());
      document.querySelector('#menu .mi').click();
      await new Promise(r => setTimeout(r, 600));
      return items;
    })));
    log('  создан плейлист (открыт, название можно ввести):', JSON.stringify(await st()));
    log('  теги нового плейлиста (общий тег видео):', JSON.stringify(await ff.run(lib, async () => {
      const s = db.sources[P.main.scope], row = document.querySelector(`#pane-main .row.src[data-scope="${P.main.scope}"]`);
      return { tags: (s.tags || []).map(id => db.tags[id].name), chips: [...row.querySelectorAll('.schips .chip')].map(c => c.innerText.trim()) };
    })));
    await ff.shot(lib, join(OUT, '40-свой-плейлист.png'));
    await ff.run(lib, async () => { const i = document.querySelector('#pane-main input.ren'); i.value = 'Курс BLENDER 5.0'; i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); await new Promise(r => setTimeout(r, 500)); return true; });
    log('  переименовали:', JSON.stringify(await st()));
    const listId = await ff.run(lib, async () => P.main.scope);
    const dnd = (fromSel, toSel) => ff.run(lib, async (fromSel, toSel) => {
      const dt = new DataTransfer(), from = document.querySelector(fromSel), to = document.querySelector(toSel);
      const fire = (el, type) => el.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }));
      fire(from, 'dragstart'); fire(to, 'dragover');
      const hl = [...document.querySelectorAll('.drop, .ins')].map(x => (x.classList.contains('ins') ? 'ins:' : 'drop:') + (x.dataset.id || x.dataset.scope || x.className.split(' ')[0]));
      fire(to, 'drop'); fire(from, 'dragend');
      await new Promise(r => setTimeout(r, 500));
      return hl;
    }, fromSel, toSel);
    log('  «Урок 10» перетащили перед «Вводный урок», подсветка:', JSON.stringify(await dnd(`#pane-main .card[data-id="${ids[1]}"]`, `#pane-main .card[data-id="${ids[2]}"]`)), JSON.stringify(await st()));
    await ff.shot(lib, join(OUT, '41-плейлист-переставили.png'));
    log('  «Вводный урок» — в конец (на пустое место):', JSON.stringify(await dnd(`#pane-main .card[data-id="${ids[2]}"]`, '#pane-main .scroll')), JSON.stringify(await st()));
    // из «Все видео» — перетащить видео на свой плейлист в источниках; из меню — убрать
    await ff.run(lib, async () => { document.querySelector('#pane-main .row[data-scope="all"]').click(); return true; });
    await sleep(300);
    log('  «Другое видео» перетащили на плейлист:', JSON.stringify(await dnd(`#pane-main .card[data-id="${ids[4]}"]`, `#pane-main .row.src[data-scope="${listId}"]`)));
    await ff.run(lib, async id => { document.querySelector(`#pane-main .row.src[data-scope="${id}"]`).click(); return true; }, listId);
    await sleep(300);
    log('  плейлист:', JSON.stringify(await st()));
    log('  меню видео в своём плейлисте:', JSON.stringify(await ff.run(lib, async id => { cardMenu('main', id, 300, 300); await new Promise(r => setTimeout(r, 150)); const out = [...document.querySelectorAll('#menu .mi, #menu .mh')].map(x => x.innerText.trim()); closeMenu(); return out; }, ids[4])));
    await ff.run(lib, async (lid, id) => { await fromList(lid, [id]); return true; }, listId, ids[4]);
    await sleep(400);
    log('  убрали «Другое видео»:', JSON.stringify(await st()));
    log('  меню тега:', JSON.stringify(await ff.run(lib, async () => { tagMenu('main', 't_k', 300, 300); await new Promise(r => setTimeout(r, 150)); const out = [...document.querySelectorAll('#menu .mi')].map(x => x.innerText.trim()); [...document.querySelectorAll('#menu .mi')].find(x => /плейлист/.test(x.innerText)).click(); await new Promise(r => setTimeout(r, 600)); return out; })));
    log('  плейлист из тега (по названию, числа по значению):', JSON.stringify(await st()));
    await ff.run(lib, async () => { document.querySelector('#pane-main input.ren')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return true; });
    await sleep(300);
    // удалить свой плейлист — видео остаются на полке; отмена из журнала возвращает его с порядком
    const lid2 = await ff.run(lib, async () => P.main.scope);
    await ff.run(lib, async id => { await deleteSource(id); return true; }, lid2);
    await sleep(500);
    log('  удалили плейлист из тега:', JSON.stringify(await st()), JSON.stringify(await ff.run(lib, async () => Object.keys((await YTS.store.loadAll()).videos).length)));
    await ff.run(lib, async () => { await undo(); return true; });
    await sleep(500);
    log('  Ctrl+Z — плейлист вернулся:', JSON.stringify(await ff.run(lib, async id => { const db = await YTS.store.loadAll(); return { name: db.sources[id] && db.sources[id].name, members: YTS.store.listMembers(db, id).map(v => v.title.replace('Курс. ', '')) }; }, lid2)));
    // много плейлистов: источники — не больше половины колонки, со своей прокруткой; теги остаются видны (Виктор, 13.12.2026)
    await ff.run(lib, async vid => { let d = await YTS.store.loadAll();
      for (let i = 1; i <= 12; i++) { await YTS.store.apply(YTS.store.createTag(d, 'тег ' + i, '#3ea6ff')); d = await YTS.store.loadAll(); }
      for (let i = 1; i <= 30; i++) { const ch = YTS.store.createList(d, 'Плейлист ' + i, [vid]); await YTS.store.apply(ch); d = await YTS.store.loadAll(); } return true; }, ids[5]);
    await sleep(800);
    const side = () => ff.run(lib, async () => {
      const r = sel => document.querySelector('#pane-main ' + sel).getBoundingClientRect();
      const sb = document.querySelector('#pane-main .sec.src .sec-b'), side = r('.side'), tags = r('.sec.tags');
      const vis = [...document.querySelectorAll('#pane-main .row.tag')].filter(x => { const b = x.getBoundingClientRect(); return b.height && b.top >= side.top && b.bottom <= side.bottom; }).length;
      return { win: innerHeight, side: Math.round(side.height), src: Math.round(r('.sec.src').height), tags: Math.round(tags.height), srcScroll: sb.scrollHeight > sb.clientHeight, tagRowsVisible: vis,
        sources: document.querySelectorAll('#pane-main .row.src').length };
    });
    log('  30 своих плейлистов:', JSON.stringify(await side()));
    await ff.shot(lib, join(OUT, '42-много-плейлистов.png'));
  }

  if (ONLY.includes('shorts')) {
    log('— Shorts и трансляции без YouTube: ссылки, даты на разных языках, разбор карточек, отметки и выбор «какие видео показывать»');
    log('  разбор:', JSON.stringify(await ff.run(lib, async () => {
      // модуль разбора YouTube в окно полки не подключён — подключить для проверки
      if (!YTS.extract) await new Promise((ok, fail) => { const s = document.createElement('script'); s.src = '../shared/yt-extract.js'; s.onload = ok; s.onerror = fail; document.head.appendChild(s); });
      const L = YTS.links, U = YTS.util, X = YTS.extract;
      const c = L.classify('https://youtube.com/shorts/yEI5jZTasYI?feature=share');
      const rel = ['3 нед. назад', 'Трансляция закончилась 1 г. назад', '2 days ago', 'Streamed 5 hours ago', 'vor 3 Wochen', 'il y a 2 mois', 'hace 1 año', 'há 4 dias', '2 settimane fa',
        '3 tygodnie temu', '2 weken geleden', 'před 3 týdny', '1 yıl önce', '3 години тому', '1 рік тому', '3週間前', '2个月前', '5일 전', '1mo ago', '2w ago', '3d ago', '5h ago', '1y ago', '10 тыс.', '1,2 тыс. просмотров', 'Запланировано на 15.12.2026, 20:00'];
      const sh = X.fromShorts({ entityId: 'shorts-shelf-item-yEI5jZTasYI', onTap: { innertubeCommand: { reelWatchEndpoint: { videoId: 'yEI5jZTasYI' } } },
        overlayMetadata: { primaryText: { content: 'Покупать софт или пиратить' }, secondRow: { metadataParts: [{ text: { content: '1,1 тыс. просмотров' } }] } } });
      const st = X.fromLockup({ contentType: 'LOCKUP_CONTENT_TYPE_VIDEO', contentId: 'AS-4IYrBIMM', contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBottomOverlayViewModel: { badges: [{ thumbnailBadgeViewModel: { text: '4:38:15' } }] } }] } },
        metadata: { lockupMetadataViewModel: { title: { content: 'Стрим' }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: 'Трансляция закончилась 3 нед. назад' } }] }, {}] } } } } });
      return { classify: c && { kind: c.kind, type: c.type, key: c.key, url: c.url }, tabUrl: L.tabUrl('https://www.youtube.com/@x/videos', 'shorts'), videoUrl: L.videoUrl('abcdefghijk', 'short'),
        rel: rel.map(s => s + ' → ' + U.relToDays(s)), shorts: sh, stream: st };
    })));
    // полка: обычное видео, Shorts и трансляция
    await ff.run(lib, async () => {
      await browser.storage.local.clear();
      await browser.storage.session.remove('journal');
      await YTS.store.init();
      const now = new Date().toISOString();
      const mk = (id, title, type, dur) => ({ id, title, channelName: 'Danil Gryzlov', durationText: dur, viewsText: '1,1 тыс.', publishedApprox: '2026-11-01', sources: [], orders: {}, tags: [], inbox: true, addedAt: now, updatedAt: now, note: '', ...(type ? { type } : {}) });
      await browser.storage.local.set({ 'v:NNw_J46tojA': mk('NNw_J46tojA', 'Обычное видео', null, '18:03'), 'v:yEI5jZTasYI': mk('yEI5jZTasYI', 'Покупать софт или пиратить', 'short', ''),
        'v:AS-4IYrBIMM': mk('AS-4IYrBIMM', 'Волк в 3D, стрим', 'live', '4:38:15'), settings: { show: 'all' } });
      history.replaceState(null, '', location.pathname);
      return true;
    });
    await ff.reload(lib); await sleep(1500);
    const grid = () => ff.run(lib, async () => [...document.querySelectorAll('#pane-main .card')].map(c => c.querySelector('.title').textContent + (c.querySelector('.vtype') ? ' [' + c.querySelector('.vtype').textContent + ']' : '')));
    log('  карточки:', JSON.stringify(await grid()), 'ссылка Shorts:', await ff.run(lib, async () => vidUrl('yEI5jZTasYI')));
    await ff.shot(lib, join(OUT, '50-shorts-трансляции.png'));
    log('  меню вида:', JSON.stringify(await ff.run(lib, async () => {
      document.querySelector('#pane-main [data-card-menu]').click();
      await new Promise(r => setTimeout(r, 150));
      const out = [...document.querySelectorAll('#menu .mi, #menu .mh')].map(x => x.innerText.replace(/\s+/g, ' ').trim());
      [...document.querySelectorAll('#menu .mi')].find(x => /^Shorts/.test(x.innerText.trim())).click();
      await new Promise(r => setTimeout(r, 300));
      closeMenu();
      return out;
    })));
    log('  Shorts скрыты:', JSON.stringify(await grid()), JSON.stringify(await ff.run(lib, async () => (await browser.storage.local.get('settings')).settings.types)));
    await ff.run(lib, async () => { await setTypes('short', true); return true; });
  }

  if (ONLY.includes('lang')) {
    // язык интерфейса — язык Firefox; английский: YTS_FF_PREFS='user_pref("intl.locale.requested", "en-US");user_pref("intl.accept_languages", "en-US, en");'
    log('— язык интерфейса:', JSON.stringify(await ff.run(lib, async () => ({ ui: browser.i18n.getUILanguage(), locale: YTS.util.locale(), lang: document.documentElement.lang,
      head: document.querySelector('header') ? document.querySelector('header').innerText.replace(/\s+/g, ' ').trim() : '', side: document.querySelector('#pane-main .side').innerText.replace(/\s+/g, ' ').trim().slice(0, 120),
      rel: [YTS.util.relTime('2026-11-01'), YTS.util.relTime(new Date(Date.now() - 3 * 86400000).toISOString())], views: [YTS.util.viewsLabel('1.2K'), YTS.util.viewsLabel('1'), YTS.util.viewsText(10805)],
      n: [YTS.util.tn('nVideos', 1), YTS.util.tn('nVideos', 5), YTS.util.tn('nVideos', 21)] }))));
    const pop = await ff.openExt('popup/popup.html');
    await ff.waitFor(pop, () => !!document.querySelector('.seg'), { timeout: 20000 });
    log('  окно кнопки:', JSON.stringify(await ff.run(pop, async () => ({ lang: document.documentElement.lang, text: document.body.innerText.replace(/\s+/g, ' ').trim().slice(0, 300) }))));
    await ff.shot(pop, join(OUT, '60-кнопка-язык.png'));
    await ff.closeTab(pop);
    await ff.shot(lib, join(OUT, '61-полка-язык.png'));
  }

  if (ONLY.includes('amoshots')) {
    // снимки для страницы на AMO: английский Firefox (YTS_FF_PREFS, см. блок lang), 1280×800; канал — YTS_SHOT_CHANNEL
    const CH = process.env.YTS_SHOT_CHANNEL || 'https://www.youtube.com/@blenderguru/videos';
    log('— снимки для AMO:', CH);
    await ff.run(lib, async () => { await browser.storage.local.clear(); await browser.storage.session.clear(); await YTS.store.init(); await browser.storage.local.set({ settings: { show: 'all', theme: 'dark' } }); return true; });
    await add([CH]);
    for (let i = 0; i < 240; i++) { const q = await queue(); const j = q && q.jobs[0]; if (j && (j.found >= 150 || q.finishedAt)) break; await sleep(1500); }
    await ff.run(lib, async () => { await browser.runtime.sendMessage({ type: 'stopQueue' }); return true; });
    await waitQueue(180000);
    log('  теги, полка, свой плейлист:', JSON.stringify(await ff.run(lib, async () => {
      const S = YTS.store; let d = await S.loadAll();
      const apply = async ch => { await S.apply(ch); d = await S.loadAll(); };
      const mk = async (name, color) => { const ch = S.createTag(d, name, color); await apply(ch); return ch.id; };
      const tg = { first: await mk('watch first', '#ff4e45'), tut: await mk('tutorial', '#3ea6ff'), model: await mk('modeling', '#66bb6a'), light: await mk('lighting', '#ffca28'), news: await mk('news', '#ab47bc') };
      const vs = Object.values(d.videos).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
      const pick = re => vs.filter(v => re.test(v.title)).map(v => v.id);
      await apply(S.addTag(d, pick(/tutorial|how to|beginner|guide/i), tg.tut));
      await apply(S.addTag(d, pick(/model|sculpt|geometry/i), tg.model));
      await apply(S.addTag(d, pick(/light|render|cycles|eevee/i), tg.light));
      await apply(S.addTag(d, pick(/news|update|blender \d|release/i), tg.news));
      await apply(S.addTag(d, vs.filter((v, i) => i % 6 === 1).slice(0, 8).map(v => v.id), tg.first));
      await apply(S.setInbox(d, vs.filter((v, i) => i % 3 === 0).map(v => v.id), false));
      await apply(S.setProgress(d, vs.filter((v, i) => i % 4 === 2).slice(0, 14).map(v => v.id), 60, 'youtube'));
      const course = pick(/donut/i).length >= 3 ? pick(/donut/i) : pick(/beginner|tutorial/i).slice(0, 8);
      if (course.length) await apply(S.createList(d, pick(/donut/i).length >= 3 ? 'Donut tutorial' : 'Beginner course', course, [tg.tut]));
      return { videos: vs.length, tagged: Object.values(d.videos).filter(v => v.tags.length).length, list: course.length,
        sample: vs.slice(0, 3).map(v => ({ views: v.viewsText, when: v.publishedText, approx: v.publishedApprox, dur: v.durationText })) };
    })));
    log('  размер страницы:', JSON.stringify(await ff.run(lib, async () => [innerWidth, innerHeight])));
    await ff.reload(lib); await sleep(4000);
    await ff.shot(lib, join(OUT, 'amo-1-shelf.png'));
    // отбор по тегу, выделение и панель внизу
    await ff.run(lib, async () => { const tgId = Object.values(db.tags).find(x => x.name === 'tutorial').id; P.main.inc = new Set([tgId]); render(); await new Promise(r => setTimeout(r, 300)); P.main.sel = new Set(P.main.vis.slice(1, 4)); render(); return true; });
    await sleep(2500);
    await ff.shot(lib, join(OUT, 'amo-2-tags-selection.png'));
    // свой плейлист и меню видео
    await ff.run(lib, async () => { clearSel(); P.main.inc.clear(); const l = Object.values(db.sources).find(s => s.kind === 'list'); if (l) P.main.scope = l.id; render(); await new Promise(r => setTimeout(r, 400));
      const c = document.querySelectorAll('#pane-main .card')[1]; if (c) { const r = c.getBoundingClientRect(); cardMenu('main', c.dataset.id, r.left + r.width - 30, r.top + 60); } return true; });
    await sleep(2500);
    await ff.shot(lib, join(OUT, 'amo-3-playlist-menu.png'));
    await ff.run(lib, async () => { closeMenu(); P.main.scope = 'all'; render(); return true; });
    // окно кнопки на странице канала
    const yt = await ff.newTab(CH);
    await sleep(6000);
    const tabId = await ff.run(lib, async () => (await browser.tabs.query({ url: '*://www.youtube.com/*' }))[0]?.id);
    const pop = await ff.openExt('popup/popup.html?tabId=' + tabId);
    await ff.waitFor(pop, () => !!document.querySelector('[data-act="addPage"]'), { timeout: 45000 });
    await sleep(800);
    const box = await ff.run(pop, async () => { const r = document.querySelector('#pin').getBoundingClientRect(); return { x: 0, y: 0, width: Math.ceil(document.body.getBoundingClientRect().width), height: Math.ceil(r.bottom + 16) }; });
    await ff.shot(pop, join(OUT, 'amo-4-popup.png'), { clip: box });
    await ff.closeTab(pop);
    await ff.closeTab(yt);
  }

  if (ONLY.includes('shortsyt')) {
    log('— Shorts и трансляции канала с YouTube: окно кнопки на вкладке Shorts → галочки вкладок → загрузка в этой вкладке (без входа)');
    await ff.run(lib, async () => { await browser.storage.local.clear(); await browser.storage.session.remove('queue'); await YTS.store.init(); return true; });
    const yt = await ff.newTab(CHANNEL.replace(/\/videos$/, '/shorts'));
    await sleep(5000);
    const tabId = await ff.run(lib, async () => (await browser.tabs.query({ url: '*://www.youtube.com/*' }))[0]?.id);
    const pop = await ff.openExt('popup/popup.html?tabId=' + tabId);
    await ff.waitFor(pop, () => !!document.querySelector('[data-ctab]'), { timeout: 45000 });
    const chips = () => ff.run(pop, async () => [...document.querySelectorAll('[data-ctab]')].map(b => b.dataset.ctab + (b.classList.contains('on') ? '✓' : '')).join(' '));
    log('  вкладки канала в окне кнопки (открыта вкладка Shorts):', await chips());
    await ff.run(pop, async () => { document.querySelector('[data-ctab="videos"]').click(); await new Promise(r => setTimeout(r, 100)); document.querySelector('[data-ctab="streams"]').click(); return true; });
    log('  выбрали Shorts и трансляции:', await chips());
    await ff.shot(pop, join(OUT, '51-кнопка-вкладки-канала.png'));
    await ff.run(pop, async () => { document.querySelector('[data-act="addPage"]').click(); return true; });
    const q = await waitQueue(8 * 60000);
    log('  задачи:', JSON.stringify(q && q.jobs.map(j => ({ name: j.name, tab: j.tab, state: j.state, found: j.found, fresh: j.fresh, error: j.error }))));
    log('  на полке:', JSON.stringify(await ff.run(lib, async () => {
      const db = await YTS.store.loadAll(), vs = Object.values(db.videos), by = {};
      for (const v of vs) { const k = v.type || 'video'; by[k] = (by[k] || 0) + 1; }
      const src = Object.values(db.sources)[0];
      const sample = k => { const v = vs.filter(x => (x.type || 'video') === k).sort((a, b) => (a.orders[src.id] ?? 1e9) - (b.orders[src.id] ?? 1e9))[0]; return v && { title: v.title.slice(0, 40), views: v.viewsText, dur: v.durationText || '', when: v.publishedText || '', approx: v.publishedApprox || '', order: v.orders[src.id] }; };
      return { by, source: src && { name: src.name, tabs: src.tabs, handle: src.handle }, short: sample('short'), live: sample('live') };
    })));
    await ff.closeTab(pop);
    await ff.reload(lib); await sleep(1500);
    await ff.shot(lib, join(OUT, '52-полка-shorts.png'));
    await ff.closeTab(yt);
  }

  if (ONLY.includes('badge')) {
    log('— галочка на значке: видео открытой вкладки на полке (YouTube, без входа)');
    const vid = 'NNw_J46tojA', other = 'jNQXAC9IVRw';
    // оба видео — не на полке (блок lists кладёт их на полку тестовыми)
    await ff.run(lib, async ids => { await browser.storage.local.remove(ids.map(id => 'v:' + id)); await browser.storage.session.remove('queue'); return true; }, [vid, other]);
    const yt = await ff.newTab(VIDEO);
    const ytTab = await ff.waitFor(lib, async () => { const t = (await browser.tabs.query({ url: '*://www.youtube.com/watch*' }))[0]; return t && t.id; }, { timeout: 60000 });
    await sleep(3000);
    const libTab = await ff.run(lib, async () => (await browser.tabs.getCurrent()).id);
    const badges = () => ff.run(lib, async (a, b) => ({ yt: await browser.action.getBadgeText({ tabId: a }), lib: await browser.action.getBadgeText({ tabId: b }) }), ytTab, libTab);
    log('  видео не на полке:', JSON.stringify(await badges()));
    await ff.run(lib, async id => { await browser.storage.local.set({ ['v:' + id]: { id, title: 'тест', sources: [], tags: [], inbox: true, addedAt: new Date().toISOString() } }); return true; }, vid);
    await sleep(1200);
    log('  видео добавили на полку:', JSON.stringify(await badges()), JSON.stringify(await ff.run(lib, async a => browser.action.getBadgeBackgroundColor({ tabId: a }), ytTab)));
    // YTS_IDLE=45 — переход после выгрузки фоновой страницы (Firefox выгружает её через 30 с без событий)
    if (process.env.YTS_IDLE) { log('  ждём, пока фоновая страница выгрузится:', process.env.YTS_IDLE, 'с'); await sleep(+process.env.YTS_IDLE * 1000); }
    await ff.run(lib, async (a, id) => { await browser.tabs.update(a, { url: 'https://www.youtube.com/watch?v=' + id }); return true; }, ytTab, other);
    await sleep(6000);
    log('  во вкладке другое видео (не на полке):', JSON.stringify(await badges()));
    await ff.run(lib, async (a, id) => { await browser.tabs.update(a, { url: 'https://www.youtube.com/watch?v=' + id }); return true; }, ytTab, vid);
    await sleep(6000);
    log('  снова видео с полки:', JSON.stringify(await badges()));
    // переход внутри YouTube без перезагрузки (так YouTube переходит между видео)
    await ff.run(yt, async id => { history.pushState({}, '', '/watch?v=' + id); return true; }, other);
    await sleep(1500);
    log('  pushState на другое видео:', JSON.stringify(await badges()));
    await ff.run(yt, async id => { history.pushState({}, '', '/watch?v=' + id); return true; }, vid);
    await sleep(1500);
    log('  pushState обратно:', JSON.stringify(await badges()));
    await ff.run(lib, async id => { await browser.storage.local.remove('v:' + id); return true; }, vid);
    await sleep(1200);
    log('  видео убрали с полки:', JSON.stringify(await badges()));
    await ff.closeTab(yt);
  }

  if (ONLY.includes('popup')) {
    log('— окно кнопки: после «Добавить» — ход загрузки; открыто снова — сразу форма с итогом строкой (видео по ссылке, YouTube)');
    await ff.run(lib, async () => { await browser.storage.session.remove('queue'); return true; });
    const popText = p => ff.run(p, async () => ({ form: !!document.querySelector('.seg'), jobs: !!document.querySelector('.jobs'),
      bar: document.querySelector('.qbar') ? document.querySelector('.qbar').innerText.replace(/\s+/g, ' ').trim() : '', btns: [...document.querySelectorAll('[data-act]')].map(b => b.dataset.act).join(',') }));
    let pop = await ff.openExt('popup/popup.html');
    await ff.waitFor(pop, () => !!document.querySelector('.seg'), { timeout: 20000 });
    await ff.run(pop, async url => {
      document.querySelector('[data-tab="list"]').click();
      await new Promise(r => setTimeout(r, 100));
      const ta = document.querySelector('#links'); ta.value = url; ta.dispatchEvent(new Event('input', { bubbles: true }));
      await new Promise(r => setTimeout(r, 100));
      document.querySelector('#addList').click();
      return true;
    }, VIDEO);
    await sleep(500);
    log('  сразу после «Добавить»:', JSON.stringify(await popText(pop)));
    await waitQueue(90000);
    await sleep(500);
    log('  загрузка закончилась, окно не закрывали:', JSON.stringify(await popText(pop)));
    await ff.shot(pop, join(OUT, '30-кнопка-после-добавления.png'));
    await ff.closeTab(pop);
    pop = await ff.openExt('popup/popup.html');
    await ff.waitFor(pop, () => !!document.querySelector('.seg'), { timeout: 20000 });
    await sleep(800);
    log('  окно открыли снова:', JSON.stringify(await popText(pop)), 'очередь:', JSON.stringify(await queue()));
    await ff.shot(pop, join(OUT, '31-кнопка-открыта-снова.png'));
    await ff.run(pop, async () => { document.querySelector('[data-act="hideq"]').click(); return true; });
    await sleep(300);
    log('  итог скрыли:', JSON.stringify(await popText(pop)));
    await ff.closeTab(pop);
    // идущая загрузка (поддельная очередь: background её не ведёт) — ход строкой над формой, «Подробнее» — весь список
    await ff.run(lib, async () => { await browser.storage.session.set({ queue: { id: 'q_t', createdAt: new Date().toISOString(), finishedAt: null,
      jobs: [{ id: 'j_1', kind: 'channel', name: 'Тестовый канал', state: 'run', found: 42, tags: [] }, { id: 'j_2', kind: 'playlist', name: 'Плейлист', state: 'wait', found: 0, tags: [] }] } }); return true; });
    pop = await ff.openExt('popup/popup.html');
    await ff.waitFor(pop, () => !!document.querySelector('.seg'), { timeout: 20000 });
    await sleep(800);
    log('  окно открыли во время загрузки:', JSON.stringify(await popText(pop)));
    await ff.shot(pop, join(OUT, '32-кнопка-идёт-загрузка.png'));
    await ff.run(pop, async () => { document.querySelector('[data-act="jobs"]').click(); return true; });
    await sleep(300);
    log('  «Подробнее»:', JSON.stringify(await popText(pop)));
    await ff.run(pop, async () => { document.querySelector('[data-act="more"]').click(); return true; });
    await sleep(300);
    log('  «Добавить ещё» во время загрузки:', JSON.stringify(await popText(pop)), 'очередь осталась:', !!(await queue()));
    await ff.closeTab(pop);
    await ff.run(lib, async () => { await browser.storage.session.remove('queue'); await browser.storage.local.remove('v:NNw_J46tojA'); return true; });
  }

  // плейлисты страницы (14.12.2026): вкладка «Плейлисты» канала → выбрать в окне кнопки; плейлист, давно добавленный
  // под другим именем, — «уже на полке»; добавить новый; «Плейлисты» библиотеки — переход из окна кнопки.
  // С YTS_PROFILE (копия профиля со входом) — только «Плейлисты» библиотеки, полка не меняется
  if (ONLY.includes('plpick')) {
    log('— плейлисты страницы: выбор в окне кнопки, «уже на полке»');
    const plState = p => ff.run(p, async () => ({
      head: (document.querySelector('.src') || document.querySelector('.empty') || document.body).innerText.replace(/\s+/g, ' ').trim().slice(0, 160),
      sum: document.querySelector('.plh') ? document.querySelector('.plh').innerText.replace(/\s+/g, ' ').trim() : '',
      secs: [...document.querySelectorAll('.plsec')].map(s => s.textContent),
      rows: [...document.querySelectorAll('.plr')].map(r => (r.classList.contains('sel') ? '☑ ' : '☐ ') + r.innerText.replace(/\s+/g, ' ').trim()),
      notes: [...document.querySelectorAll('.note')].map(n => n.textContent.slice(0, 90)),
      btn: (document.querySelector('[data-act="addPlaylists"], [data-act="pickPlaylists"]') || {}).textContent || '',
    }));
    const ytTabId = async re => ff.waitFor(lib, async re => { const t = (await browser.tabs.query({ url: '*://www.youtube.com/*' })).find(x => new RegExp(re).test(x.url) && x.status === 'complete'); return t && t.id; }, { timeout: 60000 }, re);
    if (!process.env.YTS_PROFILE) {
      await ff.run(lib, async () => { await browser.storage.local.clear(); await browser.storage.session.remove('queue'); await YTS.store.init(); return true; });
      const yt = await ff.newTab(CHANNEL.replace(/\/videos$/, '/playlists'));
      const tabId = await ytTabId('/playlists');
      await sleep(4000);
      let pop = await ff.openExt('popup/popup.html?tabId=' + tabId);
      await ff.waitFor(pop, () => { const b = document.querySelector('[data-act="pickPlaylists"]'); return !!b && !b.disabled; }, { timeout: 60000 });
      log('  окно кнопки на вкладке «Плейлисты» канала:', JSON.stringify(await plState(pop)));
      const items = await ff.run(pop, async () => S.pls.items);
      log('  плейлисты страницы:', JSON.stringify(items.map(x => `${x.title} [${x.playlistId.slice(0, 8)}…] ${x.count ?? '?'}${x.course ? ' урок.' : ''}${x.owner ? ' · ' + x.owner : ''}${x.thumbId ? ' 🖼' : ''}`)));
      // «давно добавлен и забыт»: второй плейлист страницы уже на полке, переименован
      const old = items[1] || items[0];
      await ff.run(lib, async pl => {
        const db = await YTS.store.loadAll();
        const ch = YTS.store.mergeCollected(db, { kind: 'playlist', name: pl.title, playlistId: pl.playlistId, url: 'https://www.youtube.com/playlist?list=' + pl.playlistId }, [{ id: 'aaaaaaaaaaa', title: 'тест', order: 0 }]);
        const sid = ch.stats.sourceId;
        ch.set['s:' + sid] = { ...ch.set['s:' + sid], name: 'Мой старый плейлист', renamed: true };
        await YTS.store.apply(ch);
        return true;
      }, old);
      await sleep(600);
      await ff.run(pop, async () => { document.querySelector('[data-act="pickPlaylists"]').click(); return true; });
      await sleep(400);
      log('  список (второй — давно на полке):', JSON.stringify(await plState(pop)));
      await ff.shot(pop, join(OUT, '60-кнопка-плейлисты-канала.png'));
      // добавить один новый — самый короткий
      const fresh = items.filter(x => x.playlistId !== old.playlistId && x.count != null).sort((a, b) => a.count - b.count)[0];
      await ff.run(pop, async id => { document.querySelector('[data-act="plNone"]').click(); await new Promise(r => setTimeout(r, 100)); document.querySelector(`[data-pl="${id}"]`).click(); await new Promise(r => setTimeout(r, 100)); return true; }, fresh.playlistId);
      log('  отметили один:', JSON.stringify((await plState(pop)).btn), fresh.title);
      await ff.run(pop, async () => { document.querySelector('[data-act="addPlaylists"]').click(); return true; });
      const q = await waitQueue(4 * 60000);
      log('  задачи:', JSON.stringify(q && q.jobs.map(j => ({ name: j.name, kind: j.kind, state: j.state, found: j.found, fresh: j.fresh, error: j.error }))));
      await ff.run(pop, async () => { document.querySelector('[data-act="more"]').click(); return true; });
      await sleep(500);
      log('  «Добавить ещё» — список снова:', JSON.stringify(await plState(pop)));
      await ff.shot(pop, join(OUT, '61-кнопка-плейлисты-после.png'));
      await ff.run(pop, async () => { document.querySelector('[data-act="plBack"]').click(); return true; });
      await sleep(300);
      log('  «← К каналу»:', JSON.stringify((await plState(pop)).head));
      await ff.closeTab(pop);
      await ff.closeTab(yt);
    }
    // «Плейлисты» библиотеки: с главной YouTube — ссылкой в окне кнопки (вкладка переходит, окно показывает список)
    const yt2 = await ff.newTab('https://www.youtube.com/');
    const tab2 = await ytTabId('youtube\\.com/$');
    await sleep(3000);
    const pop2 = await ff.openExt('popup/popup.html?tabId=' + tab2);
    await ff.waitFor(pop2, () => !!document.querySelector('[data-act="openFeed"]'), { timeout: 30000 });
    log('  главная YouTube:', JSON.stringify(await ff.run(pop2, async () => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300))));
    await ff.run(pop2, async () => { document.querySelector('[data-tab="page"]').click(); await new Promise(r => setTimeout(r, 100)); document.querySelector('.empty [data-act="openFeed"]').click(); return true; });
    await ff.waitFor(pop2, () => S.pls && !S.pls.loading && S.page.kind === 'playlists', { timeout: 90000 });
    log('  «Выбрать из своих плейлистов YouTube»:', JSON.stringify(await plState(pop2)));
    await ff.shot(pop2, join(OUT, '62-кнопка-плейлисты-библиотеки.png'));
    await ff.closeTab(pop2);
    await ff.closeTab(yt2);
  }

  if (ONLY.includes('store')) {
    log('— хранилище: миграция 2 → 3, слияние канала и плейлиста, отмена из журнала');
    log('  ', JSON.stringify(await ff.run(lib, async () => {
      const S = YTS.store, L = browser.storage.local;
      await L.clear();
      await L.set({
        meta: { schema: 2, createdAt: '2026-12-12T10:00:00Z', sourceOrder: ['s_c', 's_p'], tagOrder: [] },
        's:s_c': { id: 's_c', kind: 'channel', name: 'Канал', channelId: 'UCx', handle: '@kanal', tags: [] },
        's:s_p': { id: 's_p', kind: 'playlist', name: 'Курс', playlistId: 'PLx', tags: [] },
        'v:aaaaaaaaaaa': { id: 'aaaaaaaaaaa', title: 'из плейлиста, канал по id', channelId: 'UCx', tags: [], sources: ['s_p'], inbox: true, order: 3 },
        'v:bbbbbbbbbbb': { id: 'bbbbbbbbbbb', title: 'из плейлиста, канал по имени', channelName: 'Канал', tags: [], sources: ['s_p'], inbox: true, order: 1 },
        'v:ccccccccccc': { id: 'ccccccccccc', title: 'с канала', channelId: 'UCx', tags: [], sources: ['s_c'], inbox: true, order: 5 },
        'v:ddddddddddd': { id: 'ddddddddddd', title: 'чужой канал', channelId: 'UCy', channelName: 'Канал', tags: [], sources: ['s_p'], inbox: true, order: 0 },
      });
      await S.init(); await S.init();
      let db = await S.loadAll();
      const vs = id => ({ src: db.videos[id].sources.join('+'), ord: db.videos[id].orders });
      const migrated = { schema: db.meta.schema, a: vs('aaaaaaaaaaa'), b: vs('bbbbbbbbbbb'), c: vs('ccccccccccc'), d: vs('ddddddddddd') };
      // плейлист загружен заново (новый порядок) — порядок канала не трогается; новое видео канала из плейлиста — в канал
      const m1 = S.mergeCollected(db, { kind: 'playlist', playlistId: 'PLx', name: 'Курс' }, [{ id: 'ccccccccccc', order: 0 }, { id: 'aaaaaaaaaaa', order: 1 }, { id: 'eeeeeeeeeee', channelHandle: '@Kanal', order: 2 }]);
      await S.apply(m1); db = await S.loadAll();
      const afterPl = { c: vs('ccccccccccc'), a: vs('aaaaaaaaaaa'), e: vs('eeeeeeeeeee') };
      // новый канал: его видео, уже лежащие на полке, — в его источник, хотя на странице канала их нет
      const m2 = S.mergeCollected(db, { kind: 'channel', channelId: 'UCy', handle: '@other', name: 'Другой' }, [{ id: 'fffffffffff', order: 0 }]);
      await S.apply(m2); db = await S.loadAll();
      const ch2 = Object.values(db.sources).find(s => s.channelId === 'UCy').id;
      const afterCh = { linked: m2.stats.linked, d: db.videos.ddddddddddd.sources.includes(ch2), f: db.videos.fffffffffff.sources.includes(ch2) };
      // журнал: «на полку», потом тег — отмена «на полку» оставляет тег; удаление и отмена; повтор
      const tg = S.createTag(db, 'т', '#3ea6ff'); await S.apply(tg); db = await S.loadAll();
      const ch1 = S.setInbox(db, ['aaaaaaaaaaa'], false), u1 = await S.apply(ch1), d1 = S.changeDiff(ch1, u1); db = await S.loadAll();
      const ch3 = S.addTag(db, ['aaaaaaaaaaa'], tg.id), u3 = await S.apply(ch3); db = await S.loadAll();
      const r1 = S.revertDiff(await L.get(S.diffKeys(d1)), d1), ur1 = await S.apply(r1); db = await S.loadAll();
      const undone = { inbox: db.videos.aaaaaaaaaaa.inbox, tags: db.videos.aaaaaaaaaaa.tags.length, diff: d1 };
      const rd = S.changeDiff(r1, ur1), r2 = S.revertDiff(await L.get(S.diffKeys(rd)), rd); await S.apply(r2); db = await S.loadAll();
      const redone = { inbox: db.videos.aaaaaaaaaaa.inbox, tags: db.videos.aaaaaaaaaaa.tags.length };
      const chD = S.deleteVideos(db, ['bbbbbbbbbbb']), uD = await S.apply(chD), dD = S.changeDiff(chD, uD); db = await S.loadAll();
      await S.apply(S.revertDiff(await L.get(S.diffKeys(dD)), dD)); db = await S.loadAll();
      const restored = { onShelf: !!db.videos.bbbbbbbbbbb, inTrash: !!db.deleted.bbbbbbbbbbb };
      // экспорт → импорт в пустую полку: порядок по источникам сохраняется
      const file = JSON.parse(JSON.stringify(S.exportData(db)));
      await L.clear(); await S.init(); db = await S.loadAll();
      await S.apply(S.importData(db, file)); db = await S.loadAll();
      const imported = { version: file.version, a: vs('aaaaaaaaaaa') };
      await L.clear(); await S.init();
      return { migrated, afterPl, afterCh, undone, redone, restored, imported, u3: !!u3 };
    })));
  }

  if (ONLY.includes('migrate')) {
    log('— миграция схемы 1 → 2 (kept → inbox)');
    log('  ', JSON.stringify(await ff.run(lib, async () => {
      await browser.storage.local.clear();
      await browser.storage.local.set({
        meta: { schema: 1, createdAt: '2026-12-12T10:00:00Z', sourceOrder: [], tagOrder: ['t_a'] },
        't:t_a': { id: 't_a', name: 'тег', color: '#3ea6ff' },
        'v:aaaaaaaaaaa': { id: 'aaaaaaaaaaa', title: 'с тегом', tags: ['t_a'], sources: [], kept: false },
        'v:bbbbbbbbbbb': { id: 'bbbbbbbbbbb', title: 'разобрано', tags: [], sources: [], kept: true },
        'v:ccccccccccc': { id: 'ccccccccccc', title: 'новое', tags: [], sources: [], kept: false },
        'd:ddddddddddd': { at: '2026-12-12T10:00:00Z', video: { id: 'ddddddddddd', title: 'удалённое', tags: [], sources: [], kept: true } },
      });
      await YTS.store.init();
      await YTS.store.init(); // повторно — безвредно
      const all = await browser.storage.local.get(null);
      const v = id => ({ inbox: all['v:' + id].inbox, kept: 'kept' in all['v:' + id] });
      return { schema: all.meta.schema, tagged: v('aaaaaaaaaaa'), kept: v('bbbbbbbbbbb'), fresh: v('ccccccccccc'), deleted: all['d:ddddddddddd'].video.inbox };
    })));
    await ff.run(lib, async () => { await browser.storage.local.clear(); await YTS.store.init(); return true; });
  }

  if (ONLY.includes('course')) {
    log('— видео внутри плейлиста: окно кнопки → «Добавить весь плейлист»; тег при добавлении не разбирает');
    const yt = await ff.newTab(COURSE);
    await sleep(9000);
    const tabInfo = await ff.waitFor(lib, async () => { const t = (await browser.tabs.query({ url: '*://www.youtube.com/watch*' })).find(x => x.status === 'complete' && !/themeRefresh/.test(x.url)); return t && { id: t.id, url: t.url }; }, { timeout: 30000 });
    log('  вкладка:', JSON.stringify(tabInfo));
    const tabId = tabInfo.id;
    const tagId = await ff.run(lib, async () => { const ch = YTS.store.createTag(await YTS.store.loadAll(), 'курс', '#2ba640'); await YTS.store.apply(ch); return ch.id; });
    const pop = await ff.openExt('popup/popup.html?tabId=' + tabId);
    await ff.waitFor(pop, () => !!document.querySelector('[data-act="addPage"], .empty'), { timeout: 45000 });
    if (!await ff.run(pop, async () => !!document.querySelector('[data-act="playlistOfVideo"]'))) {
      log('  НЕТ кнопки плейлиста, окно:', JSON.stringify(await ff.run(pop, async () => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300))));
      await sleep(3000);
      await ff.reload(pop);
      await ff.waitFor(pop, () => !!document.querySelector('[data-act="playlistOfVideo"]'), { timeout: 20000 });
    }
    log('  окно кнопки:', JSON.stringify(await ff.run(pop, async () => document.body.innerText.replace(/\s+/g, ' ').slice(0, 400))));
    await ff.shot(pop, join(OUT, '05-кнопка-видео-в-плейлисте.png'));
    await ff.run(pop, async () => { document.querySelector('[data-act="playlistOfVideo"]').click(); return true; });
    await sleep(500);
    log('  после «весь плейлист»:', JSON.stringify(await ff.run(pop, async () => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300))));
    await ff.run(pop, async t => { document.querySelector(`[data-t="${t}"]`).click(); await new Promise(r => setTimeout(r, 200)); document.querySelector('[data-act="addPage"]').click(); return true; }, tagId);
    const q = await waitQueue(3 * 60000);
    log('  итог:', JSON.stringify(q && q.jobs.map(j => ({ s: j.state, name: j.name, found: j.found, fresh: j.fresh, err: j.error }))));
    log('  неразобранные:', JSON.stringify(await ff.run(lib, async () => {
      const db = await YTS.store.loadAll();
      const vs = Object.values(db.videos);
      return { all: vs.length, inbox: vs.filter(YTS.store.isUnsorted).length, srcTag: Object.values(db.sources).map(s => s.tags.length) };
    })));
    await ff.closeTab(pop);
    // плейлист уже на полке — кнопка на странице его видео так и говорит (14.12.2026)
    const pop2 = await ff.openExt('popup/popup.html?tabId=' + tabId);
    await ff.waitFor(pop2, () => !!document.querySelector('[data-act="playlistOfVideo"]'), { timeout: 45000 });
    log('  окно кнопки снова, плейлист на полке:', JSON.stringify(await ff.run(pop2, async () => document.querySelector('[data-act="playlistOfVideo"]').innerText.replace(/\s+/g, ' ').trim())));
    await ff.closeTab(pop2);
    await ff.closeTab(yt);
    // тег, данный на полке, разбирает
    await ff.reload(lib); await sleep(1500);
    log('  тег на полке видео не перекладывает:', JSON.stringify(await ff.run(lib, async t => {
      const id = Object.keys((await YTS.store.loadAll()).videos)[0];
      await addTag([id], t);
      await new Promise(r => setTimeout(r, 400));
      const v = (await YTS.store.loadAll()).videos[id];
      return { inbox: v.inbox, tags: v.tags.length, toast: document.querySelector('#toast').innerText };
    }, tagId)));
  }

  if (ONLY.includes('trash')) {
    log('— корзина');
    await ff.reload(lib); await sleep(1500);
    // два видео плейлиста — в корзину, через ту же функцию, что и кнопка «Удалить»
    const ids = await ff.run(lib, async () => {
      const db = await YTS.store.loadAll();
      const pl = Object.values(db.sources).find(s => s.kind === 'playlist');
      const ids = Object.values(db.videos).filter(v => pl && v.sources.includes(pl.id)).slice(0, 2).map(v => v.id);
      await deleteVideos(ids);
      return ids;
    });
    await sleep(500);
    log('  удалены:', JSON.stringify(ids), JSON.stringify(await ff.run(lib, async () => ({ toast: document.querySelector('#toast').innerText, trashCnt: document.querySelector('#trashCnt').textContent }))));
    await ff.run(lib, async () => { document.querySelector('#trashBtn').click(); return true; });
    await sleep(500);
    const view = () => ff.run(lib, async () => ({
      cards: [...document.querySelectorAll('.card')].map(c => c.dataset.id + (c.classList.contains('deleted') ? ':del' : '')),
      sort: document.querySelector('#pane-trash .sort').value, note: !!document.querySelector('#pane-trash .tnote'), chips: document.querySelector('#pane-trash .chips').innerText.replace(/\s+/g, ' '),
      empty: document.querySelector('.empty')?.innerText || '', hash: location.hash,
    }));
    log('  корзина:', JSON.stringify(await view()));
    await ff.shot(lib, join(OUT, '09-корзина.png'));
    // поиск в корзине: первое слово названия первого удалённого видео
    const word = await ff.run(lib, async id => (await YTS.store.loadAll()).deleted[id].video.title.split(/\s+/).find(w => w.length > 3), ids[0]);
    await ff.run(lib, async w => { const q = document.querySelector('#q'); q.value = w; q.dispatchEvent(new Event('input')); return true; }, word);
    await sleep(300);
    log(`  поиск «${word}»:`, JSON.stringify(await view()));
    await ff.run(lib, async () => { document.querySelector('#qClear').click(); return true; });
    // меню видео в корзине
    await ff.run(lib, async id => { cardMenu(id, 300, 300); return true; }, ids[0]);
    await sleep(300);
    log('  меню:', JSON.stringify(await ff.run(lib, async () => document.querySelector('#menu').innerText.split('\n').filter(Boolean))));
    await ff.shot(lib, join(OUT, '10-корзина-меню.png'));
    await ff.run(lib, async () => { closeMenu(); return true; });
    // новая загрузка плейлиста не возвращает видео из корзины
    await add([PLAYLIST]);
    const q = await waitQueue(12 * 60000);
    log('  повторная загрузка:', JSON.stringify(q && q.jobs.map(j => ({ s: j.state, found: j.found, fresh: j.fresh }))));
    const where = () => ff.run(lib, async ids => { const db = await YTS.store.loadAll(); return ids.map(id => `${id}:${db.videos[id] ? 'полка' : db.deleted[id] ? 'корзина' : 'нет'}`); }, ids);
    log('  после загрузки:', JSON.stringify(await where()));
    // «Вернуть на полку» — первое видео
    await ff.run(lib, async id => { await restoreVideos([id]); return true; }, ids[0]);
    await sleep(500);
    log('  вернули первое:', JSON.stringify(await where()), JSON.stringify(await ff.run(lib, async () => document.querySelector('#toast').innerText)));
    // окно кнопки на странице второго видео: «В корзине» и «Вернуть из корзины на полку»
    const yt = await ff.newTab('https://www.youtube.com/watch?v=' + ids[1]);
    const tabId = await ff.run(lib, async id => (await browser.tabs.query({ url: '*://www.youtube.com/*' })).find(t => t.url.includes(id))?.id, ids[1]);
    await ff.waitFor(lib, async id => (await browser.tabs.get(id)).status === 'complete', { timeout: 120000, every: 1000 }, tabId);
    await sleep(2000);
    const pop = await ff.openExt('popup/popup.html?tabId=' + tabId);
    // недавняя загрузка показывается итогом очереди — «Добавить ещё» ведёт к странице
    await ff.waitFor(pop, () => !!document.querySelector('[data-act="addPage"], [data-act="more"], .empty'), { timeout: 45000 });
    await ff.run(pop, async () => { document.querySelector('[data-act="more"]')?.click(); return true; });
    await ff.waitFor(pop, () => !!document.querySelector('[data-act="addPage"], .empty'), { timeout: 20000 });
    await sleep(1000);
    log('  окно кнопки:', JSON.stringify(await ff.run(pop, async () => document.body.innerText.replace(/\s+/g, ' ').slice(0, 300))));
    await ff.shot(pop, join(OUT, '11-кнопка-видео-в-корзине.png'));
    await ff.run(pop, async () => { document.querySelector('[data-act="addPage"]').click(); return true; });
    await sleep(1500);
    await waitQueue(60000);
    log('  после «Вернуть из корзины»:', JSON.stringify(await where()));
    await ff.closeTab(pop);
    await ff.closeTab(yt);
    await ff.reload(lib); await sleep(1000);
    log('  корзина после F5:', JSON.stringify(await view()));
  }

  if (ONLY.includes('theme')) {
    log('— светлая тема');
    await ff.run(lib, async () => { await YTS.theme.set('light'); return true; });
    await ff.reload(lib); await sleep(1500);
    log('  ', JSON.stringify(await ff.run(lib, async () => ({ theme: document.documentElement.dataset.theme, bg: getComputedStyle(document.body).backgroundColor, text: getComputedStyle(document.body).color }))));
    await ff.shot(lib, join(OUT, '06-светлая-тема.png'));
    await ff.run(lib, async () => { const r = document.querySelector('#moreBtn').getBoundingClientRect(); document.querySelector('#moreBtn').click(); return r.x; });
    await sleep(400);
    await ff.shot(lib, join(OUT, '07-меню-тема.png'));
    const pop = await ff.openExt('popup/popup.html');
    await sleep(1500);
    await ff.shot(pop, join(OUT, '08-кнопка-светлая.png'));
    await ff.closeTab(pop);
    await ff.run(lib, async () => { await YTS.theme.set('dark'); return true; });
  }

  if (ONLY.includes('io')) {
    log('— экспорт → очистка → импорт; удаление и «Вернуть»; тег источника');
    log('  ', JSON.stringify(await ff.run(lib, async () => {
      const S = YTS.store;
      let db = await S.loadAll();
      const before = { v: Object.keys(db.videos).length, s: Object.keys(db.sources).length, t: Object.keys(db.tags).length };
      const file = JSON.parse(JSON.stringify(S.exportData(db)));
      // источнику — тег, одно видео — удалить, второму — свой тег и «просмотрено»
      const tg = S.createTag(db, 'проверка', '#ff8c1a'); await S.apply(tg); db = await S.loadAll();
      const src = Object.values(db.sources)[0];
      await S.apply(S.updateSource(db, src.id, { tags: [tg.id] })); db = await S.loadAll();
      const ids = Object.keys(db.videos);
      const undoDel = await S.apply(S.deleteVideos(db, [ids[0]])); db = await S.loadAll();
      const afterDel = { v: Object.keys(db.videos).length, d: Object.keys(db.deleted).length };
      await S.apply(undoDel); db = await S.loadAll();
      const afterUndo = Object.keys(db.videos).length;
      await S.apply(S.addTag(db, [ids[1]], tg.id)); db = await S.loadAll(); await S.apply(S.setProgress(db, [ids[1]], 100)); db = await S.loadAll();
      const inherited = Object.values(db.videos).filter(v => S.inheritedTags(db, v).has(tg.id)).length;
      const file2 = JSON.parse(JSON.stringify(S.exportData(db)));
      await browser.storage.local.clear(); await S.init(); db = await S.loadAll();
      const ch = S.importData(db, file2); await S.apply(ch); db = await S.loadAll();
      const after = { v: Object.keys(db.videos).length, s: Object.keys(db.sources).length, t: Object.keys(db.tags).length };
      const v1 = db.videos[ids[1]];
      // повторный импорт старого файла не должен ничего потерять
      const ch2 = S.importData(db, file); await S.apply(ch2); db = await S.loadAll();
      return { before, afterDel, afterUndo, inherited, after, stats: ch.stats, v1: { tags: v1.tags.length, progress: v1.progress }, again: ch2.stats, final: Object.keys(db.videos).length };
    })));
  }

  if (ONLY.includes('tabs')) {
    log('— вкладка полки и открытие видео');
    const tabs = () => ff.run(lib, async () => (await browser.tabs.query({})).map(t => `${t.index}:${t.active ? '*' : ''}${(t.url || t.title || '?').replace(/^moz-extension:\/\/[^/]+\//, 'ext:/')}`));
    log('  вкладки:', JSON.stringify(await tabs()));
    await ff.run(lib, async () => { await browser.runtime.sendMessage({ type: 'openShelf' }); return true; });
    await sleep(800);
    log('  «Открыть полку» при открытой полке:', JSON.stringify(await tabs()));
    const hasCard = await ff.run(lib, async () => !!document.querySelector('.card'));
    if (hasCard) {
      await ff.run(lib, async () => { document.querySelector('.card .title').click(); return true; });
      await sleep(1500);
      log('  щелчок по видео:', JSON.stringify(await tabs()));
      await ff.run(lib, async () => { document.querySelectorAll('.card .title')[1]?.dispatchEvent(new MouseEvent('auxclick', { button: 1, bubbles: true })); return true; });
      await sleep(1500);
      log('  средняя кнопка:', JSON.stringify(await tabs()));
    }
    // полка закрыта → «Открыть полку» из окна кнопки открывает новую вкладку (проверка — последней: lib закрывается)
    const pop = await ff.openExt('popup/popup.html');
    await ff.closeTab(lib);
    await ff.run(pop, async () => { await browser.runtime.sendMessage({ type: 'openShelf' }); return true; });
    await sleep(1500);
    log('  полка была закрыта → «Открыть полку»:', JSON.stringify((await ff.contexts()).map(c => c.url.replace(/^moz-extension:\/\/[^/]+\//, 'ext:/'))));
  }

  const errs = ff.errors();
  log('ошибки в консоли:', errs.length ? '\n  ' + errs.join('\n  ') : 'нет');
} catch (e) {
  log('СБОЙ:', e.stack || e);
  const errs = ff.errors();
  if (errs.length) log('ошибки в консоли:\n  ' + errs.join('\n  '));
} finally {
  await ff.close();
}
