// AMO API v5 для страницы дополнения: запрос с JWT из WEB_EXT_API_KEY / WEB_EXT_API_SECRET (те же ключи, что у web-ext sign).
// Ключи в проект не класть. Документация: https://mozilla.github.io/addons-server/topics/api/auth.html и addons.html
import { createHmac, randomUUID } from 'node:crypto';

export const GUID = '{51ad9ccc-cc36-4b3b-ad77-b1dbf9c095b6}';
export const API = `https://addons.mozilla.org/api/v5/addons/addon/${encodeURIComponent(GUID)}/`;

const key = process.env.WEB_EXT_API_KEY, secret = process.env.WEB_EXT_API_SECRET;
if (!key || !secret) { console.error('Нет WEB_EXT_API_KEY / WEB_EXT_API_SECRET'); process.exit(1); }

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function jwt() {
  const iat = Math.floor(Date.now() / 1000);
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ iss: key, jti: randomUUID(), iat, exp: iat + 60 })}`;
  return `${body}.${createHmac('sha256', secret).update(body).digest('base64url')}`;
}

// call('GET'|'PATCH'|'POST'|'DELETE', путь после addon/<guid>/ или полный URL, тело: объект (JSON) или FormData)
export async function call(method, path = '', body) {
  const url = /^https:/.test(path) ? path : API + path;
  const json = body && !(body instanceof FormData);
  const r = await fetch(url, { method, headers: { Authorization: 'JWT ' + jwt(), ...(json ? { 'Content-Type': 'application/json' } : {}) }, body: json ? JSON.stringify(body) : body });
  const text = await r.text();
  let data; try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!r.ok) throw new Error(`${method} ${path || 'addon'} → ${r.status}: ${typeof data === 'string' ? data.slice(0, 300) : JSON.stringify(data)}`);
  return data;
}
