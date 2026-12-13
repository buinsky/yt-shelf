// Обновить страницу дополнения на AMO без новой версии: поля из dev/amo-metadata.json (кроме version) — PATCH addon.
// node dev/amo-listing.mjs [--slug <адрес>] [--dry]
// Название (name) AMO берёт из манифеста только при первой загрузке, дальше — только так или в Developer Hub.
import { readFileSync } from 'node:fs';
import { call } from './amo-api.mjs';

const args = process.argv.slice(2), dry = args.includes('--dry');
const slug = args.includes('--slug') ? args[args.indexOf('--slug') + 1] : null;
const { version, ...meta } = JSON.parse(readFileSync(new URL('./amo-metadata.json', import.meta.url), 'utf8'));
const body = { ...meta, ...(slug ? { slug } : {}) };
const pick = a => ({ name: a.name, default_locale: a.default_locale, slug: a.slug, url: a.url, status: a.status, categories: a.categories, summary: Object.keys(a.summary || {}) });
console.log('было:', JSON.stringify(pick(await call('GET'))));
if (dry) { console.log('отправил бы поля:', Object.keys(body).join(', ')); process.exit(0); }
console.log('стало:', JSON.stringify(pick(await call('PATCH', '', body))));
