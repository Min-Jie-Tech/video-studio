// 從 studio 專案的主軌取出一段，把講話的人去背：影格 JPG＋遮罩 PNG，算圖時才疊起來（和成片同一格，嘴型對得上原音）。
// kit/render-scene.mjs 用它把人融進示意動畫；人像分割用 segment/segment.swift，清理用 segment/cutout.py。
// 結果快取在分鏡旁邊的 work/person-<指紋>/：剪輯沒變就沿用。
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile), KIT = dirname(fileURLToPath(import.meta.url)), ROOT = join(KIT, '..');
const pad = (i) => String(i).padStart(5, '0');
const PW = 756;           // 人最多放大到滿版，756 寬夠清楚又不會太慢
const LANES = 3;          // 同時跑幾份人像分割

/** 主軌在 [first, first+count) 每一格對到哪個素材的第幾格 */
export function sourceFrames(segments, first, count) {
  const out = [];
  for (const s of segments) {
    const a = Math.max(first, s.from), b = Math.min(first + count, s.from + s.duration);
    if (b > a) out.push({ src: s.src, at: a - first, count: b - a, frame: s.trimBefore + (a - s.from) * (s.playbackRate ?? 1), rate: s.playbackRate ?? 1 });
  }
  return out;
}
function fingerprint(props, parts) {
  const h = Math.round((PW * props.height) / props.width / 2) * 2;
  return { h, key: createHash('sha1').update(JSON.stringify([3, parts, PW, h, props.fps])).digest('hex').slice(0, 10) };
}
/** 已經整段去背好的（studio 的人後大字用）：剪輯沒變就認得出來；沒有人的那段只有 key */
export function savedPerson(props, first, count, work) {
  const { key } = fingerprint(props, sourceFrames(props.video?.segments ?? [], first, count)), dir = join(work, `person-${key}`), info = join(dir, 'info.json');
  if (!existsSync(info)) return null;
  const meta = JSON.parse(readFileSync(info, 'utf8'));
  return meta.none ? { key } : existsSync(join(dir, 'all.done')) ? { key, bands: meta.bands } : null;
}
function binary() {
  const src = join(KIT, 'segment', 'segment.swift'), bin = join(KIT, 'segment', '.bin', 'segment');
  if (!existsSync(bin)) { mkdirSync(dirname(bin), { recursive: true }); execFileSync('swiftc', ['-O', src, '-o', bin], { stdio: 'inherit' }); }
  return bin;
}

/**
 * 回傳 { dir（影格 JPG）, mask（遮罩 PNG）, count, w, h, bands, left, right } 或 null（這段主軌沒有人）。
 * need：只要哪幾格（從 0 開始；看圖時省時間），不給就全部。
 */
