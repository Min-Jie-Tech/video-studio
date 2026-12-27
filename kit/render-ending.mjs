#!/usr/bin/env node
// 品牌專屬的片尾（ending.js）：畫成總覽圖、檢查看不看得清楚。只要 Node 和 Chrome，不用安裝 studio，雲端的 Claude Code 也能跑。
// 用法：
//   node kit/render-ending.mjs <資料夾>                看 12 格總覽＋全部檢查（寫出 sheet.jpg，和換了話、顏色、logo 的 variants.jpg；沒過會列出要改的，結束碼 1）
//   node kit/render-ending.mjs <資料夾> --at 1.2,1.5   只看指定的幾秒（4 格以內會放大，最多 12 格；寫出 frames.jpg）
// 資料夾裡要有：brand.json（品牌：say、ask、colors）、logo-dark.png、logo-light.png、ending.json（seconds、at、sfx、idea）、ending.js（畫法）。
// 寫法看 kit/ending/README.md，範例 kit/ending/example/。畫圖用 studio 同一份引擎（studio/src/remotion/ending/engine.ts），手機、電腦輸出的都一樣。
import { createServer } from 'node:http';
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import * as nodeModule from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = dirname(fileURLToPath(import.meta.url)), ROOT = dirname(KIT), FONTS = join(ROOT, 'studio', 'remotion-public', 'fonts');
/** 和 studio/src/model/ending.ts 的 ENDING_RULES 一樣（測試會比對）；專屬片尾可以長到 6.5 秒 */
export const RULES = { seconds: [4, 6.5], logoVisible: 2.5, askHold: 1.5, minPx: { say: 48, ask: 44, sub: 30 }, contrast: 3 };
/** 可以用的音效（library/sfx/oc/）和長度（秒）。招牌音 sting 是 OneClick 的，不給別的品牌 */
export const SOUNDS = {
  'ding-01': 0.8, 'glitch-01': 0.3, 'glitch-02': 0.6, 'impact-01': 1.3, 'impact-02': 1.6, 'notify-01': 0.2, 'notify-02': 0.8, 'pop-01': 0.2, 'pop-02': 0.1, 'riser-01': 1, 'riser-02': 0.9, 'riser-03': 0.8, 'shutter-01': 0.2,
  'swipe-01': 0.4, 'swipe-02': 0.2, 'tap-01': 0.1, 'tap-02': 0.1, 'tap-03': 0.1, 'tap-04': 0.1, 'tap-05': 0.2, 'type-01': 2.5, 'type-02': 2.5, 'whoosh-01': 0.3, 'whoosh-02': 0.2, 'whoosh-03': 0.7,
};
const NAME = { logo: 'logo', say: '那句話', ask: '聯絡方式', sub: '小字' };

function js(file) {
  if (!nodeModule.stripTypeScriptTypes) throw new Error(`Node 太舊（${process.version}），要 22.13 以上`);
  const warn = process.emitWarning; process.emitWarning = () => {};
  try { return nodeModule.stripTypeScriptTypes(readFileSync(join(ROOT, 'studio', 'src', file), 'utf8')); } finally { process.emitWarning = warn; }
}
const zoneOf = async () => (await import(`data:text/javascript;base64,${Buffer.from(js('model/safezone.ts')).toString('base64')}`)).zoneFor('all');

