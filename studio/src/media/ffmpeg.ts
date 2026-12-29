// ffmpeg / ffprobe 包裝：probe、代理檔、轉錄用音訊、抽幀、拼圖、粗剪輸出。
import { spawn } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type ChannelWindow, channelWindows, judgeChannels } from '../model/channels.ts';
import type { ChannelGap } from '../model/types.ts';

export interface RunOptions {
  onStderr?: (chunk: string) => void;
  onStdout?: (chunk: string) => void;
  cwd?: string;
  signal?: AbortSignal;
}

export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], cwd: opts.cwd, signal: opts.signal });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => {
      const s = d.toString();
      stdout += s;
      opts.onStdout?.(s);
    });
    child.stderr.on('data', (d: Buffer) => {
      const s = d.toString();
      stderr = (stderr + s).slice(-200_000);
      opts.onStderr?.(s);
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`${cmd} 失敗（代碼 ${code}）：${stderr.slice(-1500).trim()}`));
    });
  });
}

export interface ProbeResult {
  duration: number;
  fps: number;
  width: number;
  height: number;
  hasVideo: boolean;
  hasAudio: boolean;
  /** 第一條音軌有幾個聲道；沒有聲音是 0 */
  audioChannels: number;
  videoCodec?: string;
}

function parseRate(rate: string | undefined): number {
  if (!rate) return 0;
  const [n, d] = rate.split('/').map(Number);
  return d ? n! / d : Number(n) || 0;
}

export async function probe(path: string): Promise<ProbeResult> {
  const { stdout } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', path]);
  const info = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams?: {
      codec_type: string;
      codec_name?: string;
      width?: number;
      height?: number;
      channels?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      duration?: string;
      tags?: { rotate?: string };
      side_data_list?: { rotation?: number }[];
    }[];
  };
  const streams = info.streams ?? [];
  const v = streams.find((s) => s.codec_type === 'video');
  const a = streams.find((s) => s.codec_type === 'audio');
  const rotation = Number(v?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? v?.tags?.rotate ?? 0);
  const swap = Math.abs(rotation) % 180 === 90;
  const w = v?.width ?? 0;
  const h = v?.height ?? 0;
  return {
    duration: Number(info.format?.duration ?? v?.duration ?? 0),
    fps: parseRate(v?.avg_frame_rate) || parseRate(v?.r_frame_rate),
    width: swap ? h : w,
    height: swap ? w : h,
    hasVideo: Boolean(v),
    hasAudio: Boolean(a),
    audioChannels: a?.channels ?? 0,
    videoCodec: v?.codec_name,
  };
}

/** 從 ffmpeg 的 stderr 解析 time=，回呼已處理的秒數 */
export function timeProgress(onSeconds: (s: number) => void) {
  return (chunk: string) => {
    const matches = [...chunk.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)];
    const m = matches.at(-1);
    if (m) onSeconds(Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]));
  };
}

/**
 * 手機錄的影片，聲音軌常常比畫面晚 0.1–0.8 秒才開始；ffmpeg 轉檔時預設會丟掉開頭這段空白，聲音就整段提早。
 * 解碼聲音時補回開頭（和中間缺掉的）空白，第幾個取樣才等於素材的第幾秒（2026-12-26：字幕和剪接點整支早 0.77 秒）。
 */
const keepTime = (rate: number) => `aresample=${rate}:async=1:first_pts=0`;

const PROXY_BOX = 1280;

/** 編輯用代理檔：固定影格率（處理手機的可變影格率）、長邊 1280、每 15 格一個關鍵影格方便拖動 */
export async function makeProxy(src: string, dst: string, fps: number, hasAudio: boolean, onSeconds?: (s: number) => void) {
  const vf = `fps=${fps},scale=w=${PROXY_BOX}:h=${PROXY_BOX}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p`;
  const common = ['-y', '-hide_banner', '-i', src, '-map', '0:v:0', ...(hasAudio ? ['-map', '0:a:0'] : []), '-vf', vf];
  const audio = hasAudio ? ['-af', keepTime(48000), '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2'] : [];
  const tail = ['-movflags', '+faststart', dst];
  const onStderr = onSeconds ? timeProgress(onSeconds) : undefined;
  try {
    await run('ffmpeg', [...common, '-c:v', 'h264_videotoolbox', '-b:v', '5M', '-g', '15', ...audio, ...tail], { onStderr });
  } catch {
    await run('ffmpeg', [...common, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '15', ...audio, ...tail], {
      onStderr,
    });
  }
}

