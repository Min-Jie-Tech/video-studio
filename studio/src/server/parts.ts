// 只重算有變的片段（DESIGN.md 14.18）：成片切成 2 秒一段存在 projects/<id>/work/render/parts/，檔名是內容的指紋。
// 輸出時指紋一樣的直接沿用，其他的重畫，再不重新壓縮地接起來；聲音另外算一條。
// 接好後一定檢查：格數、每一格的時間，並抽幾格沿用的畫面重畫一次來比。任何一項不對就丟例外，由呼叫端改成整支重算。
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { spawn } from 'node:child_process';
import { concatList, run } from '../media/ffmpeg.ts';
import { clipDiff, type ClipDiff, framesToCheck, looksSame, type MainClip, PART_FRAMES, pictureParts, runsToDraw, soundParts, worstBlock } from '../model/picture-keys.ts';
import type { ShortProps } from '../remotion/props.ts';
import { BASE_URL, PROJECTS_DIR } from './paths.ts';
import { engineId, renderFrame, renderVideo } from './remotion.ts';

/**
 * 沿用的畫面和重畫的比，8×8 小格的平均亮度最多差多少（0–255）。壓縮造成的差別實測在 6 以下，少一個字會到 30 以上。
 * 介於兩者之間分不出來（2026-12-29 雲端的真人片差 10.2，整支重算多花 3 分鐘）：重畫那一段，看差異是閃一下還是持續（samePart）。
 */
const MAX_BLOCK_DIFF = 10;
/** 差這麼多一定是畫面不一樣，不用再確認 */
const SURE_BLOCK_DIFF = 30;
const KEEP_DAYS = 3;
const KEEP_BYTES = 400 * 1024 * 1024;

const sha = (v: unknown) => createHash('sha1').update(typeof v === 'string' ? v : JSON.stringify(v)).digest('hex').slice(0, 20);
const stamps = new Map<string, Promise<string>>();
/**
 * 檔案的指紋：只看內容，不看修改時間。雲端電腦閒置後醒來，會把使用者傳的影片重新放一次，
 * 內容一樣、時間變新；看時間的話，改幾個字也會整支重畫（2026-12-30 實測多等 5 分鐘）。
 * 修改時間只用來決定要不要重讀：沒變就用上次讀的結果。
 */
