// Проверка текстов: каждый ключ из t('…') / tn('…'), data-i18n*, __MSG_…__ и списка клавиш справки есть в _locales/ru/messages.json,
// в messages.json нет лишних ключей; у каждого другого языка (_locales/<язык>/messages.json) — те же ключи и те же подстановки $1…$9.
// Запуск: node dev/check-i18n.mjs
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
  for (const m of s.matchAll(/\btn?\('([A-Za-z0-9_]+)'/g)) note(m[1], f);
  for (const m of s.matchAll(/data-i18n(?:-title|-placeholder)?="([A-Za-z0-9_]+)"/g)) note(m[1], f);
  for (const m of s.matchAll(/__MSG_([A-Za-z0-9_]+)__/g)) note(m[1], f);
  for (const m of s.matchAll(/\['[^']+', '(key[A-Za-z0-9_]+)'\]/g)) note(m[1], f); // клавиши справки
  for (const m of s.matchAll(/'(help\d)'|t\('help(\d)'\)/g)) note(m[1] || 'help' + m[2], f);
}
const load = lang => JSON.parse(readFileSync(join(SRC, '_locales', lang, 'messages.json'), 'utf8'));
const msgs = load('ru');
let bad = 0;
for (const [k, fs] of used) if (!msgs[k]) { console.log(`нет ключа: ${k}  (${[...fs].join(', ')})`); bad++; }
for (const k of Object.keys(msgs)) if (!used.has(k)) console.log(`лишний ключ: ${k}`);
for (const [k, v] of Object.entries(msgs)) if (!v || typeof v.message !== 'string' || !v.message) { console.log(`пустой текст: ${k}`); bad++; }
console.log(`ru: ключей в коде: ${used.size}, в messages.json: ${Object.keys(msgs).length}${bad ? `, ошибок: ${bad}` : ', всё есть'}`);

// другие языки: те же ключи, непустые тексты, те же подстановки
const subs = s => [...new Set(String(s).match(/\$\d/g) || [])].sort().join(',');
for (const lang of readdirSync(join(SRC, '_locales')).filter(l => l !== 'ru')) {
  const m = load(lang);
  let lb = 0;
  for (const k of Object.keys(msgs)) {
    if (!m[k] || typeof m[k].message !== 'string' || !m[k].message) { console.log(`${lang}: нет текста: ${k}`); lb++; continue; }
    if (subs(m[k].message) !== subs(msgs[k].message)) { console.log(`${lang}: другие подстановки в ${k}: «${m[k].message}»`); lb++; }
  }
  for (const k of Object.keys(m)) if (!msgs[k]) { console.log(`${lang}: лишний ключ: ${k}`); lb++; }
  console.log(`${lang}: ключей ${Object.keys(m).length}${lb ? `, ошибок: ${lb}` : ', всё совпадает с ru'}`);
  bad += lb;
}
// язык по умолчанию в manifest — должен быть среди _locales
const man = JSON.parse(readFileSync(join(SRC, 'manifest.json'), 'utf8'));
if (!readdirSync(join(SRC, '_locales')).includes(man.default_locale)) { console.log(`default_locale «${man.default_locale}» нет в _locales`); bad++; }
process.exit(bad ? 1 : 0);
