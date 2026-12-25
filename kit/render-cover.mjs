// Reels 首圖（縮圖）：照單集的 cover.json 套 kit/cover/cover.html，輸出 1080×1920 PNG，順便檢查安全區。
// 用法：node kit/render-cover.mjs <單集>/cover.json [輸出.png]（預設 <單集>/publish/cover.png）
// cover.json：
// {
//   "kicker": "電子發票",                       // 小標＝主關鍵字（brief.yaml search_keywords 第一個）
//   "title": ["還在手寫發票？", "30 秒開好"],     // 兩行大標題，第二行主色＋螢光筆底；每行 9 字以內
//   "before": { "label": "以前：手寫", "html": { "src": "pain/pain.html", "t": 6.2, "args": [3.126, 4.206], "crop": [x, y, w, h] } },
//   "after":  { "label": "現在：手機開", "video": { "src": "footage/phone-result-3x.mp4", "t": 3.0, "crop": [x, y, w, h] } }
// }
// 「剖面圖＋出鏡的人」版型（cover/scene.html；風格包寫 cover: { style: scene, logo, tagline, kicker }，這個品牌的片就固定用它）：
// {
//   "pack": "<風格包 id>",
//   "kicker": "馬桶漏水",                       // search_keywords 其中一個
//   "title": ["馬桶沒人用", "還一直【補水】？"],   // 兩行同一個字級，【】是重點色；每行 9 字以內，6 字左右最大
//   "scene": { "model": "toilet-tank", "t": 3, "beats": [{ "at": 0, "fault": { "flapper": "worn" }, "look": "all" }], "crop": [100, 60, 900] },   // 情境模型的一格（分鏡的寫法）；crop 只取一塊：左、上、寬（圖寬 1080）
//   "person": { "src": "footage/talk.mp4", "t": 58.8, "w": 600, "x": 560 }     // 出鏡的人：哪一格、多寬、左緣
// }
// before 用痛點動畫的某一格（html），after 用真的系統畫面（video 錄影的某一格，或 image 圖檔）；兩張卡的裁切比例最好一樣（約 0.87）。
// 另外輸出 <單集>/qa/cover-check.jpg：疊上 4:5（動態牆）、3:4（個人頁格狀）裁切線和安全區，給人看。
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { launch } from './cdp.mjs';
import { lookFor, scenePage } from './render-scene.mjs';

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

const YAML = createRequire(join(ROOT, 'studio', 'package.json'))('yaml');
const packDir = spec.pack && join(ROOT, 'packs', spec.pack);
const brand = (packDir && YAML.parse(readFileSync(join(packDir, 'pack.yaml'), 'utf8')).cover) ?? {};
const isScene = (spec.style ?? brand.style) === 'scene';

