// Снимки страницы дополнения на addons.mozilla.org (AMO API v5, previews): загрузить и подписать.
// node dev/amo-previews.mjs [--replace] <снимок.png> …   (подписи — CAPTIONS по имени файла; без файлов — только показать)
// Снимки лежат в dist\amo\ (не в git: на них чужие превью YouTube), как их снять — docs/amo-страница.md.
import { readFileSync } from 'node:fs';
import { basename } from 'node:path';
import { call } from './amo-api.mjs';

const CAPTIONS = {
  'amo-1-shelf.png': { 'en-US': 'Your shelf: sources, tags, inbox and shelf, watch progress', ru: 'Полка: источники, теги, «Неразобранное» и «Полка», полоски просмотра' },
  'amo-2-tags-selection.png': { 'en-US': 'Filter by tags, select videos and act on them at once', ru: 'Отбор по тегам, выделение и действия сразу со многими видео' },
  'amo-3-playlist-menu.png': { 'en-US': 'Your own playlists with drag-and-drop order', ru: 'Свои плейлисты с порядком перетаскиванием' },
  'amo-4-popup.png': { 'en-US': 'Add a channel (Videos, Shorts, Live) with one click', ru: 'Канал — в один щелчок: «Видео», Shorts, «Трансляции»' },
};

const args = process.argv.slice(2), replace = args.includes('--replace'), files = args.filter(a => a !== '--replace');
const show = a => console.log(`снимков на странице: ${a.previews.length}`, a.previews.map(p => `${p.position}: ${p.caption?.['en-US'] || ''}`).join(' | '));
const addon = await call('GET');
console.log(`Дополнение: ${addon.name?.['en-US'] || JSON.stringify(addon.name)} · статус ${addon.status}`);
if (!files.length) { show(addon); process.exit(0); }
if (addon.previews.length && !replace) { show(addon); console.log('Снимки уже есть — ничего не делаю (--replace — заменить)'); process.exit(0); }
if (replace) for (const p of addon.previews) { await call('DELETE', `previews/${p.id}/`); console.log('удалён снимок', p.id); }
const sleep = ms => new Promise(r => setTimeout(r, ms));
const added = [];
for (const [pos, f] of files.entries()) {
  const fd = new FormData();
  fd.append('image', new Blob([readFileSync(f)], { type: 'image/png' }), basename(f));
  fd.append('position', String(pos));
  const p = await call('POST', 'previews/', fd);
  added.push({ id: p.id, pos, cap: CAPTIONS[basename(f)] });
  console.log(`снимок ${pos + 1}: ${basename(f)} → id ${p.id}`);
}
// AMO уменьшает картинки в фоне и при этом перезаписывает запись снимка: подпись, поставленная раньше, теряется
// (13.12.2026 так пропали 3 из 4 подписей). Поэтому подписи — после обработки и с проверкой.
for (let i = 0; i < 6; i++) {
  await sleep(10000);
  const now = (await call('GET')).previews;
  const todo = added.filter(a => a.cap && !now.find(p => p.id === a.id)?.caption);
  if (!todo.length) break;
  for (const a of todo) await call('PATCH', `previews/${a.id}/`, { position: a.pos, caption: a.cap });
  console.log('подписи:', todo.map(a => a.pos + 1).join(', '));
}
show(await call('GET'));
