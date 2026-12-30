// 用 headless Chrome（DevTools protocol）操作網頁：真的系統（demo 一鍵登入、點擊、輸入、截圖、錄影），也用來把 HTML 動畫逐格算成影片。
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rm, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Remotion 下載的 headless Chrome（studio 跑過 npm install 和一次輸出就會有）；在各台電腦的位置自己找。沒有的話用系統的 Chrome（雲端、還沒裝 studio 的電腦）
const SYSTEM = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'];
function findChrome() {
  const base = join(dirname(fileURLToPath(import.meta.url)), '..', 'studio', 'node_modules', '.remotion', 'chrome-headless-shell');
  if (existsSync(base)) {
    for (const plat of readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
      for (const sub of readdirSync(join(base, plat), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name)) {
        // Linux 的 ARM 版檔名是 headless_shell
        const bin = ['chrome-headless-shell', 'headless_shell'].map((n) => join(base, plat, sub, n)).find((f) => existsSync(f));
        if (bin) return bin;
      }
    }
  }
  // 雲端電腦（Playwright 帶的 headless-shell）
  const pw = '/opt/pw-browsers';
  for (const name of existsSync(pw) ? readdirSync(pw).filter((n) => n.startsWith('chromium_headless_shell-')).sort().reverse() : []) {
    for (const sub of readdirSync(join(pw, name))) { const bin = join(pw, name, sub, 'chrome-headless-shell'); if (existsSync(bin)) return bin; }
  }
  const system = SYSTEM.find((f) => existsSync(f));
  if (system) return system;
  throw new Error(`找不到 headless Chrome（${base}）：先在 studio/ 跑 npm install，再用 studio 輸出一次影片讓 Remotion 下載；或裝 Google Chrome`);
}
export const CHROME = process.env.CHROME_PATH || findChrome();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// args：額外的 Chrome 參數（例如模擬相機 --use-fake-device-for-media-stream、--use-file-for-fake-video-capture=<y4m>）
// 跟系統要一個現在沒人用的連接埠（2026-12-04：原本隨機挑 9400–9799，幾個工作階段同時錄影時撞到別人的 Chrome，結果操作到別人的畫面）
function freePort() {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => { const { port } = srv.address(); srv.close(() => resolve(port)); });
  });
}

export async function launch({ width = 1440, height = 1080, port, scale = 1, args = [] } = {}) {
  port ??= await freePort();
  // 一般的 Chrome 要用自己的暫存資料夾，不然會開到使用者正在用的那一個
  const own = CHROME.includes('headless-shell') || args.some((a) => a.startsWith('--user-data-dir')) ? null : mkdtempSync(join(tmpdir(), 'kit-chrome-'));
  const proc = spawn(CHROME, [...(own ? [`--user-data-dir=${own}`, '--no-first-run', '--no-default-browser-check'] : []), '--headless', '--hide-scrollbars', '--lang=zh-TW', `--remote-debugging-port=${port}`, `--window-size=${width},${height}`, ...args, 'about:blank'], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(250);
    try {
      target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page');
    } catch {}
  }
  const tidy = () => { proc.kill(); if (own) proc.once('exit', () => rm(own, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }, () => {})); };
  if (!target) { tidy(); throw new Error(`Chrome 開不起來（${CHROME}）`); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    } else if (m.method && listeners.has(m.method)) for (const f of listeners.get(m.method)) f(m.params);
  });
  // 每個指令最多等 20 秒（換頁時偶爾會沒有回應），逾時就丟錯誤
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = ++seq;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`CDP 逾時：${method}`));
      }, 20000);
      pending.set(id, (m) => {
        clearTimeout(timer);
        resolve(m);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });
  const on = (method, f) => listeners.set(method, [...(listeners.get(method) ?? []), f]);
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 400));
    return r.result?.result?.value;
  };
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: false });
  await send('Page.enable');
  await send('Runtime.enable');
  const page = {
    send, on, evaluate, sleep,
    async goto(url, wait = 2500) { await send('Page.navigate', { url }); await sleep(wait); },
    async shot(file, opts = {}) { const r = await send('Page.captureScreenshot', { format: 'jpeg', quality: opts.quality ?? 88 }); writeFileSync(file, Buffer.from(r.result.data, 'base64')); },
    /** 元素中心（CSS 選擇器，或 text: 開頭用文字找最內層的元素） */
    async center(sel) {
      return evaluate(`(() => {
        const s = ${JSON.stringify(sel)};
        let el;
        if (s.startsWith('text:')) {
          const t = s.slice(5);
          el = [...document.querySelectorAll('button, a, span, div, li, label, td, th, input')].filter((e) => e.offsetParent !== null && (e.innerText || e.value || '').trim() === t).at(-1);
        } else el = [...document.querySelectorAll(s)].find((e) => e.offsetParent !== null);
        if (!el) return null;
        el.scrollIntoView({ block: 'nearest' });
        const r = el.getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      })()`);
    },
    async mouse(x, y, type = 'mouseMoved', button = 'none') { await send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: type === 'mouseMoved' ? 0 : 1 }); },
    async click(sel, wait = 800) {
      const c = await page.center(sel);
      if (!c) throw new Error(`找不到 ${sel}`);
      await page.mouse(c[0], c[1]);
      await page.mouse(c[0], c[1], 'mousePressed', 'left');
      await page.mouse(c[0], c[1], 'mouseReleased', 'left');
      await sleep(wait);
      return c;
    },
    async type(text, delay = 60) { for (const ch of text) { await send('Input.insertText', { text: ch }); await sleep(delay); } },
    async key(key) {
      const codes = { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40 };
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode: codes[key] });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: codes[key] });
    },
    close() { ws.close(); tidy(); },
  };
  return page;
}