/** 照播放時間解碼成單聲道 PCM（量每個字的音量用）：第幾個取樣就是素材的第幾秒 */
export async function timedPcm(src: string, rate: number): Promise<Int16Array> {
  const child = spawn('ffmpeg', ['-v', 'error', '-i', src, '-map', '0:a:0', '-vn', '-af', keepTime(rate), '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-1500)));
  const chunks: Buffer[] = [];
  child.stdout.on('data', (d: Buffer) => chunks.push(d));
  const code = await new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  if (code !== 0) throw new Error(`ffmpeg 失敗（代碼 ${code}）：${stderr.trim()}`);
  const all = Buffer.concat(chunks);
  // 複製一份：Int16Array 的起點要是偶數位元組
  return new Int16Array(new Uint8Array(all.subarray(0, all.length - (all.length % 2))).buffer);
}

/** 轉錄用音訊：16kHz 單聲道 wav */
export async function extractAudio(src: string, dst: string) {
  await run('ffmpeg', ['-y', '-hide_banner', '-i', src, '-map', '0:a:0', '-vn', '-af', keepTime(16000), '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', dst]);
}

/**
 * 抽出代理檔的某一格。往前偏 0.1 格，確保 -ss 落在這一格而不是下一格。
 * cropAspect：先置中裁成輸出比例（寬/高），預覽才會和成品構圖一致。
 */
export async function frameJpeg(
  proxy: string,
  frame: number,
  fps: number,
  dst: string,
  size: { width: number; cropAspect?: number },
) {
  const t = Math.max(0, (frame - 0.1) / fps);
  const a = size.cropAspect;
  const vf = [...(a ? [`crop='min(iw,ih*${a.toFixed(5)})':'min(ih,iw/${a.toFixed(5)})'`] : []), `scale=${size.width}:-2`];
  await run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error', '-ss', t.toFixed(4), '-i', proxy,
    '-frames:v', '1', '-vf', vf.join(','), '-q:v', '5', dst,
  ]);
}

/** 量整合響度（LUFS）；沒有聲音回傳 null。kept：只量這幾段（秒，照先後） */
export async function measureLufs(file: string, kept?: readonly (readonly [number, number])[]): Promise<number | null> {
  const at = kept?.[0]?.[0] ?? 0;
  const only = kept?.length ? ['-ss', at.toFixed(3), '-t', (kept.at(-1)![1] - at).toFixed(3)] : [];
  const pick = kept?.length ? `aselect='${kept.map(([a, b]) => `between(t,${(a - at).toFixed(3)},${(b - at).toFixed(3)})`).join('+')}',asetpts=N/SR/TB,` : '';
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', ...only, '-i', file, '-vn', '-af', `${pick}ebur128`, '-f', 'null', '-']);
  const m = [...stderr.matchAll(/I:\s+(-?\d+(?:\.\d+)?) LUFS/g)].at(-1);
  const v = m ? Number(m[1]) : NaN;
  return Number.isFinite(v) && v > -69 ? v : null;
}

