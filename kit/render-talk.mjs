// 真人出鏡模板的畫面合成（DESIGN.md 14.6）：剪好的人物影片＋版型（開場大字、左右對照卡、側邊彈出的系統畫面卡片）→ 一支有原音的影片，再匯入 studio 上字幕、配樂、音效、結尾。
// 用法：node kit/render-talk.mjs <單集>/talk.json
// talk.json（路徑都相對單集資料夾）：
//   { "person": "publish/person.mp4", "out": "publish/talk.mp4", "photos": ["..jpg"],
//     （段落可以加 fx：去背特效 text_behind／halo／anime／neon／clone／echo／freeze，見 kit/talk/fx.js）
//     "segments": [ { from, to, layout: hook|compare|full|card, title?, old?, label?, beats?: [句子開始秒數…, 結束],
//                     side?: left|right, n?, of?, clip?: { src, from, crop: [x, y, w, h] } } ] }
// 秒數都是剪好的人物影片（studio 輸出、沒有字幕）上的時間；用 studio 的 captions_get 看每句的時間。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// 元件配什麼音效：讀 brand/motion.yaml 的 fx_sfx（每行「  名稱: role:用途」）
function fxSfxMap() {
  const y = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'brand', 'motion.yaml'), 'utf8');
  const block = y.split(/\n(?=\S)/).find((b) => b.startsWith('fx_sfx:')) ?? '';
  return Object.fromEntries([...block.matchAll(/^\s+(\w+):\s*role:(\w+)/gm)].map((m) => [m[1], m[2]]));
}

/** 真人版的音效事件（秒數是成片時間）：一個事件 { t, role }，role 是素材庫音效的用途（brand/motion.yaml 的 sfx_roles） */
export function sfxEvents(spec, duration = Infinity) {
  const map = fxSfxMap();
  const ev = [];
  const add = (t, role) => role && t >= 0 && t < duration && ev.push({ t: Math.round(t * 100) / 100, role });
  spec.segments.forEach((s, i) => {
    const prev = spec.segments[i - 1];
    // 人物的框有變（滿版 ↔ 卡片、換邊）就配「咻」，峰值在移動中間
    const box = (x) => (!x || x.layout === 'hook' || x.layout === 'full' ? 'full' : x.layout === 'card' ? `card-${x.side ?? 'right'}` : x.layout);
    if (prev && box(prev) !== box(s)) add(s.from + 0.17, 'whoosh');
    if (s.layout === 'hook') add(s.from + 0.1, 'pop');
    if (s.layout === 'card') add(s.from + 0.18, 'pop');
    if (s.layout === 'compare' && s.old === 'photos-chat-files' && s.beats) {
      const [b1, b2, b3] = s.beats;
      add(b1 + 1.6, 'pop'); add(b2 + 0.9, 'glitch'); add(b3 + 0.4, 'glitch');
    }
    for (const w of s.widgets ?? []) {
      const at = s.from + (w.at ?? 0), role = map[w.kind];
      if (w.kind === 'checklist') (w.steps ?? []).forEach((x) => add(at + x, role ?? 'tap'));
      else if (w.kind === 'growth') add(at + 1.6, role ?? 'riser');
      else if (w.kind === 'ring') add(at + 1.5, role ?? 'ding');
      else if (w.kind === 'tierList') add(at + 0.25, role ?? 'swipe');
      else if (w.kind === 'notifStack') (w.args?.[0] ?? []).forEach((_, k) => add(at + k * (w.args?.[3]?.gap ?? 0.45), role ?? 'notify'));
      else if (w.kind === 'beforeAfter') add(at + (w.args?.[4]?.wait ?? 0.6) + (w.args?.[4]?.sweep ?? 1.2) / 2, role ?? 'whoosh');
      else if (w.kind === 'followCard') add(at + (w.args?.[2]?.tap ?? 1.0), role ?? 'tap');
      else if (w.kind === 'commentBox') add(at + 0.6 + [...(w.args?.[0] ?? '')].length * 0.18, role ?? 'tap');
      else add(at, role ?? 'pop');
    }
    const kind = s.fx && (typeof s.fx === 'string' ? s.fx : s.fx.kind);
    if (kind === 'anime') add(s.from + 0.1, 'impact');
    if (kind === 'freeze') add(s.from + 0.02, 'shutter');
    if (kind === 'halo') add(s.from + 0.3, 'riser');
    if (kind === 'clone') add(s.from + 0.15, 'pop');
    if (kind === 'text_behind') add(s.from + 0.05, 'pop');
  });
  // 同一個時間點（0.1 秒內）最多兩個音效（brand/motion.yaml 的 sfx_density）；太多時留重要的：重擊、咻、上升音 > 叮、故障 > 通知、滑動 > 彈出 > 點擊
  const RANK = { impact: 0, whoosh: 1, riser: 1, shutter: 1, sting: 1, ding: 2, glitch: 2, notify: 3, swipe: 3, type: 3, pop: 4, tap: 5 };
  const rank = (e) => RANK[e.role] ?? 4;
  const byImportance = [...ev].sort((a, b) => rank(a) - rank(b) || a.t - b.t);
  const kept = [];
  for (const e of byImportance) if (kept.filter((x) => Math.abs(x.t - e.t) < 0.1).length < 2) kept.push(e);
  return kept.sort((a, b) => a.t - b.t || rank(a) - rank(b));
}