/** 不用跑就看得出來的問題 */
export function lint(code) {
  const out = [], bare = code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
  if (code.length > 45_000) out.push(`程式太長（${code.length} 字），45000 字以內`);
  const no = [
    [/\bMath\.random\b|\bDate\b|\bperformance\b/, '不能用亂數和時鐘（每次畫出來會不一樣）：亂數用 E.rnd(整數)，時間只看 t'],
    [/\b(fetch|XMLHttpRequest|WebSocket|EventSource|importScripts|import|eval|Function|localStorage|sessionStorage|indexedDB|navigator|window|globalThis|postMessage)\b\s*[.(\[]/, '不能連網、讀資料，或碰畫布以外的東西'],
    ...['top', 'parent', 'location'].filter((x) => !new RegExp(`\\b(?:const|let|var)\\b[^;]*\\b${x}\\b|\\([^()]*\\b${x}\\b[^()]*\\)\\s*(?:=>|\\{)`).test(bare)).map((x) => [new RegExp(`(?<![.\\w])${x}\\s*[.(\\[]`), '不能碰畫布以外的東西；是自己的變數就換個名字']),
    [/\bdocument\b(?!\.createElement\(\s*['"]canvas['"]\s*\))/, 'document 只能用來 createElement(\'canvas\')'],
    [/\b(setTimeout|setInterval|requestAnimationFrame|new\s+Worker|async|await|Promise)\b/, '不能有計時器或非同步：draw(t) 要當場畫完'],
    [/\.filter\s*=/, 'iPhone 的畫布沒有 filter（模糊）：用陰影或半透明'],
  ];
  for (const [re, why] of no) { const m = re.exec(bare); if (m) out.push(`${why}（「${m[0].trim()}」）`); }
  if (!/return\s*\{[\s\S]*draw/.test(bare)) out.push('最後要 return { draw(t) { … } }');
  return out;
}

/** ending.json 寫得對不對 */
export function checkSettings(s) {
  const out = [], { name, seconds, at, sfx, idea } = s ?? {}, [lo, hi] = RULES.seconds;
  if (!(typeof name === 'string' && name.trim().length >= 2 && name.trim().length <= 12)) out.push('name 要寫片尾的名字，2–12 個字');
  if (!(seconds >= lo && seconds <= hi)) out.push(`長度 ${seconds} 秒，要在 ${lo}–${hi} 秒`);
  if (!at || ![at.logo, at.say, at.ask].every((x) => x > 0 && x < seconds)) out.push('at 要寫 logo、say、ask 各在第幾秒站定');
  else {
    if (seconds - at.logo < RULES.logoVisible) out.push(`logo 只看得到 ${(seconds - at.logo).toFixed(1)} 秒，要 ${RULES.logoVisible} 秒以上`);
    if (seconds - at.ask < RULES.askHold) out.push(`聯絡方式只停 ${(seconds - at.ask).toFixed(1)} 秒，要 ${RULES.askHold} 秒以上`);
  }
  if (!idea || !['hero', 'action', 'scene'].every((k) => typeof idea[k] === 'string' && idea[k].trim() && idea[k].length <= 30)) out.push('idea 要寫 hero（主角）、action（動作）、scene（場景），各 30 個字以內');
  if (!Array.isArray(sfx) || sfx.length < 3 || sfx.length > 16) out.push('sfx 要 3–16 個音效');
  for (const x of Array.isArray(sfx) ? sfx : []) {
    const [t, sound, db, len] = Array.isArray(x) ? x : [], say = JSON.stringify(x);
    if (typeof t !== 'number' || typeof db !== 'number' || (len !== undefined && !(len > 0))) out.push(`音效的寫法是 [第幾秒, 名稱, 音量 dB, 只放幾秒]：${say}`);
    else if (!SOUNDS[sound]) out.push(`沒有「${sound}」這個音效`);
    else if (t < 0 || t >= seconds || db < -24 || db > 0) out.push(`音效要在片尾的時間裡、音量在 -24 到 0：${say}`);
  }
  return out;
}

const plain = (s) => String(s ?? '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
/** 換了話、LINE、顏色、logo 之後還看不看得清楚：下課後使用者自己會改，那時候沒有人幫他檢查 */
const VARIANTS = [
  { gap: 0.5, name: '換成很短的話、沒有 LINE、深藍配橘', say: '來坐坐', ask: { big: '追蹤我們看更多' }, colors: { main: '#17324D', ink: '#0F2236', accent: '#FF7A59' }, fake: 'tall', step: 0.25 },
  { gap: 0.5, name: '換成很長的話、很長的 LINE、亮黃色', say: '下雨天也不用擔心，打給我們就對了', ask: { big: '@longest-line-id-01', small: '加 LINE 找我們', line: true }, colors: { main: '#E0A100', ink: '#3A2413', accent: '#1BA9C9' }, fake: 'wide', step: 0.25 },
];

function judge(r, v, d, zone) {
  if (r.error) return [r.error];
  const out = [];
  if (r.holes.length) out.push(`第 ${r.holes.map((t) => t.toFixed(1)).join('、')} 秒沒有蓋滿畫面，會露出影片最後一格`);
  for (const p of r.parts) {
    if (p.part === 'sub' && !p.last && plain(r.parts.find((x) => x.part === 'ask')?.said.map((x) => x.s).join('')).includes(plain(v.ask.small))) continue;   // 小字和聯絡方式畫在一起
    const n = NAME[p.part], text = p.part === 'say' ? v.say : p.part === 'ask' ? v.ask.big : p.part === 'sub' ? v.ask.small : '';
    const said = (p.said ?? []).map((x) => x.s).join('');
    if (!p.last) { out.push(`${n}最後一格看不到：用 E.part('${p.part}', () => …) 包起來${p.part === 'logo' ? '畫' : '，在裡面用 E.txt 畫字，顏色也不能和底板一樣'}`); continue; }
    if (p.first < p.last * 0.9) out.push(`${n}在 at.${p.part === 'sub' ? 'ask' : p.part} 那一秒還沒出現完（只有 ${Math.round((p.first / p.last) * 100)}%）：把動作提早，或把 at 改晚`);
    if (text && !plain(said).includes(plain(text))) out.push(`${n}要照品牌的「${text}」寫，現在畫的是「${said.slice(0, 24)}」：用 E.scene.${p.part === 'say' ? 'say' : p.part === 'ask' ? 'ask.big' : 'ask.small'}，不要把字寫死`);
    const px = Math.min(...(p.said ?? []).filter((x) => plain(x.s) && plain(text).includes(plain(x.s))).map((x) => x.px));
    if (text && px < RULES.minPx[p.part] - 0.5) out.push(`${n}的字只有 ${Math.round(px)}，至少要 ${RULES.minPx[p.part]}`);
    const [x0, y0, x1, y1] = p.box, side = zone.column && y1 > zone.column.from ? Math.max(zone.right, zone.column.width) : zone.right, e = 0.003;
    const bad = [y0 < zone.top - e && `上面要在 y ${Math.ceil(zone.top * 1920)} 以下`, y1 > 1 - zone.bottom + e && `下面要在 y ${Math.floor((1 - zone.bottom) * 1920)} 以上`, x0 < zone.left - e && `左邊要在 x ${Math.ceil(zone.left * 1080)} 以右`, x1 > 1 - side + e && `右邊要在 x ${Math.floor((1 - side) * 1080)} 以左`].filter(Boolean);
    if (bad.length) out.push(`${n}會被平台的按鈕或文字擋住：${bad.join('、')}（現在 x ${Math.round(x0 * 1080)}–${Math.round(x1 * 1080)}、y ${Math.round(y0 * 1920)}–${Math.round(y1 * 1920)}）`);
    if (p.part !== 'logo' && p.mid < RULES.contrast) out.push(`${n}看不清楚：和底色的對比只有 ${p.mid.toFixed(1)}，要 ${RULES.contrast} 以上`);
    if (p.seen < (p.part === 'logo' ? 0.7 : 0.9)) out.push(`${n}有 ${Math.round((1 - p.seen) * 100)}% 看不到：和底色太接近`);
    if (p.still.some((b) => !b || b.some((x, i) => Math.abs(x - p.box[i]) > 0.02))) out.push(`${n}最後 1 秒還在動，要停住讓人看完`);
  }
  for (const [p, { k, t }] of Object.entries(r.hidden)) out.push(`${NAME[p]}在第 ${t.toFixed(1)} 秒有 ${Math.max(1, Math.round(k * 100))}% 被別的東西蓋住：站定之後要一直看得完整`);
  for (const [a, b, t] of r.over) out.push(`第 ${t.toFixed(1)} 秒${NAME[a]}和${NAME[b]}疊在一起或黏住`);
  if (d.real && r.ms > 40) out.push(`畫一格要 ${Math.round(r.ms)} 毫秒，手機會很慢：不會動的東西先畫在另一張畫布，之後直接貼`);
  return out;
}

/** 兩支片尾的長相有多像：逐格比明暗的起伏，0 完全不同、1 一樣（換顏色、深淺相反也認得出來） */
export function alike(a, b) {
  const [p, q] = [a, b].map((x) => Buffer.from(x, 'base64')), w = 18, h = 32, n = w * h;
  const edge = (buf, f) => { const o = []; for (let y = 0; y < h - 1; y++) for (let x = 0; x < w - 1; x++) { const i = f * n + y * w + x; o.push(Math.abs(buf[i] - buf[i + 1]) + Math.abs(buf[i] - buf[i + w])); } const m = o.reduce((s, v) => s + v, 0) / o.length; return o.map((v) => v - m); };
  let sum = 0;
  for (let f = 0; f < 12; f++) { const [x, y] = [edge(p, f), edge(q, f)], dot = (u, v) => u.reduce((s, k, i) => s + k * v[i], 0); sum += dot(x, y) / (Math.sqrt(dot(x, x) * dot(y, y)) || 1); }
  return sum / 12;
}

/** 範例的長相（render-ending.mjs 的 look）：照著範例改幾個字不算自己的 */
export const SAMPLE_LOOK = readFileSync(join(KIT, 'ending', 'example-look.txt'), 'utf8').trim();
/** 同一支只換品牌是 0.9，不同的在 0.3 以下（2026-12-28 量的） */
export const TOO_ALIKE = 0.6;

/**
 * 畫、檢查一支片尾。data：{ code, settings: ending.json 的內容, brand: { say, ask, colors }, logo: { dark, light }（PNG）}；times 有給就只看那幾秒。
 * others 是別的品牌的 look，太像會退。
 * 程式是別人寫的：頁面不能連外（CSP、代理），20 秒沒回應就關掉。
 */
export async function renderEnding(data, { times, others = [SAMPLE_LOOK] } = {}) {
  const { code, settings, brand } = data, { seconds, at } = settings, issues = [...lint(code), ...checkSettings(settings)];
  if (!brand.say) issues.push('品牌還沒有那句話（片尾一定要有）');
  if (!brand.ask) issues.push('品牌沒有 LINE，也沒有請觀眾做什麼');
  if (issues.length && !times) return { issues };
  const files = {
    '/': ['text/html; charset=utf-8', '<!doctype html><script type="module" src="/page.js"></script>'],
    '/page.js': ['text/javascript', readFileSync(join(KIT, 'ending', 'page.js'))], '/engine.js': ['text/javascript', js('remotion/ending/engine.ts')],
    '/sans.ttf': ['font/ttf', readFileSync(join(FONTS, 'NotoSansTC-Black.ttf'))], '/latin.ttf': ['font/ttf', readFileSync(join(FONTS, 'Manrope-Variable.ttf'))],
    '/logo-dark': ['image/png', data.logo.dark], '/logo-light': ['image/png', data.logo.light],
  };
  const server = createServer((q, s) => {
    const f = files[q.url];
    s.writeHead(f ? 200 : 404, { 'Content-Type': f?.[0] ?? 'text/plain', 'Content-Security-Policy': "default-src 'none'; script-src 'self' 'unsafe-eval'; font-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'" }).end(f?.[1]);
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const { port } = server.address(), { launch } = await import('./cdp.mjs');
  const page = await launch({ width: 600, height: 600, args: [`--proxy-server=http://127.0.0.1:9`, `--proxy-bypass-list=<-loopback>;127.0.0.1:${port}`, '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', '--disable-gpu', '--mute-audio', ...(process.getuid?.() === 0 || process.env.CLAUDE_CODE_REMOTE === 'true' ? ['--no-sandbox'] : [])] });
  const call = (f, ...a) => page.evaluate(`api.${f}(${a.map((x) => JSON.stringify(x ?? null)).join(',')})`).catch((e) => { throw new Error(/逾時/.test(e.message) ? '畫太久沒有回應：是不是有停不下來的迴圈？' : `片尾程式出錯：${/"description":"([^"]*?)(\\n|")/.exec(e.message)?.[1] ?? e.message}`); });
  try {
    await page.goto(`http://127.0.0.1:${port}/`, 0);
    for (let i = 0; i < 80 && !(await page.evaluate('Boolean(globalThis.api)')); i++) await page.sleep(50);
    const base = { fonts: [['Studio Sans', '/sans.ttf', '900'], ['Studio Latin', '/latin.ttf', '200 800']], family: 'Studio Sans', latin: 'Studio Latin' }, real = { say: brand.say, ask: brand.ask, colors: brand.colors, step: 0.1, gap: 0.25 };
    await call('boot', { ...base, code, seconds, at });
    if (times) return { issues, sheet: Buffer.from(await call('overview', real, times), 'base64') };
    const zone = await zoneOf(), first = await call('measure', real);
    issues.push(...judge(first, real, { real: true }, zone));
    if (first.error) return { issues };
    const sheet = Buffer.from(await call('overview', real), 'base64'), look = await call('look', real);
    if ((await call('steady', real)).length) issues.push('同一秒每次畫出來不一樣：不要把狀態記在外面累加，每一格都要只看 t 算出來');
    if (!(await call('logoFollows', real))) issues.push('換了 logo 畫面沒有跟著換：用 E.scene.logo.dark／light 的圖來畫，不要把 logo 重畫成寫死的圖形');
    if (others.some((x) => alike(look, x) > TOO_ALIKE)) issues.push('長得和別的品牌（或範例）太像：構圖、主角、出場的方式要換掉，不是只換顏色和圖案');
    const variants = Buffer.from(await call('variants', VARIANTS), 'base64');
    for (const v of VARIANTS) issues.push(...judge(await call('measure', v), v, {}, zone).map((x) => `${v.name}時：${x}`));
    return { issues, sheet, variants, look, ms: first.ms };
  } finally { page.close(); server.close(); }
}

export function readFolder(dir) {
  const read = (f) => { const p = join(dir, f); if (!existsSync(p)) throw new Error(`${dir} 裡沒有 ${f}`); return readFileSync(p); };
  const json = (f) => { try { return JSON.parse(read(f).toString('utf8')); } catch (e) { throw e instanceof SyntaxError ? new Error(`${f} 的格式不對：${e.message}`) : e; } };
  return { code: read('ending.js').toString('utf8'), settings: json('ending.json'), brand: json('brand.json'), logo: { dark: read('logo-dark.png'), light: read('logo-light.png') } };
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [dir, flag, list] = process.argv.slice(2);
  try {
    if (!dir || (flag && flag !== '--at')) throw new Error('用法：node kit/render-ending.mjs <資料夾> [--at 1.2,1.5]');
    const times = flag ? (list ?? '').split(',').map(Number) : undefined;
    if (times && (times.length > 12 || !times.every((x) => x >= 0))) throw new Error('--at 後面寫第幾秒，用逗號分開，最多 12 個');
    // 看範例自己的時候不和範例比
    const r = await renderEnding(readFolder(resolve(dir)), { ...(times && { times }), ...(resolve(dir) === join(KIT, 'ending', 'example') && { others: [] }) });
    if (r.sheet) { const f = join(dir, times ? 'frames.jpg' : 'sheet.jpg'); writeFileSync(f, r.sheet); console.log(`畫面：${f}`); }
    if (r.variants) { const f = join(dir, 'variants.jpg'); writeFileSync(f, r.variants); console.log(`換了話、LINE、顏色、logo 的樣子：${f}`); }
        console.log(r.issues.length ? `還有 ${r.issues.length} 個地方要改：\n${r.issues.map((x) => `- ${x}`).join('\n')}` : times ? '（這幾格沒有做檢查）' : `檢查都通過（畫一格 ${r.ms.toFixed(1)} 毫秒）`);
    process.exitCode = r.issues.length && !times ? 1 : 0;
  } catch (e) { console.error(e.message); process.exitCode = 1; }
}