/** 量左右聲道差多少（第一條音軌，要是雙聲道）；差不多就回傳 null。邊解碼邊算，長片也不佔記憶體 */
export async function measureChannels(file: string): Promise<ChannelGap | null> {
  const rate = 16_000;
  const size = rate / 4;
  const child = spawn('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-vn', '-ar', String(rate), '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-1500)));
  const ended = new Promise<number | null>((resolve, reject) => {
    child.on('error', reject);
    child.on('close', resolve);
  });
  const windows: ChannelWindow[] = [];
  const read = async () => {
    const block = size * 4;
    let rest = Buffer.alloc(0);
    for await (const d of child.stdout as AsyncIterable<Buffer>) {
      const buf = Buffer.concat([rest, d]);
      const whole = buf.length - (buf.length % block);
      // 複製一份：Int16Array 的起點要是偶數位元組
      if (whole) windows.push(...channelWindows(new Int16Array(new Uint8Array(buf.subarray(0, whole)).buffer), size));
      rest = buf.subarray(whole);
    }
  };
  const [code] = await Promise.all([ended, read()]);
  if (code !== 0) throw new Error(`ffmpeg 失敗（代碼 ${code}）：${stderr.trim()}`);
  return judgeChannels(windows);
}

/** 把多張圖拼成一張總覽圖 */
export async function tileJpegs(files: string[], cols: number, dst: string, workDir: string) {
  mkdirSync(workDir, { recursive: true });
  // tile 濾鏡需要連號檔名
  const listed = files.map((f, i) => {
    const link = join(workDir, `t${String(i + 1).padStart(3, '0')}.jpg`);
    return { f, link };
  });
  for (const { f, link } of listed) {
    rmSync(link, { force: true });
    await run('ln', ['-s', f, link]);
  }
  const rows = Math.ceil(files.length / cols);
  await run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error', '-framerate', '1', '-start_number', '1',
    '-i', join(workDir, 't%03d.jpg'), '-vf', `tile=${cols}x${rows}:padding=6:margin=6:color=0x202020`,
    '-frames:v', '1', '-q:v', '5', dst,
  ]);
}

export interface Segment {
  src: string;
  hasAudio: boolean;
  /** 只用這一個聲道，放到左右兩邊（左右聲道不平均的素材，見 model/channels.ts） */
  channel?: 'left' | 'right';
  /** 這一段的音量（dB） */
  gainDb?: number;
  /** 起點（秒） */
  start: number;
  /** 輸出的影格數（已考慮速度） */
  frames: number;
  /** 播放速度，預設 1 */
  speed?: number;
  /** 調色濾鏡（gradeFilter 的結果） */
  grade?: string | null;
  /** 自動轉直式：先縮放到 scaledW × 輸出高，再依運算式裁切 */
  reframe?: { scaledW: number; xExpr: string };
}

/**
 * 調色濾鏡（-vf 用）：eq 調亮度、對比、飽和度，lut3d 套 LUT；LUT 強度不到 100% 時和原畫面混合。
 * 沒有任何調整時回傳 null。
 */
export function gradeFilter(g: { lutFile?: string; lutMix?: number; brightness?: number; contrast?: number; saturation?: number } | undefined): string | null {
  if (!g) return null;
  const parts: string[] = [];
  const eq = [
    g.brightness ? `brightness=${g.brightness}` : '',
    g.contrast !== undefined && g.contrast !== 1 ? `contrast=${g.contrast}` : '',
    g.saturation !== undefined && g.saturation !== 1 ? `saturation=${g.saturation}` : '',
  ].filter(Boolean);
  if (eq.length) parts.push(`eq=${eq.join(':')}`);
  if (g.lutFile) {
    // 單引號裡的內容 ffmpeg 不會再解析跳脫字元，所以只能擋掉含單引號的路徑
    if (g.lutFile.includes("'")) throw new Error(`LUT 路徑不能含單引號：${g.lutFile}`);
    const file = g.lutFile.replace(/\\/g, '/');
    const mix = g.lutMix ?? 1;
    if (mix >= 1) parts.push(`lut3d=file='${file}'`);
    else if (mix > 0) parts.push(`split[gA][gB];[gB]lut3d=file='${file}'[gC];[gA][gC]blend=all_mode=normal:all_opacity=${mix}`);
  }
  return parts.length ? parts.join(',') : null;
}

