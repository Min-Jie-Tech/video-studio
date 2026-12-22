// 背景音樂的節拍分析：呼叫 media-ai（numpy），結果依檔案路徑＋修改時間快取在 studio/.cache/beats/。
// 音樂剪輯器用的波形也在這裡（解碼成 8kHz 單聲道取每段最大振幅），快取在 studio/.cache/waveform/。
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import type { BeatInfo } from '../model/beats.ts';
import { peaks } from '../model/music.ts';
import { run } from '../media/ffmpeg.ts';
import { ensureDir, MEDIA_AI_DIR, STUDIO_DIR } from './paths.ts';

const CACHE_DIR = join(STUDIO_DIR, '.cache', 'beats');

function cacheFile(file: string): string | null {
  if (!existsSync(file)) return null;
  const st = statSync(file);
  // v2：多了每小節的響度（bars）；分析內容改了就換版本，舊的快取自動重算
  const key = createHash('sha1').update(`v2|${file}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 20);
  return join(CACHE_DIR, `${key}.json`);
}

/** 已經分析過的結果（沒有就回傳 null，不觸發分析） */
export function cachedBeats(file: string): BeatInfo | null {
  const c = cacheFile(file);
  if (!c || !existsSync(c)) return null;
  try {
    return JSON.parse(readFileSync(c, 'utf8')) as BeatInfo;
  } catch {
    return null;
  }
}

const pending = new Map<string, Promise<BeatInfo>>();

/** 分析（同一個檔案同時只跑一次）；一首 3 分鐘的歌約 1 秒 */
export function analyzeBeats(file: string): Promise<BeatInfo> {
  const hit = cachedBeats(file);
  if (hit) return Promise.resolve(hit);
  const running = pending.get(file);
  if (running) return running;
  const job = (async () => {
    const { stdout } = await run('uv', ['run', '--project', MEDIA_AI_DIR, 'python', '-m', 'media_ai.beats', file], { cwd: MEDIA_AI_DIR });
    const info = JSON.parse(stdout) as BeatInfo;
    const c = cacheFile(file);
    if (c) writeFileSync(join(ensureDir(CACHE_DIR), c.slice(CACHE_DIR.length + 1)), JSON.stringify(info));
    return info;
  })().finally(() => pending.delete(file));
  pending.set(file, job);
  return job;
}

const WAVE_DIR = join(STUDIO_DIR, '.cache', 'waveform');

/** 波形（n 段的最大振幅 0–1） */
export async function waveform(file: string, n = 2400): Promise<number[]> {
  const st = statSync(file);
  const key = createHash('sha1').update(`${file}|${st.size}|${st.mtimeMs}|${n}`).digest('hex').slice(0, 20);
  const cache = join(WAVE_DIR, `${key}.json`);
  if (existsSync(cache)) return JSON.parse(readFileSync(cache, 'utf8')) as number[];
  const samples = await new Promise<Float32Array>((resolve, reject) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 'f32le', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.on('error', reject);
    child.on('close', () => {
      const buf = Buffer.concat(chunks);
      const n4 = Math.floor(buf.length / 4) * 4;
      // 複製一份：Buffer 的起點不一定對齊 4 bytes
      resolve(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + n4)));
    });
  });
  const out = peaks(samples, n);
  writeFileSync(join(ensureDir(WAVE_DIR), `${key}.json`), JSON.stringify(out));
  return out;
}
