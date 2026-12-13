// Проверка текстов: каждый ключ из t('…'), data-i18n*, __MSG_…__ и списка клавиш справки есть в _locales/ru/messages.json,
// и в messages.json нет лишних ключей. Запуск: node dev/check-i18n.mjs
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..', 'src');
const files = [];
(function walk(d) {
  for (const n of readdirSync(d)) {
    const p = join(d, n);
    if (statSync(p).isDirectory()) { if (n !== '_locales' && n !== 'vendor') walk(p); }
    else if (/\.(js|html|json)$/.test(n)) files.push(p);
  }
})(SRC);

const used = new Map();
const note = (k, f) => { if (!used.has(k)) used.set(k, new Set()); used.get(k).add(relative(SRC, f)); };
for (const f of files) {
  const s = readFileSync(f, 'utf8');
  for (const m of s.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)) note(m[1], f);
  for (const m of s.matchAll(/data-i18n(?:-title|-placeholder)?="([A-Za-z0-9_]+)"/g)) note(m[1], f);
  for (const m of s.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) note(m[1], f);
  for (const m of s.matchAll(/\['[^']+', '(key[A-Za-z0-9_]+)'\]/g)) note(m[1], f); // клавиши справки
  for (const m of s.matchAll(/'(help\d)'|t\('help(\d)'\)/g)) note(m[1] || 'help' + m[2], f);
}
const msgs = JSON.parse(readFileSync(join(SRC, '_locales', 'ru', 'messages.json'), 'utf8'));
let bad = 0;
for (const [k, fs] of used) if (!msgs[k]) { console.log(`нет ключа: ${k}  (${[...fs].join(', ')})`); bad++; }
for (const k of Object.keys(msgs)) if (!used.has(k)) console.log(`лишний ключ: ${k}`);
for (const [k, v] of Object.entries(msgs)) if (!v || typeof v.message !== 'string' || !v.message) { console.log(`пустой текст: ${k}`); bad++; }
console.log(`ключей в коде: ${used.size}, в messages.json: ${Object.keys(msgs).length}${bad ? `, ошибок: ${bad}` : ', всё есть'}`);
process.exit(bad ? 1 : 0);
