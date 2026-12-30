// demo 系統登入一次，之後的錄影、探索沿用（2026-11-27 起 demo.oneclick.tw 拿掉了「DEMO 一鍵登入」）。
// 用法：node kit/demo-login.mjs [網址]；別的帳號（例如師傅）：LOGIN_AS=tech3 node kit/demo-login.mjs [網址]
//   不給網址＝demo.oneclick.tw；本機開發環境例如 node kit/demo-login.mjs 'http://127.0.0.1:8069/web/login?db=contract_demo'
//   （本機的登入狀態存 studio/.cache/login-<主機>.json；錄影時設 ODOO_BASE=http://127.0.0.1:8069 就會沿用）
// 會打開一個看得到的 Google Chrome 視窗（獨立的設定檔，不碰平常用的 Chrome），
// 由使用者自己輸入帳號密碼登入；偵測到登入成功後，只把 demo.oneclick.tw 的登入 cookie 存到
// studio/.cache/demo-cookies.json（不進 GitHub），視窗自動關掉。Claude 不輸入、不看密碼。
// cookie 過期（錄影時又跳回登入頁）就再跑一次。
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const COOKIE_FILE = join(ROOT, 'studio', '.cache', 'demo-cookies.json');
/** 每個主機各存一份：demo 沿用舊檔名，其他存 login-<主機>.json。
 *  LOGIN_AS=<名稱>（例如 tech3）：同一個主機另存一份別的帳號（例如師傅），檔名多一段 -<名稱>，Chrome 設定檔也分開（2026-12-04，派工系統教學第 2 集）。 */
const AS = (process.env.LOGIN_AS || '').replace(/[^\w.-]/g, '_');
export const cookieFileFor = (base) => {
  const host = new URL(base).host;
  const f = host === 'demo.oneclick.tw' ? COOKIE_FILE : join(ROOT, 'studio', '.cache', `login-${host.replace(/[^\w.-]/g, '_')}.json`);
  return AS ? f.replace(/\.json$/, `-${AS}.json`) : f;
};
const PROFILE = join(ROOT, 'studio', '.cache', 'demo-login-profile' + (AS ? `-${AS}` : ''));
const CHROME = process.env.CHROME_GUI_PATH || (process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const loginUrl = process.argv[2] || 'https://demo.oneclick.tw/web/login';
  const origin = new URL(loginUrl).origin;
  const file = cookieFileFor(origin);
  if (!existsSync(CHROME)) throw new Error(`找不到 Google Chrome（${CHROME}）；用 CHROME_GUI_PATH 指定`);
  mkdirSync(PROFILE, { recursive: true });
  const port = 9800 + Math.floor(Math.random() * 100);
  const proc = spawn(CHROME, [`--user-data-dir=${PROFILE}`, '--use-mock-keychain', '--no-first-run', '--no-default-browser-check',
    `--remote-debugging-port=${port}`, '--window-size=1200,900', loginUrl], { stdio: 'ignore' });
  let target;
  for (let i = 0; i < 80 && !target; i++) {
    await sleep(250);
    try { target = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page'); } catch {}
  }
  if (!target) { proc.kill(); throw new Error('Chrome 沒有開起來'); }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let seq = 0; const pending = new Map();
  ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } });
  const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  console.log(`請在跳出來的 Chrome 視窗登入 ${origin}（最多等 10 分鐘）…`);
  for (let i = 0; i < 600; i++) {
    await sleep(1000);
    const r = await send('Runtime.evaluate', { expression: 'location.href', returnByValue: true }).catch(() => null);
    const href = r?.result?.result?.value || '';
    if (href.startsWith(origin) && /\/(oneclick|odoo|web)(?!\/login)/.test(new URL(href).pathname) && !/\/web\/(login|database|reset_password|signup)/.test(href)) {
      await sleep(1500);
      const c = await send('Network.getCookies', { urls: [origin + '/'] });
      const cookies = (c.result?.cookies || []).filter((k) => k.name === 'session_id' || k.name === 'frontend_lang' || k.name === 'cids');
      if (!cookies.some((k) => k.name === 'session_id')) continue;
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, JSON.stringify({ saved: new Date().toISOString(), origin, cookies }, null, 1), { mode: 0o600 });
      console.log(`登入成功，已存好登入狀態（${file.replace(ROOT + '/', '')}）`);
      ws.close(); proc.kill();
      process.exit(0);
    }
  }
  ws.close(); proc.kill();
  throw new Error('10 分鐘內沒有偵測到登入');
}