/** 調色代理檔：從一般代理檔套上調色，編輯台與預覽圖用，畫面才會和成品一致 */
export async function makeGradedProxy(proxy: string, dst: string, filter: string) {
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', proxy, '-vf', `${filter},format=yuv420p`, '-c:a', 'copy', '-movflags', '+faststart'];
  try {
    await run('ffmpeg', [...args, '-c:v', 'h264_videotoolbox', '-b:v', '5M', '-g', '15', dst]);
  } catch {
    await run('ffmpeg', [...args, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-g', '15', dst]);
  }
}

/** atempo 單一濾鏡只支援 0.5–2 倍，超出範圍就串接 */
function atempoChain(speed: number): string[] {
  const out: string[] = [];
  let s = speed;
  while (s > 2) {
    out.push('atempo=2');
    s /= 2;
  }
  while (s < 0.5) {
    out.push('atempo=0.5');
    s /= 0.5;
  }
  if (Math.abs(s - 1) > 1e-6) out.push(`atempo=${s.toFixed(5)}`);
  return out;
}

export interface RenderSpec {
  segments: Segment[];
  fps: number;
  width: number;
  height: number;
  fadeMs: number;
  fit: 'fill' | 'fit';
  /** 框式版型：從中間裁成框的大小（像素）；有這個就不看 fit */
  frame?: { w: number; h: number };
  quality: 'preview' | 'full';
  /** 覆寫畫質（之後還要再壓一次的中間檔用較低的 crf） */
  crf?: number;
  workDir: string;
  out: string;
  concurrency?: number;
  onProgress?: (done: number, total: number) => void;
}

/**
 * 串接清單（ffmpeg concat）：每段寫明長度，下一段才會從剛好第 n/fps 秒開始。
 * 長度用「累積格數」換算成微秒再相減，段數再多誤差都不會累積（每段起點都在 ±0.5 微秒內，
 * ffmpeg 換成影片的時間單位時會四捨五入回格線上）。沒寫長度的話 concat 用檔案標頭記的長度，
 * mov 標頭只到毫秒，段數一多就偏離格線。
 */
export function concatList(files: string[], frames: number[], fps: number): string {
  const usAt = (n: number) => Math.round((n * 1e6) / fps);
  let total = 0;
  return files
    .map((f, i) => {
      const start = usAt(total);
      total += frames[i]!;
      return `file '${f.replaceAll("'", "'\\''")}'\nduration ${((usAt(total) - start) / 1e6).toFixed(6)}`;
    })
    .join('\n');
}

/**
 * 粗剪輸出：每段各自精準編碼（PCM 音訊 + 切點微淡入淡出），再無損串接，最後才壓 AAC。
 * 中間檔一定要用 mov：時間單位跟著影格率（30fps 是 1/15360 秒），每格的時間戳記剛好落在 n/fps 上。
 * 之前用 mkv，時間單位固定 1 毫秒，1/30 秒存成 0.033、0.067（進位），Remotion 依「格數 ÷ fps」
 * 找畫面時就拿到前一格，成片每 3 格重複 1 格（2026-12-01，檢查：npx tsx test/frame-accuracy.ts）。
 */
export async function renderSegments(spec: RenderSpec) {
  const { segments, fps, width, height, workDir } = spec;
  if (!segments.length) throw new Error('時間軸是空的，沒有東西可以輸出');
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  const fade = spec.fadeMs / 1000;
  const x264 =
    spec.quality === 'full'
      ? ['-preset', 'veryfast', '-crf', String(spec.crf ?? 18)]
      : ['-preset', 'ultrafast', '-crf', String(spec.crf ?? 26)];
  const files = segments.map((_, i) => join(workDir, `seg${String(i).padStart(5, '0')}.mov`));
  let done = 0;
  const encode = async (i: number) => {
    const s = segments[i]!;
    const dur = s.frames / fps;
    // fill：橫式素材裁成直式（M4 會改成跟著人臉裁切）；fit：完整顯示並補黑邊
    const frameFit = spec.frame
      ? [`scale=${spec.frame.w}:${spec.frame.h}:force_original_aspect_ratio=increase`, `crop=${spec.frame.w}:${spec.frame.h}`]
      : s.reframe
      ? [`scale=${s.reframe.scaledW}:${height}`, `crop=${width}:${height}:x='${s.reframe.xExpr}':y=0`]
      : spec.fit === 'fill'
        ? [`scale=${width}:${height}:force_original_aspect_ratio=increase`, `crop=${width}:${height}`]
        : [`scale=${width}:${height}:force_original_aspect_ratio=decrease`, `pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2:color=black`];
    const speed = s.speed ?? 1;
    const vf = [
      // 變速：先改時間戳記再轉固定影格率；聲音用 atempo（音高不變）
      ...(speed !== 1 ? [`setpts=(PTS-STARTPTS)/${speed}`] : []),
      `fps=${fps}`,
      `trim=end_frame=${s.frames}`,
      'setpts=PTS-STARTPTS',
      ...(s.grade ? [s.grade] : []),
      ...frameFit,
      'setsar=1',
      'format=yuv420p',
    ].join(',');
    const f = Math.min(fade, dur / 4);
    const only = s.channel && (s.channel === 'left' ? 'c0' : 'c1');
    const af = [
      ...(only ? [`pan=stereo|c0=${only}|c1=${only}`] : []),
      keepTime(48000),
      ...atempoChain(speed),
      `atrim=0:${dur.toFixed(5)}`,
      'asetpts=PTS-STARTPTS',
      // 調大聲時壓住峰值，不會爆音
      ...(s.gainDb ? [`volume=${s.gainDb}dB`, ...(s.gainDb > 0 ? ['alimiter=limit=0.95:attack=1:release=50:level=0:latency=1'] : [])] : []),
      ...(f > 0 ? [`afade=t=in:d=${f.toFixed(4)}`, `afade=t=out:st=${(dur - f).toFixed(5)}:d=${f.toFixed(4)}`] : []),
    ].join(',');
    // 沒有音軌的素材補一段靜音，串接時每段的音訊格式才會一致
    const inputs = s.hasAudio
      ? ['-ss', s.start.toFixed(5), '-i', s.src, '-map', '0:v:0', '-map', '0:a:0']
      : ['-ss', s.start.toFixed(5), '-i', s.src, '-f', 'lavfi', '-t', dur.toFixed(5), '-i', 'anullsrc=r=48000:cl=stereo',
         '-map', '0:v:0', '-map', '1:a:0'];
    const args = [
      '-y', '-hide_banner', '-loglevel', 'error', ...inputs,
      '-vf', vf, '-af', af, '-ac', '2', '-c:v', 'libx264', ...x264, '-c:a', 'pcm_s16le', files[i]!,
    ];
    await run('ffmpeg', args);
    done += 1;
    spec.onProgress?.(done, segments.length);
  };
  const queue = segments.map((_, i) => i);
  const workers = Array.from({ length: Math.min(spec.concurrency ?? 3, queue.length) }, async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) await encode(i);
  });
  await Promise.all(workers);
  const list = join(workDir, 'list.txt');
  writeFileSync(list, concatList(files, segments.map((s) => s.frames), fps));
  await run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list,
    '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', spec.out,
  ]);
  rmSync(workDir, { recursive: true, force: true });
}