/** 情境模型的一格 → PNG */
async function sceneStill(o, w, h) {
  const file = join(tmp, 'scene.yaml'), size = [1080, Math.round((1080 * h) / w)], { t = 3, crop, ...rest } = o;
  writeFileSync(file, YAML.stringify({ seconds: t + 1, person: false, pack: spec.pack, size, ...rest }));
  const s = await scenePage(file, tmp), p = await launch({ width: s.width, height: s.height }), png = join(tmp, 'scene.png');
  try {
    await p.goto(pathToFileURL(s.page).href, 600);
    await p.evaluate(`render(${t})`);
    writeFileSync(png, Buffer.from((await p.send('Page.captureScreenshot', { format: 'png', ...(crop && { clip: { x: crop[0], y: crop[1], width: crop[2], height: Math.round((crop[2] * h) / w), scale: 1 } }) })).result.data, 'base64'));
  } finally { p.close(); }
  check(!s.issues.length, `剖面圖的版面${s.issues.length ? `：${s.issues.join('；')}` : '沒有問題'}`);
  return png;
}
/** 出鏡的人：取一格、去背、加白邊 */
function sticker(o) {
  const dirs = ['in', 'mask'].map((x) => join(tmp, x)), jpg = join(dirs[0], '00001.jpg'), png = join(tmp, 'person.png'), bin = join(here, 'segment', '.bin', 'segment');
  mkdirSync(dirs[0]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(o.t), '-i', join(ep, o.src), '-frames:v', '1', '-q:v', '1', jpg]);
  if (!existsSync(bin)) { mkdirSync(dirname(bin), { recursive: true }); execFileSync('swiftc', ['-O', join(here, 'segment', 'segment.swift'), '-o', bin]); }
  execFileSync(bin, [...dirs, 'accurate', ...(o.objects === false ? [] : ['objects'])], { stdio: 'ignore' });
  return { png, ...JSON.parse(execFileSync('uv', ['run', '--project', join(ROOT, 'media-ai'), 'python', join(here, 'segment', 'sticker.py'), jpg, join(dirs[1], '00001.png'), png], { encoding: 'utf8' })) };
}
async function sceneCover() {
  const { colors } = lookFor(spec.pack), card = spec.card ?? [60, 846, 785, 636], pad = 32;
  const scene = pathToFileURL(await sceneStill(spec.scene, card[2] - pad, card[3] - pad)).href;
  let person = null;
  if (spec.person) {
    const s = sticker(spec.person), w = spec.person.w ?? 600, h = (w * s.h) / s.w, y = spec.person.y ?? 1040;
    check(y >= 806 && y + h >= 1515, `人的頭在標題下面、身體接到底部（${Math.round(y)}–${Math.round(y + h)}；要從 806 以下開始、到 1515 以下）`);
    person = { src: pathToFileURL(s.png).href, w, x: spec.person.x ?? 540, y };
  }
  await page.goto(pathToFileURL(join(here, 'cover', 'scene.html')).href, 800);
  await page.evaluate(`renderCover(${JSON.stringify({ kicker: spec.kicker, title: spec.title, say: brand.tagline, logo: pathToFileURL(join(packDir, brand.logo)).href, scene, person, card, colors: { ink: colors.navy, accent: colors.sky, kicker: brand.kicker ?? colors.alert } })})`);
}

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
  if (isScene) await sceneCover();
  else {
    const before = await prepare(spec.before, 'before');
    const after = await prepare(spec.after, 'after');
    await page.goto(pathToFileURL(join(here, 'cover', 'cover.html')).href, 1200);
    await page.evaluate(`renderCover(${JSON.stringify({ kicker: spec.kicker, title: spec.title, before, after })})`);
  }
  await page.sleep(300);
  const shot = await page.send('Page.captureScreenshot', { format: 'png' });
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, Buffer.from(shot.result.data, 'base64'));

  // 安全區、字數、小標
  const q = readFileSync(join(ROOT, 'brand', 'quality.yaml'), 'utf8');
  const cover = q.slice(q.indexOf('\ncover:'));
  const [sx1, sy1, sx2, sy2] = JSON.parse(cover.match(/safe_box:\s*(\[[^\]]+\])/)[1]);
  const maxChars = Number(cover.match(/title_max_chars:\s*(\d+)/)[1]);
  const boxes = await page.evaluate('layoutBoxes()');
  for (const [i, a] of boxes.entries()) for (const b of isScene ? boxes.slice(i + 1) : []) if (Math.min(a.x2, b.x2) > Math.max(a.x1, b.x1) && Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1) > 0) check(false, `${a.id}和${b.id}疊在一起`);
  for (const b of boxes) {
    check(b.x1 >= sx1 && b.y1 >= sy1 && b.x2 <= sx2 && b.y2 <= sy2, `${b.id} 在安全區內（${b.x1},${b.y1}–${b.x2},${b.y2}；範圍 ${sx1},${sy1}–${sx2},${sy2}）`);
  }
  const chars = (s) => [...s].reduce((n, ch) => n + (/[A-Za-z0-9]/.test(ch) ? 0.5 : /[㐀-鿿]/.test(ch) ? 1 : 0), 0);
  const title = spec.title || [];
  check(title.length >= 1 && title.length <= 2, `標題 ${title.length} 行（要 1–2 行）`);
  for (const t of title) check(chars(t) <= maxChars, `標題「${t}」${chars(t)} 字（上限 ${maxChars}）`);
  const briefPath = join(ep, 'brief.yaml');
  const m = existsSync(briefPath) && readFileSync(briefPath, 'utf8').match(/search_keywords:\s*\[([^\]]*)\]/);
  const words = m ? m[1].split(',').map((x) => x.trim()) : [], main = words[0];
  if (isScene) check(!words.length || words.includes(spec.kicker), `小標「${spec.kicker ?? '—'}」是選題卡的關鍵字（${words.join('、')}）`);
  else {
    check(!main || spec.kicker === main, `小標「${spec.kicker ?? '—'}」是主關鍵字「${main ?? '—'}」`);
    check(!!spec.after && !spec.after.html, '「現在」那張用真的系統畫面（錄影或截圖），不用畫的');
  }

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
