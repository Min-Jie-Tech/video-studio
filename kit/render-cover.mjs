// Reels 首圖（縮圖）：照單集的 cover.json 套 kit/cover/cover.html，輸出 1080×1920 PNG，順便檢查安全區。
// 用法：node kit/render-cover.mjs <單集>/cover.json [輸出.png]（預設 <單集>/publish/cover.png）
// cover.json：
// {
//   "kicker": "電子發票",                       // 小標＝主關鍵字（brief.yaml search_keywords 第一個）
//   "title": ["還在手寫發票？", "30 秒開好"],     // 兩行大標題，第二行主色＋螢光筆底；每行 9 字以內
//   "before": { "label": "以前：手寫", "html": { "src": "pain/pain.html", "t": 6.2, "args": [3.126, 4.206], "crop": [x, y, w, h] } },
//   "after":  { "label": "現在：手機開", "video": { "src": "footage/phone-result-3x.mp4", "t": 3.0, "crop": [x, y, w, h] } }
// }
// before 用痛點動畫的某一格（html），after 用真的系統畫面（video 錄影的某一格，或 image 圖檔）；兩張卡的裁切比例最好一樣（約 0.87）。
// 另外輸出 <單集>/qa/cover-check.jpg：疊上 4:5（動態牆）、3:4（個人頁格狀）裁切線和安全區，給人看。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { launch } from './cdp.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(here, '..');
const [specPath, outArg] = process.argv.slice(2);
if (!specPath) { console.error('用法：node kit/render-cover.mjs <單集>/cover.json [輸出.png]'); process.exit(2); }
const ep = dirname(resolve(specPath));
const spec = JSON.parse(readFileSync(specPath, 'utf8'));
const out = resolve(outArg ?? join(ep, 'publish', 'cover.png'));
const tmp = mkdtempSync(join(tmpdir(), 'kit-cover-'));
const page = await launch({ width: 1080, height: 1920 });
const results = [];
const check = (ok, msg) => results.push([ok, msg]);

/** 卡片的圖：痛點動畫的一格（html）、錄影的一格（video）或圖檔（image） */
async function prepare(v, name) {
  if (!v) return null;
  const file = join(tmp, `${name}.png`);
  if (v.html) {
    await page.goto(pathToFileURL(join(ep, v.html.src)).href, 1200);
    await page.evaluate('document.fonts.ready.then(() => true)');
    await page.evaluate(`render(${Number(v.html.t)}, ...${JSON.stringify(v.html.args || [])})`);
    const [x, y, width, height] = v.html.crop;
    const r = await page.send('Page.captureScreenshot', { format: 'png', clip: { x, y, width, height, scale: 1 } });
    writeFileSync(file, Buffer.from(r.result.data, 'base64'));
  } else if (v.video) {
    const [x, y, w, h] = v.video.crop;
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(v.video.t), '-i', join(ep, v.video.src), '-frames:v', '1', '-vf', `crop=${w}:${h}:${x}:${y}`, file]);
  } else if (v.image) {
    copyFileSync(join(ep, v.image), file);
  } else return null;
  return { label: v.label, img: pathToFileURL(file).href };
}

try {
  const before = await prepare(spec.before, 'before');
  const after = await prepare(spec.after, 'after');
  await page.goto(pathToFileURL(join(here, 'cover', 'cover.html')).href, 1200);
  await page.evaluate(`renderCover(${JSON.stringify({ kicker: spec.kicker, title: spec.title, before, after })})`);
  await page.sleep(300);
  const shot = await page.send('Page.captureScreenshot', { format: 'png' });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));

  // 安全區、字數、小標
  const q = readFileSync(join(ROOT, 'brand', 'quality.yaml'), 'utf8');
  const cover = q.slice(q.indexOf('\ncover:'));
  const [sx1, sy1, sx2, sy2] = JSON.parse(cover.match(/safe_box:\s*(\[[^\]]+\])/)[1]);
  const maxChars = Number(cover.match(/title_max_chars:\s*(\d+)/)[1]);
  for (const b of await page.evaluate('layoutBoxes()')) {
    check(b.x1 >= sx1 && b.y1 >= sy1 && b.x2 <= sx2 && b.y2 <= sy2, `${b.id} 在安全區內（${b.x1},${b.y1}–${b.x2},${b.y2}；範圍 ${sx1},${sy1}–${sx2},${sy2}）`);
  }
  const chars = (s) => [...s].reduce((n, ch) => n + (/[A-Za-z0-9]/.test(ch) ? 0.5 : /[㐀-鿿]/.test(ch) ? 1 : 0), 0);
  const title = spec.title || [];
  check(title.length >= 1 && title.length <= 2, `標題 ${title.length} 行（要 1–2 行）`);
  for (const t of title) check(chars(t) <= maxChars, `標題「${t}」${chars(t)} 字（上限 ${maxChars}）`);
  const briefPath = join(ep, 'brief.yaml');
  const m = existsSync(briefPath) && readFileSync(briefPath, 'utf8').match(/search_keywords:\s*\[([^\]]*)\]/);
  const main = m ? m[1].split(',')[0].trim() : null;
  check(!main || spec.kicker === main, `小標「${spec.kicker ?? '—'}」是主關鍵字「${main ?? '—'}」`);
  check(!!spec.after && !spec.after.html, '「現在」那張用真的系統畫面（錄影或截圖），不用畫的');

  // 檢查圖：4:5、3:4 裁切線和安全區
  await page.evaluate(`(() => {
    const add = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;z-index:99;pointer-events:none;' + css; document.body.appendChild(d); };
    add('left:0;right:0;top:0;height:285px;background:rgba(224,69,58,.35)');
    add('left:0;right:0;top:1635px;bottom:0;background:rgba(224,69,58,.35)');
    add('left:0;right:0;top:240px;height:0;border-top:6px dashed #e0453a');
    add('left:0;right:0;top:1680px;height:0;border-top:6px dashed #e0453a');
    add('left:${sx1}px;top:${sy1}px;width:${sx2 - sx1}px;height:${sy2 - sy1}px;border:6px dashed #007C8A');
  })()`);
  const chk = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
  mkdirSync(join(ep, 'qa'), { recursive: true });
  writeFileSync(join(ep, 'qa', 'cover-check.jpg'), Buffer.from(chk.result.data, 'base64'));
} finally {
  page.close();
  rmSync(tmp, { recursive: true, force: true });
}
for (const [ok, msg] of results) console.log(`${ok ? '✓' : '✗'} ${msg}`);
const fails = results.filter(([ok]) => !ok).length;
console.log(`\n${fails ? `不通過：${fails} 項` : '通過'} → ${out}（檢查圖：${join(ep, 'qa', 'cover-check.jpg')}）`);
process.exit(fails ? 1 : 0);