export async function cutPerson({ api, props, first, count, work, need, log = () => {} }) {
  const parts = sourceFrames(props.video?.segments ?? [], first, count);
  if (parts.reduce((n, p) => n + p.count, 0) < count) return null;       // 這段主軌有空的地方
  const { key, h } = fingerprint(props, parts), fps = props.fps;
  const dir = join(work, `person-${key}`), inDir = join(dir, 'in'), outDir = join(dir, 'out'), info = join(dir, 'info.json');
  mkdirSync(outDir, { recursive: true });
  if (!existsSync(join(dir, 'in.done'))) {
    mkdirSync(inDir, { recursive: true });
    for (const p of parts) {
      // 沒調色的用原檔；調過色的 studio 只有調色後的代理檔，用它人的顏色才和原畫面一樣
      const url = `${api}${p.src.replace(/^\/media\//, '/media-original/')}`, from = Math.max(0, (p.frame - 0.4) / fps);      // 往前不到半格，第一格一定是要的那格；時間再歸零，才不會差一格
      await run('ffmpeg', ['-v', 'error', '-y', '-ss', from.toFixed(5), '-i', url, '-vf', `setpts=(PTS-STARTPTS)/${p.rate},fps=${fps},scale=${PW}:${h}:force_original_aspect_ratio=increase,crop=${PW}:${h}`, '-frames:v', String(p.count), '-start_number', String(p.at + 1), '-q:v', '2', join(inDir, '%05d.jpg')]);
    }
    for (let i = 1; i <= count; i++) if (!existsSync(join(inDir, `${pad(i)}.jpg`))) throw new Error(`主軌的影格少了第 ${i} 格，去不了背`);
    writeFileSync(join(dir, 'in.done'), '');
  }
  const bin = binary();
  // 一批影格：連號放進暫存資料夾 → 分割 → 清理 → 放回原本的編號
  const batch = async (ids, objects = true, keep = true) => {
    const tmp = mkdtempSync(join(tmpdir(), 'person-'));
    try {
      const [a, b, o] = ['in', 'mask', 'out'].map((x) => join(tmp, x)); mkdirSync(a);
      ids.forEach((id, k) => copyFileSync(join(inDir, `${pad(id)}.jpg`), join(a, `${pad(k + 1)}.jpg`)));
      await run(bin, [a, b, 'accurate', ...(objects ? ['objects'] : [])], { maxBuffer: 1 << 26 });
      const { stdout } = await run('uv', ['run', '--project', join(ROOT, 'media-ai'), 'python', join(KIT, 'segment', 'cutout.py'), b, o, String(PW), String(h), ids.join(',')], { maxBuffer: 1 << 26 });
      if (keep) ids.forEach((id, k) => { const to = join(outDir, `${pad(id)}.png`); copyFileSync(join(o, `${pad(k + 1)}.png`), `${to}.tmp`); renameSync(`${to}.tmp`, to); });
      return JSON.parse(stdout.trim().split('\n').pop());
    } finally { rmSync(tmp, { recursive: true, force: true }); }
  };
  if (!existsSync(info)) {
    const at = (k) => 1 + Math.round(k * (count - 1));
    const seen = await batch([...new Set([0.1, 0.5, 0.9].map(at))], false, false);      // 只認人：先看有沒有人
    if (seen.area < 0.04) { writeFileSync(info, JSON.stringify({ none: true })); return null; }
    // 人的範圍固定從每半秒一格量：看圖和算影片用同一份，標籤位置才會一樣
    const n = Math.max(4, Math.ceil((count / fps) * 2));
    writeFileSync(info, JSON.stringify(await batch([...new Set(Array.from({ length: n }, (_, i) => at(i / (n - 1))))])));
  }
  const meta = JSON.parse(readFileSync(info, 'utf8'));
  if (meta.none) return null;
  const full = join(dir, 'all.done');
  if (!existsSync(full)) {
    if (need) {
      const ids = [...new Set(need.map((i) => Math.min(count, Math.max(1, i + 1))))].filter((i) => !existsSync(join(outDir, `${pad(i)}.png`))).sort((a, b) => a - b);
      if (ids.length) await batch(ids);
    } else {
      log(`去背 ${count} 格…`);
      const size = Math.ceil(count / LANES), lanes = Array.from({ length: LANES }, (_, k) => Array.from({ length: Math.max(0, Math.min(size, count - k * size)) }, (_, i) => k * size + i + 1)).filter((x) => x.length);
      await Promise.all(lanes.map((ids) => batch(ids)));
      writeFileSync(full, '');
    }
  }
  return { dir: inDir, mask: outDir, count, w: PW, h, ...meta };
}

/**
 * 一張靜止畫面的人去背（片尾「人留下來」）：png → out（透明背景的 PNG，原尺寸）。
 * 回傳 { box: [x0, y0, x1, y1]（人的範圍，畫面比例）, cut（人被左右邊切到） }；沒有人回傳 null，不寫檔。
 */
export async function cutStill(png, out, w, h) {
  const bin = binary(), tmp = mkdtempSync(join(tmpdir(), 'still-'));
  try {
    const [a, b, o] = ['in', 'mask', 'out'].map((x) => join(tmp, x)); mkdirSync(a);
    await run('ffmpeg', ['-v', 'error', '-y', '-i', png, '-q:v', '2', join(a, '00001.jpg')]);
    const go = async (objects) => {
      rmSync(b, { recursive: true, force: true }); rmSync(o, { recursive: true, force: true });
      await run(bin, [a, b, 'accurate', ...(objects ? ['objects'] : [])], { maxBuffer: 1 << 26 });
      const { stdout } = await run('uv', ['run', '--project', join(ROOT, 'media-ai'), 'python', join(KIT, 'segment', 'cutout.py'), b, o, String(w), String(h), '1'], { maxBuffer: 1 << 26 });
      return JSON.parse(stdout.trim().split('\n').pop());
    };
    if ((await go(false)).area < 0.04) return null;
    const m = await go(true);
    await run('ffmpeg', ['-v', 'error', '-y', '-i', png, '-i', join(o, '00001.png'), '-filter_complex', `[1]alphaextract[m];[0]scale=${w}:${h},format=rgba[c];[c][m]alphamerge`, '-frames:v', '1', out]);
    return { box: [Math.min(...m.bands.map((x) => x[2])), m.bands[0][0], Math.max(...m.bands.map((x) => x[3])), m.bands.at(-1)[1]], cut: m.left || m.right };
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