export function fileStamp(path: string): Promise<string> {
  const st = statSync(path);
  const key = `${path}|${st.ino}|${st.size}|${st.mtimeMs}`;
  const known = stamps.get(key);
  if (known) return known;
  const reading = (async () => {
    const hash = createHash('sha1');
    for await (const chunk of createReadStream(path, { highWaterMark: 4 * 1024 * 1024 })) hash.update(chunk as Buffer);
    return `${st.size}-${hash.digest('hex').slice(0, 20)}`;
  })();
  stamps.set(key, reading);
  // 讀到一半失敗的不要記住，下次再讀
  reading.catch(() => stamps.delete(key));
  return reading;
}
/** 剪接和接片段的程式改了，以前的就不能沿用。服務啟動時讀一次，和正在跑的程式一致 */
const CODE = sha(['../media/ffmpeg.ts', './parts.ts', './remotion.ts', '../model/picture-keys.ts'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8')).join('\n'));
let ffmpegVersion: Promise<string> | undefined;
const ffmpegId = () => (ffmpegVersion ??= run('ffmpeg', ['-version']).then((r) => r.stdout.split('\n')[0]!));

/** 剪接檔的指紋：同樣的片段設定、素材、尺寸 */
export async function cutKey(spec: unknown, sources: readonly string[]) {
  const files = await Promise.all([...new Set(sources)].map(async (f) => [f, await fileStamp(f)]));
  return sha([CODE, await ffmpegId(), spec, files]);
}

/**
 * 把內容裡的素材網址換成「路徑＋檔案內容的指紋」：檔案換過就算不一樣；服務開在別的埠也算一樣。
 * 問不到（服務沒開）就給一個不會重複的值，等於不沿用。
 */
async function stamper(value: unknown): Promise<(v: unknown) => string> {
  const urls = new Set<string>();
  JSON.stringify(value, (_k, v: unknown) => {
    if (typeof v === 'string' && v.startsWith(BASE_URL)) urls.add(v);
    return v;
  });
  const marks = new Map<string, string>();
  await Promise.all(
    [...urls].map(async (u) => {
      const unknown = `${Date.now()}-${Math.random()}`;
      const mark = await fetch(u, { method: 'HEAD', headers: { 'x-studio': '1' } })
        .then((r) => r.headers.get('x-file-stamp') ?? (r.status === 404 ? '沒有檔案' : unknown))
        .catch(() => unknown);
      marks.set(u, `${u.slice(BASE_URL.length)}#${mark}`);
    }),
  );
  return (v) => sha(JSON.stringify(v, (_k, x: unknown) => (typeof x === 'string' ? (marks.get(x) ?? x) : x)));
}

export interface PartsJob {
  /** 合成的內容；主軌是剪好的一支影片（baked） */
  props: ShortProps;
  main: readonly MainClip[];
  /** 還有什麼會影響結果：剪接的尺寸、切點淡入淡出… */
  also: unknown;
  /** projects/<id>/work/render */
  dir: string;
  scale: number;
  crf: number;
  concurrency?: number;
  signal: AbortSignal;
  onProgress?: (p: number) => void;
}

export interface Drawn {
  files: string[];
  /** 哪幾段是沿用的 */
  reused: boolean[];
  /** 重畫了幾格 */
  frames: number;
}

/** 畫面：回傳每一段的檔案 */
export async function drawPicture(job: PartsJob): Promise<Drawn> {
  const { props, dir, signal } = job;
  const store = join(dir, 'parts');
  mkdirSync(store, { recursive: true });
  const parts = pictureParts(props, job.main);
  const key = await stamper(parts);
  const salt = [CODE, await engineId(), job.also, job.scale, job.crf];
  const files = parts.map((p) => join(store, `${sha([salt, key(p)])}.mov`));
  const reused = files.map((f) => existsSync(f));
  const total = props.durationInFrames;
  const runs = runsToDraw(reused);
  const frames = runs.reduce((n, [a, b]) => n + Math.min(total, b * PART_FRAMES) - a * PART_FRAMES, 0);
  let done = 0;
  for (const [a, b] of runs) {
    signal.throwIfAborted();
    const [from, to] = [a * PART_FRAMES, Math.min(total, b * PART_FRAMES)];
    const work = join(dir, `run-${process.pid}-${Date.now().toString(36)}`);
    mkdirSync(work, { recursive: true });
    try {
      const whole = join(work, 'run.mp4');
      await renderVideo(props, whole, {
        scale: job.scale,
        crf: job.crf,
        part: { from, to: to - 1, every: PART_FRAMES },
        ...(job.concurrency && { concurrency: job.concurrency }),
        signal,
        onProgress: (p) => job.onProgress?.((done + p * (to - from)) / Math.max(1, frames)),
      });
      const cuts = Array.from({ length: b - a - 1 }, (_, i) => (i + 1) * PART_FRAMES);
      await splitParts(whole, cuts, join(work, 'part%04d.mov'));
      const made = readdirSync(work).filter((f) => f.startsWith('part')).toSorted();
      if (made.length !== b - a) throw new Error(`片段切開後是 ${made.length} 段，應該是 ${b - a} 段`);
      made.forEach((f, i) => {
        renameSync(join(work, f), files[a + i]!);
        reused[a + i] = false;
      });
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
    done += to - from;
  }
  touch(files);
  return { files, reused, frames };
}

/**
 * 在關鍵影格切開（影像不重新壓縮）。
 * 用 mov，不用 mpegts：片段只有幾格、畫面又很單純時（資料不到 1 KB），mpegts 切段會漏寫最後一點資料，整段變成空的。
 */
export const splitParts = (whole: string, cuts: readonly number[], pattern: string) =>
  run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error', '-i', whole, '-map', '0:v', '-c', 'copy',
    // 不用切時給一個到不了的格數，還是輸出成一段
    '-f', 'segment', '-segment_format', 'mov', '-segment_frames', (cuts.length ? cuts : [1e9]).join(','), '-reset_timestamps', '1', pattern,
  ]);

/** 聲音：整條一次算好（wav） */
export async function drawSound(job: PartsJob): Promise<{ file: string; reused: boolean }> {
  const what = soundParts(job.props, job.main);
  const key = await stamper(what);
  const file = join(job.dir, `sound-${sha([CODE, await engineId(), job.also, key(what)])}.wav`);
  const reused = existsSync(file);
  if (!reused) {
    const tmp = join(job.dir, `sound-tmp-${process.pid}-${Date.now().toString(36)}.wav`);
    try {
      await renderVideo(job.props, tmp, { soundOnly: true, signal: job.signal, ...(job.concurrency && { concurrency: job.concurrency }) });
      renameSync(tmp, file);
    } finally {
      rmSync(tmp, { force: true });
    }
  }
  touch([file]);
  return { file, reused };
}

/** 接起來（影像不重新壓縮）並檢查格數和時間 */
export async function joinParts(files: readonly string[], sound: string, props: Pick<ShortProps, 'fps' | 'durationInFrames'>, out: string) {
  const { fps, durationInFrames: total } = props;
  const list = `${out}.txt`;
  const lengths = files.map((_, i) => Math.min(total, (i + 1) * PART_FRAMES) - i * PART_FRAMES);
  writeFileSync(list, concatList([...files], lengths, fps));
  try {
    await run('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-i', sound,
      '-map', '0:v', '-map', '1:a', '-c:v', 'copy', '-c:a', 'pcm_s16le', '-video_track_timescale', '90000', out,
    ]);
  } finally {
    rmSync(list, { force: true });
  }
  const { stdout } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', out]);
  const bad = badTimes(stdout.split('\n').flatMap((l) => (l.trim() ? [Number.parseFloat(l)] : [])), fps, total);
  if (bad) throw new Error(`接起來的影片${bad}`);
}

