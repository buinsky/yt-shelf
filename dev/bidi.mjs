// Управление Firefox по WebDriver BiDi для проверки расширения (без зависимостей: Node 22+).
// Firefox запускается с отдельным профилем, расширение ставится временно (webExtension.install).
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const FIREFOX = process.env.FIREFOX || 'C:/Program Files/Mozilla Firefox/firefox.exe';
export const EXT_ID = '{51ad9ccc-cc36-4b3b-ad77-b1dbf9c095b6}';
// YTS_EXT_UUID — uuid расширения в копии профиля (YTS_PROFILE): там он свой, записан в prefs.js при первой установке
export const EXT_UUID = process.env.YTS_EXT_UUID || '5e1f0000-0000-4000-8000-000000000001';
export const EXT_BASE = `moz-extension://${EXT_UUID}/`;
// YTS_SRC — другая папка расширения (например, копия src, пока src правится: временное дополнение читает файлы с диска)
export const SRC = process.env.YTS_SRC ? resolve(process.env.YTS_SRC) : resolve(import.meta.dirname, '..', 'src');

const PREFS = `
user_pref("extensions.webextensions.uuids", ${JSON.stringify(JSON.stringify({ [EXT_ID]: EXT_UUID }))});
user_pref("browser.shell.checkDefaultBrowser", false);
user_pref("browser.startup.page", 0);
user_pref("browser.startup.homepage_override.mstone", "ignore");
user_pref("startup.homepage_welcome_url", "");
user_pref("browser.aboutwelcome.enabled", false);
user_pref("datareporting.policy.dataSubmissionEnabled", false);
user_pref("toolkit.telemetry.reportingpolicy.firstRun", false);
user_pref("media.autoplay.default", 5);
user_pref("media.autoplay.blocking_policy", 2);
user_pref("intl.accept_languages", "ru-RU, ru");
user_pref("app.update.disabledForTesting", true);
`;

const sleep = ms => new Promise(r => setTimeout(r, ms));