/** AAC 壓縮後峰值會冒出的量，限幅時預留。 */
export const AAC_PEAK_HEADROOM_DB = 0.5;

/**
 * 響度標準化的濾鏡：整段加同一個增益到目標響度，再用 4 倍取樣的限幅器壓住真峰值（預留 AAC 壓縮會冒出的量）。
 * 不用 loudnorm 第二階段：目標峰值達不到時它會改成動態模式，限幅器在鼓點會衝過頭
 * （2026-12-02 報價系統教學 4：配樂在 14.5 秒的鼓點，TP -1 時成片 -0.7、TP -1.5 時成片 +0.6）。
 */
export function loudnessFilter(measuredLufs: number, lufs: number, truePeak: number, extraHeadroomDb = 0): string {
  const gain = lufs - measuredLufs;
  const ceiling = Math.min(1, Math.max(0.0625, 10 ** ((truePeak - AAC_PEAK_HEADROOM_DB - extraHeadroomDb) / 20)));
  return `volume=${gain.toFixed(2)}dB,aresample=192000,alimiter=limit=${ceiling.toFixed(4)}:attack=1:release=50:level=0:latency=1,aresample=48000`;
}

/**
 * 輸出後量到的真峰值超過目標時，下一次限幅要多預留多少（dB）；沒超過回 null。
 * 2026-12-04：薪資計算教學整支只有配樂（沒有人聲），密集的鼓點經 AAC 壓縮後冒出 1.4 dB，預留的 0.5 dB 不夠，成片真峰值 -0.1。
 */
export function nextHeadroomDb(measuredTp: number | null, truePeak: number, currentExtraDb: number): number | null {
  if (measuredTp == null || !Number.isFinite(measuredTp) || measuredTp <= truePeak) return null;
  return Math.round((currentExtraDb + (measuredTp - truePeak) + 0.3) * 10) / 10;
}