const specPath = process.argv[2];
if (import.meta.url !== pathToFileURL(process.argv[1] ?? '').href) {
  // 被 import（測試用）時不執行
} else {
if (!specPath) {
  console.log('用法：node kit/render-talk.mjs <單集>/talk.json');
  process.exit(1);
}
const here = dirname(fileURLToPath(import.meta.url));
const epDir = dirname(resolve(specPath));
const spec = JSON.parse(readFileSync(specPath, 'utf8'));
const abs = (p) => resolve(epDir, p);
const work = mkdtempSync(join(tmpdir(), 'talk-'));
const ff = (args) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const probe = (f) => Number(execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]).toString());
try {
  // 1. 人物影片拆成影格
  const personDir = join(work, 'person');
  mkdirSync(personDir);
  ff(['-i', abs(spec.person), '-vf', 'fps=30,scale=1080:1920', '-q:v', '3', join(personDir, '%05d.jpg')]);
  const personFrames = readdirSync(personDir).length;
  const duration = Math.min(probe(abs(spec.person)), personFrames / 30, spec.until ?? Infinity);   // until：只算到第幾秒（測試用）
  // 2. 卡片影片：裁出卡片範圍、拆成影格
  const segments = spec.segments.map((s, i) => {
    if (s.layout !== 'card') return s;
    const dir = join(work, `card${i}`);
    mkdirSync(dir);
    const [x, y, w, h] = s.clip.crop;
    ff(['-ss', String(s.clip.from), '-t', String(s.to - s.from + 0.2), '-i', abs(s.clip.src), '-vf', `fps=30,crop=${w}:${h}:${x}:${y},scale=800:-2`, '-q:v', '3', join(dir, '%05d.jpg')]);
    return { ...s, dir: pathToFileURL(dir).href, frames: readdirSync(dir).length };
  });
  // 去背：有段落用 fx 才跑（macOS 內建 Vision，第一次會先編譯 kit/segment/segment.swift）
  let maskDir;
  if (spec.segments.some((s) => s.fx)) {
    const bin = join(here, 'segment', '.bin', 'segment');
    if (!existsSync(bin)) {
      mkdirSync(dirname(bin), { recursive: true });
      execFileSync('swiftc', ['-O', join(here, 'segment', 'segment.swift'), '-o', bin], { stdio: 'inherit' });
    }
    // 遮罩快取在單集的 work/（人物影片沒變就沿用）；只去背有 fx 的段落、只到 until（2026-11-27：測試時不用每次全片重跑）
    const st = statSync(abs(spec.person));
    maskDir = join(epDir, 'work', `mask-${st.size}-${Math.round(st.mtimeMs)}`);
    mkdirSync(maskDir, { recursive: true });
    const lastFrame = Math.min(personFrames, Math.ceil(duration * 30));
    const need = new Set();
    for (const s of spec.segments.filter((x) => x.fx)) for (let i = Math.max(0, Math.floor(s.from * 30)); i < Math.min(lastFrame, Math.ceil(s.to * 30)); i++) need.add(i);
    const name = (i) => String(i + 1).padStart(5, '0');
    const todo = [...need].filter((i) => !existsSync(join(maskDir, `${name(i)}.png`)));
    if (todo.length) {
      const inDir = join(work, 'mask-in');
      mkdirSync(inDir);
      for (const i of todo) symlinkSync(join(personDir, `${name(i)}.jpg`), join(inDir, `${name(i)}.jpg`));
      execFileSync(bin, [inDir, maskDir, 'accurate'], { stdio: 'inherit' });
    }
    console.log(`去背：要 ${need.size} 格，沿用快取 ${need.size - todo.length} 格（${relative(epDir, maskDir)}）`);
  }
  const data = { ...spec, segments, personDir: pathToFileURL(personDir).href, personFrames, ...(maskDir && { maskDir: pathToFileURL(maskDir).href }), photos: (spec.photos ?? []).map((p) => pathToFileURL(abs(p)).href) };
  // 3. 逐格算圖（暫存頁放在 kit/talk/ 底下，../motion/ 才找得到）
  const page = join(here, 'talk', `.render-${process.pid}.html`);
  writeFileSync(page, readFileSync(join(here, 'talk', 'talk.html'), 'utf8').replace('<script src="../motion/tokens.js"></script>', `<script>window.TALK = ${JSON.stringify(data)};</script>\n<script src="../motion/tokens.js"></script>`));
  const silent = join(work, 'silent.mp4');
  try {
    execFileSync('node', [join(here, 'render-html.mjs'), page, String(Math.floor(duration * 30) / 30), silent], { stdio: 'inherit' });
  } finally {
    rmSync(page, { force: true });
  }
  // 4. 接回人物的原音
  const out = abs(spec.out ?? 'publish/talk.mp4');
  mkdirSync(dirname(out), { recursive: true });
  ff(['-i', silent, '-i', abs(spec.person), '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-shortest', out]);
  // 5. 音效事件表：版型切換、卡片彈出、元件的動作、去背特效 → studio 的 sfx_auto（cues）照用途自動配音效
  const events = sfxEvents(spec, duration);
  writeFileSync(`${out}.events.json`, JSON.stringify({ sfx: events }, null, 1));
  console.log(`真人版畫面：${out}（${duration.toFixed(1)} 秒）；音效事件 ${events.length} 個：${out}.events.json`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
}