export async function launch({ headless = true, profile = null, port = 9333, width = 1400, height = 900 } = {}) {
  let dir = profile, temp = false;
  if (!dir) { dir = mkdtempSync(join(tmpdir(), 'yts-ff-')); temp = true; }
  // uuid расширения нужен и в копии профиля: user.js дописывается только во временный профиль
  // YTS_FF_PREFS — дополнительные строки user_pref(...) для временного профиля (отладка сети и т.п.)
  if (temp) writeFileSync(join(dir, 'user.js'), PREFS + (process.env.YTS_FF_PREFS || ''));
  // --remote-allow-system-access: BiDi видит окна самого браузера — через них открываются страницы moz-extension://
  const args = ['-no-remote', '-profile', dir, '--remote-debugging-port', String(port), '--remote-allow-system-access', '-width', String(width), '-height', String(height)];
  if (headless) args.push('-headless');
  const proc = spawn(FIREFOX, args, { stdio: 'ignore', detached: false, env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' } });

  let ws;
  const t0 = Date.now();
  for (;;) {
    try {
      ws = await new Promise((res, rej) => {
        const s = new WebSocket(`ws://127.0.0.1:${port}/session`);
        s.onopen = () => res(s);
        s.onerror = () => rej(new Error('ws'));
      });
      break;
    } catch {
      if (Date.now() - t0 > 40000) throw new Error('Firefox не открыл WebDriver BiDi за 40 с');
      await sleep(400);
    }
  }

  let nextId = 1;
  const pending = new Map();
  const logs = [];
  ws.onmessage = e => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      if (m.type === 'error') rej(new Error(`${m.error}: ${m.message}`)); else res(m.result);
    } else if (m.type === 'event' && m.method === 'log.entryAdded') {
      logs.push(m.params);
    }
  };
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = nextId++;
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });

  await send('session.new', { capabilities: {} });
  await send('session.subscribe', { events: ['log.entryAdded'] });

  const ff = {
    send, logs, dir,
    async install(path = SRC) { return send('webExtension.install', { extensionData: { type: 'path', path } }); },
    async uninstall(extension) { return send('webExtension.uninstall', { extension }); },
    async contexts() { return (await send('browsingContext.getTree', {})).contexts; },
    async newTab(url, { background = false } = {}) {
      const { context } = await send('browsingContext.create', { type: 'tab', background });
      if (url) await ff.nav(context, url);
      return context;
    },
    async newWindow(url) {
      const { context } = await send('browsingContext.create', { type: 'window' });
      if (url) await ff.nav(context, url);
      return context;
    },
    async nav(context, url, wait = 'complete') { return send('browsingContext.navigate', { context, url, wait }); },
    // страница расширения: BiDi не переходит на moz-extension://, поэтому вкладку открывает сам браузер (gBrowser)
    async openExt(path) {
      const url = EXT_BASE + path;
      const { contexts } = await send('browsingContext.getTree', { 'moz:scope': 'chrome' });
      const win = contexts[0].context;
      const before = new Set((await ff.contexts()).map(c => c.context));
      const r = await send('script.evaluate', { target: { context: win }, awaitPromise: false, expression:
        `gBrowser.selectedTab = gBrowser.addTab(${JSON.stringify(url)}, { triggeringPrincipal: Services.scriptSecurityManager.getSystemPrincipal() }); true` });
      if (r.type === 'exception') throw new Error('gBrowser.addTab: ' + JSON.stringify(r.exceptionDetails));
      const t0 = Date.now();
      for (;;) {
        const c = (await ff.contexts()).find(c => !before.has(c.context) && c.url.startsWith(EXT_BASE));
        if (c) {
          for (let i = 0; i < 50; i++) { try { if (await ff.run(c.context, () => document.readyState === 'complete')) break; } catch { /* ещё грузится */ } await sleep(200); }
          return c.context;
        }
        if (Date.now() - t0 > 15000) throw new Error('Не открылась ' + url);
        await sleep(200);
      }
    },
    async reload(context) { return send('browsingContext.reload', { context, wait: 'complete' }); },
    async activate(context) { return send('browsingContext.activate', { context }); },
    async closeTab(context) { return send('browsingContext.close', { context }); },
    // выполнить async-функцию в странице; результат проходит через JSON
    async run(context, fn, ...args) {
      const expression = `(async () => JSON.stringify(await (${fn.toString()})(...${JSON.stringify(args)})))()`;
      const r = await send('script.evaluate', { expression, target: { context }, awaitPromise: true, resultOwnership: 'none' });
      if (r.type === 'exception') throw new Error('В странице: ' + (r.exceptionDetails?.text || JSON.stringify(r.exceptionDetails)));
      const v = r.result?.value;
      return v === undefined ? undefined : JSON.parse(v);
    },
    async waitFor(context, fn, { timeout = 15000, every = 300 } = {}, ...args) {
      const t = Date.now();
      for (;;) {
        let v; try { v = await ff.run(context, fn, ...args); } catch (e) { v = undefined; }
        if (v) return v;
        if (Date.now() - t > timeout) throw new Error('Не дождался: ' + fn.toString().slice(0, 120));
        await sleep(every);
      }
    },
    // clip — {x, y, width, height}: снять только эту часть страницы
    async shot(context, file, { full = false, clip = null } = {}) {
      const { data } = await send('browsingContext.captureScreenshot', { context, origin: full ? 'document' : 'viewport', ...(clip ? { clip: { type: 'box', ...clip } } : {}) });
      writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    },
    async click(context, x, y) {
      await send('input.performActions', { context, actions: [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: [
        { type: 'pointerMove', x: Math.round(x), y: Math.round(y) }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 }] }] });
    },
    // настоящее перетаскивание мышью: нажать в (x1, y1), провести до (x2, y2) за steps шагов, отпустить
    async drag(context, x1, y1, x2, y2, steps = 10) {
      const r = Math.round, acts = [{ type: 'pointerMove', x: r(x1), y: r(y1) }, { type: 'pointerDown', button: 0 }];
      for (let i = 1; i <= steps; i++) acts.push({ type: 'pointerMove', x: r(x1 + (x2 - x1) * i / steps), y: r(y1 + (y2 - y1) * i / steps), duration: 40 });
      acts.push({ type: 'pointerUp', button: 0 });
      await send('input.performActions', { context, actions: [{ type: 'pointer', id: 'm', parameters: { pointerType: 'mouse' }, actions: acts }] });
    },
    errors() { return logs.filter(l => l.level === 'error').map(l => `${l.source?.context || ''} ${l.text}`); },
    async close() {
      try { await send('browser.close', {}); } catch {}
      try { ws.close(); } catch {}
      await sleep(1500);
      try { proc.kill(); } catch {}
      if (temp) { for (let i = 0; i < 5; i++) { try { rmSync(dir, { recursive: true, force: true }); break; } catch { await sleep(1000); } } }
    },
  };
  return ff;
}

export { sleep };