/** 從 ffmpeg ebur128（peak=true）的輸出讀整合響度（LUFS，沒有聲音是 null）和真峰值（dBTP） */
export function parseEbur128(stderr: string): { lufs: number | null; truePeak: number | null } {
  const i = Number([...stderr.matchAll(/I:\s+(-?\d+(?:\.\d+)?) LUFS/g)].at(-1)?.[1] ?? NaN);
  const tp = Number([...stderr.matchAll(/Peak:\s+(-?\d+(?:\.\d+)?) dBFS/g)].at(-1)?.[1] ?? NaN);
  return { lufs: Number.isFinite(i) && i > -69 ? i : null, truePeak: Number.isFinite(tp) ? tp : null };
}

/** 一次量整合響度和真峰值（ebur128 的 4 倍取樣峰值） */
export async function measureLoudness(file: string) {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-']);
  return parseEbur128(stderr);
}

export type LoudnessResult = {
  /** 調整前的整合響度（LUFS） */
  before: number;
  /** 輸出後量到的整合響度（LUFS）；沒有聲音是 null */
  after: number | null;
  /** 輸出後量到的真峰值（dBTP） */
  truePeak: number | null;
  /** 真峰值重做時，限幅在 AAC 的 0.5 dB 之外多壓低的量（dB）；0 表示一次就過 */
  extraHeadroomDb: number;
  /** 限幅把響度壓低時，自動多補的增益（dB）；沒補就沒有 */
  makeupDb?: number;
};

/** 限幅多壓超過這個量就警告：通常是有特別尖的音效，整支會被壓小 */
export const LIMITER_WARN_DB = 1.5;
/** 成片響度離目標超過這個量就警告（和 brand/quality.yaml 的 output.loudness_lufs 一樣是 ±1） */
export const LOUDNESS_TOLERANCE_LU = 1;
/**
 * 真峰值超過目標多少才警告：brand/style.yaml 的目標（-1.5）是平台上限 -1 再預留 0.5，
 * 品檢（brand/quality.yaml 的 output.true_peak_max_db）到 -1 才不過，中間這段不警告。
 */
export const TRUE_PEAK_WARN_SLACK_DB = 0.5;

/** 成片比目標小聲超過這個量就自動多補 */
export const MAKEUP_FROM_LU = 0.5;
/** 最多多補這麼多：再多，講話會被壓得太扁 */
export const MAKEUP_MAX_DB = 3;

/**
 * 輸出後量到的響度太小聲時，下一次總共要多補幾 dB；不用補、或不該補就回 null。
 * 2026-12-29：手機錄的人聲很小（−24.8 LUFS），整段加 10.8 dB 後尖峰被限幅壓掉，成片只有 −15.3，品檢不過，雲端調了三次才過。
 * 補 1 dB 大約只大聲 0.7 LU（其餘又被限幅壓掉），所以多給一點。
 * 限幅已經為了真峰值多壓很多時不補：那是特別尖的音效，硬補只會把其他聲音一起壓扁，要調小音效（loudnessReport 會說）。
 */
export function nextMakeupDb(measuredLufs: number | null, lufs: number, currentDb: number, extraHeadroomDb: number): number | null {
  if (measuredLufs == null || lufs - measuredLufs <= MAKEUP_FROM_LU) return null;
  if (extraHeadroomDb > LIMITER_WARN_DB || currentDb >= MAKEUP_MAX_DB) return null;
  return Math.min(MAKEUP_MAX_DB, Math.round((currentDb + (lufs - measuredLufs) * 1.4) * 10) / 10);
}

/**
 * render 訊息裡的響度那幾行：量到的值，以及限幅壓太多、響度偏離目標、真峰值沒壓住時的警告。
 * 2026-12-18 地圖片 v46：一個很尖的衝擊音讓限幅多壓了約 3 dB，成片 -16.3 LUFS、峰值 -4.6，訊息卻寫 -14。
 */