// demo 系統登入：有「DEMO 一鍵登入」就按；沒有的話（2026-11-27 起拿掉了）沿用使用者用 kit/demo-login.mjs 登入存下的 cookie。
// 環境變數 ODOO_BASE 可以換成本機開發環境（例如 http://127.0.0.1:8069），一樣先用 demo-login.mjs 登入那個網址。
export const ODOO_BASE = (process.env.ODOO_BASE || 'https://demo.oneclick.tw').replace(/\/$/, '');
export async function demoLogin(page, base = ODOO_BASE) {
  await page.goto(`${base}/web/login`, 3000);
  // 指定 LOGIN_AS（別的帳號）時不按「DEMO 一鍵登入」：那顆按鈕登進的是 demo 管理員（2026-12-04 踩到）
  const oneClick = process.env.LOGIN_AS ? null : await page.center('text:DEMO 一鍵登入').catch(() => null);
  if (oneClick) { await page.click('text:DEMO 一鍵登入', 4000); return; }
  const host = new URL(base).host;
  const cache = join(dirname(fileURLToPath(import.meta.url)), '..', 'studio', '.cache');
  // LOGIN_AS=<名稱>：用另一個帳號的登入狀態（kit/demo-login.mjs 用同一個 LOGIN_AS 存的）
  const as = (process.env.LOGIN_AS || '').replace(/[^\w.-]/g, '_');
  let file = host === 'demo.oneclick.tw' ? join(cache, 'demo-cookies.json') : join(cache, `login-${host.replace(/[^\w.-]/g, '_')}.json`);
  if (as) file = file.replace(/\.json$/, `-${as}.json`);
  if (!existsSync(file)) throw new Error(`${host}${as ? `（${as}）` : ''} 還沒有登入狀態：請先執行 ${as ? `LOGIN_AS=${as} ` : ''}node kit/demo-login.mjs '${base}/web/login'，由使用者自己登入一次`);
  const { cookies } = JSON.parse(readFileSync(file, 'utf8'));
  await page.send('Network.enable');
  await page.send('Network.setCookies', { cookies: cookies.map(({ name, value, domain, path, secure, httpOnly, sameSite, expires }) => ({ name, value, domain, path, secure, httpOnly, ...(sameSite ? { sameSite } : {}), ...(expires > 0 ? { expires } : {}) })) });
  await page.goto(`${base}/odoo`, 4000);
  const href = await page.evaluate('location.href');
  if (/\/web\/login/.test(href)) throw new Error(`${host}${as ? `（${as}）` : ''} 的登入已過期：請再執行一次 ${as ? `LOGIN_AS=${as} ` : ''}node kit/demo-login.mjs '${base}/web/login'`);
}