/** 每一格都剛好在 n/fps 秒、不多不少；有問題回傳說明 */
export function badTimes(pts: readonly number[], fps: number, total: number): string | null {
  if (pts.length !== total) return `有 ${pts.length} 格，應該是 ${total} 格`;
  const sorted = pts.toSorted((a, b) => a - b);
  const at = sorted.findIndex((t, i) => Math.abs(t - i / fps) > 0.001);
  return at < 0 ? null : `第 ${at} 格的時間不對（${sorted[at]} 秒，應該是 ${(at / fps).toFixed(4)} 秒）`;
}

const GRAY = { w: 272, h: 480 };
const gray = (args: string[], frames = 1) =>
  new Promise<Uint8Array>((resolve, reject) => {
    const p = spawn('ffmpeg', ['-v', 'error', ...args, '-frames:v', String(frames), '-vf', `scale=${GRAY.w}:${GRAY.h}:flags=area,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'inherit'] });
    const chunks: Buffer[] = [];
    p.stdout.on('data', (d: Buffer) => chunks.push(d));
    p.on('error', reject);
    p.on('close', () => resolve(Buffer.concat(chunks)));
  });
const seek = (frame: number, fps: number) => ['-ss', Math.max(0, (frame - 0.5) / fps).toFixed(4)];

/**
 * 再確認一次：把這一格所在的整段（2 秒）照輸出的做法重畫，和接好的影片一格一格比。
 * 單看一格分不出壓縮雜訊和真的畫錯，看一整段就分得出來（looksSame）。
 */
export async function samePart(job: PartsJob, frame: number, video: string): Promise<ClipDiff & { same: boolean }> {
  const from = Math.floor(frame / PART_FRAMES) * PART_FRAMES;
  const count = Math.min(job.props.durationInFrames, from + PART_FRAMES) - from;
  const again = join(job.dir, `check-${process.pid}-${from}.mp4`);
  try {
    await renderVideo(job.props, again, {
      scale: job.scale,
      crf: job.crf,
      part: { from, to: from + count - 1, every: PART_FRAMES },
      ...(job.concurrency && { concurrency: job.concurrency }),
      signal: job.signal,
    });
    const [a, b] = await Promise.all([gray(['-i', again], count), gray([...seek(from, job.props.fps), '-i', video], count)]);
    const diff = clipDiff(a, b, GRAY.w * GRAY.h, GRAY.w, MAX_BLOCK_DIFF);
    return { ...diff, same: a.length === count * GRAY.w * GRAY.h && looksSame(diff, count) };
  } finally {
    rmSync(again, { force: true });
  }
}

/**
 * 抽查：沿用的段落挑幾格，用現在的內容重畫一次，要和接好的影片一樣。
 * 回傳看了幾格，以及哪幾格差得比較多、重畫整段確認過一樣。
 */
export async function checkReused(job: PartsJob, drawn: Drawn, video: string): Promise<{ frames: number[]; worst: number; confirmed: number[] }> {
  const frames = framesToCheck(drawn.reused, job.props.durationInFrames);
  let worst = 0;
  const doubts: { frame: number; diff: number }[] = [];
  const next = frames.values();
  // 兩格一起算：比一格一格快，也不會佔滿電腦
  let stop = false;
  const worker = async () => {
    for (const f of next) {
      job.signal.throwIfAborted();
      if (stop) return;
      const still = join(job.dir, `check-${process.pid}-${f}.png`);
      try {
        await renderFrame(job.props, f, still, job.scale, 'png');
        const [a, b] = await Promise.all([gray(['-i', still]), gray([...seek(f, job.props.fps), '-i', video])]);
        const diff = worstBlock(a, b, GRAY.w);
        worst = Math.max(worst, diff);
        if (diff > SURE_BLOCK_DIFF) throw new Error(`沿用的第 ${f} 格和重畫的不一樣（差 ${diff.toFixed(1)}）`);
        if (diff > MAX_BLOCK_DIFF) doubts.push({ frame: f, diff });
      } finally {
        rmSync(still, { force: true });
      }
    }
  };
  // 一個出錯，等另一個手上那格做完再回報：後面會刪檔案、整支重算，不能還有人在用
  const ends = await Promise.allSettled([worker(), worker()].map((w) => w.catch((err: unknown) => {
    stop = true;
    throw err;
  })));
  for (const e of ends) if (e.status === 'rejected') throw e.reason;
  // 一段一段確認：每段重畫 2 秒，比整支重算快很多
  for (const { frame, diff } of doubts) {
    job.signal.throwIfAborted();
    const again = await samePart(job, frame, video);
    if (!again.same) throw new Error(`沿用的第 ${frame} 格和重畫的不一樣（差 ${diff.toFixed(1)}；重畫那一段，連續 ${again.longest} 格、一格最多 ${again.most} 小格不一樣）`);
  }
  return { frames, worst, confirmed: doubts.map((d) => d.frame) };
}

/** 記下最近用過的時間，清理時先丟最久沒用的 */
function touch(files: readonly string[]) {
  const now = new Date();
  for (const f of files) if (existsSync(f)) utimesSync(f, now, now);
}

/**
 * 清掉用不到的：三天沒用的全部丟；剪接檔很大，每種畫質只留最新一份；片段最多留 400 MB。
 * 都是算得回來的中間檔，丟了只是下次多算一點。
 */
export function pruneParts(dir: string, now = Date.now()) {
  if (!existsSync(dir)) return;
  const store = join(dir, 'parts');
  const list = (d: string, re: RegExp) =>
    (existsSync(d) ? readdirSync(d) : [])
      .filter((f) => re.test(f))
      .map((f) => ({ path: join(d, f), ...(({ size, mtimeMs }) => ({ size, mtimeMs }))(statSync(join(d, f))) }))
      .toSorted((a, b) => b.mtimeMs - a.mtimeMs);
  const drop = (xs: { path: string }[]) => xs.forEach((x) => rmSync(x.path, { force: true }));
  const old = (x: { mtimeMs: number }) => now - x.mtimeMs > KEEP_DAYS * 86_400_000;
  const cuts = list(dir, /^cut-(full|preview)-[0-9a-f]{20}\.mp4$/);
  for (const q of ['full', 'preview']) drop(cuts.filter((c) => basename(c.path).startsWith(`cut-${q}-`)).filter((c, i) => i > 0 || old(c)));
  drop(list(dir, /^sound-[0-9a-f]{20}\.wav$/).filter((s, i) => i > 3 || old(s)));
  // 中途當掉留下來的暫存
  for (const f of readdirSync(dir)) {
    const path = join(dir, f);
    if (/^(half|run|check|sound-tmp)-/.test(f) && now - statSync(path).mtimeMs > 86_400_000) rmSync(path, { recursive: true, force: true });
  }
  let bytes = 0;
  drop(list(store, /^[0-9a-f]{20}\.mov$/).filter((p) => (bytes += p.size) > KEEP_BYTES || old(p)));
}

/** 服務啟動時：每個專案都清一次 */
export function pruneAllParts() {
  if (!existsSync(PROJECTS_DIR)) return;
  for (const id of readdirSync(PROJECTS_DIR)) {
    try {
      pruneParts(join(PROJECTS_DIR, id, 'work', 'render'));
    } catch (err) {
      console.error(`清理 ${id} 的片段失敗：`, err);
    }
  }
}