export function loudnessReport(r: LoudnessResult, target: number, truePeakTarget: number): string[] {
  const f = (v: number) => v.toFixed(1);
  if (r.after == null) return [`響度 ${Number.isFinite(r.before) ? f(r.before) : '?'} → 量不到（沒有聲音？）`];
  const lines = [
    `響度 ${Number.isFinite(r.before) ? f(r.before) : '?'} → ${f(r.after)} LUFS（目標 ${target}）${r.truePeak != null ? `、真峰值 ${f(r.truePeak)} dBTP` : ''}${r.makeupDb ? `；原本偏小聲，已自動多補 ${f(r.makeupDb)} dB` : ''}`,
  ];
  const off = r.after - target;
  const tooLow = off < -LOUDNESS_TOLERANCE_LU;
  const range = tooLow ? `，低於目標 ${target}` : Math.abs(off) <= LOUDNESS_TOLERANCE_LU ? '（還在目標範圍內）' : '';
  if (r.extraHeadroomDb > LIMITER_WARN_DB) {
    lines.push(`⚠ 限幅壓了 ${f(r.extraHeadroomDb)} dB，成片 ${f(r.after)} LUFS${range}：檢查有沒有特別尖的音效（例如衝擊音），調小再輸出`);
  } else if (tooLow) {
    lines.push(`⚠ 成片 ${f(r.after)} LUFS${range}：${r.makeupDb ? '自動多補之後還是不夠' : '限幅壓掉太多'}，檢查有沒有特別尖的音效（例如衝擊音），調小再輸出`);
  } else if (Math.abs(off) > LOUDNESS_TOLERANCE_LU) {
    lines.push(`⚠ 成片 ${f(r.after)} LUFS，高於目標 ${target}`);
  }
  if (r.truePeak != null && r.truePeak > truePeakTarget + TRUE_PEAK_WARN_SLACK_DB) {
    lines.push(`⚠ 真峰值 ${f(r.truePeak)} dBTP，限幅重做三次還是壓不到 ${truePeakTarget}`);
  }
  return lines;
}

/**
 * 響度標準化：先量整合響度，再整段調增益＋真峰值限幅（loudnessFilter）。影像直接複製，不會重新壓縮。
 * 回傳調整前的響度、輸出後實際量到的響度和真峰值、限幅多壓的量（給 loudnessReport 組訊息）。
 */
export async function normalizeLoudness(input: string, output: string, lufs: number, truePeak: number): Promise<LoudnessResult> {
  const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', input, '-af', `loudnorm=I=${lufs}:TP=${truePeak}:LRA=11:print_format=json`, '-f', 'null', '-']);
  const json = stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1);
  const m = JSON.parse(json) as Record<string, string>;
  const before = Number(m.input_i);
  type Try = { extra: number; makeup: number; lufs: number | null; truePeak: number | null };
  const write = async (extra: number, makeup: number): Promise<Try> => {
    await run('ffmpeg', [
      '-y', '-hide_banner', '-loglevel', 'error', '-i', input,
      // 多補的增益算在目標裡：限幅的上限不變
      '-af', loudnessFilter(before, lufs + makeup, truePeak, extra),
      '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', output,
    ]);
    return { extra, makeup, ...(await measureLoudness(output)) };
  };
  // 輸出後量一次：真峰值冒得比預留的多就多預留一點，太小聲就多補一點，再重做
  const tries: Try[] = [];
  let peakRedo = 0;
  for (let extra = 0, makeup = 0; tries.length < 6; ) {
    const t = await write(extra, makeup);
    tries.push(t);
    const headroom = nextHeadroomDb(t.truePeak, truePeak, extra);
    if (headroom != null) {
      if (peakRedo++ === 2) break;
      extra = headroom;
      continue;
    }
    const more = nextMakeupDb(t.lufs, lufs, makeup, extra);
    if (more == null) break;
    makeup = more;
  }
  // 真峰值有壓住的裡面挑最接近目標的；都沒壓住就用最後一次
  const last = tries.at(-1)!;
  const off = (t: Try) => Math.abs((t.lufs ?? -Infinity) - lufs);
  let best = tries.filter((t) => nextHeadroomDb(t.truePeak, truePeak, t.extra) == null).toSorted((a, b) => off(a) - off(b))[0] ?? last;
  if (best !== last) best = await write(best.extra, best.makeup);
  return { before, after: best.lufs, truePeak: best.truePeak, extraHeadroomDb: best.extra, ...(best.makeup && { makeupDb: best.makeup }) };
}
