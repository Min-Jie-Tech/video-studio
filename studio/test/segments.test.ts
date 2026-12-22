// 剪接（renderSegments）輸出的每一格都對到素材的同一格，時間戳記剛好落在 1/fps 格線上。
// 格線很重要：之後 Remotion 依「格數 ÷ fps」秒去剪接檔找畫面，時間戳記被進位（例如 mkv 的毫秒）就會拿到前一格，
// 成片每 3 格重複 1 格（2026-12-01）。這裡只跑 ffmpeg；連 Remotion 一起的檢查：npx tsx test/frame-accuracy.ts
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { concatList, renderSegments } from '../src/media/ffmpeg.ts';
import { compareFrames, makeBarcodeClip, offGrid, range, readFrameIndices, videoPts } from './frames.ts';

describe('串接清單', () => {
  it('每段寫明長度，段數再多，每段起點都在第 n/fps 秒 ±0.5 微秒內', () => {
    const frames = Array.from({ length: 300 }, (_, i) => 1 + ((i * 7) % 5)); // 1–5 格，餘數各種都有
    const text = concatList(frames.map((_, i) => `/tmp/seg${i}.mov`), frames, 30);
    const durations = [...text.matchAll(/^duration (\S+)$/gm)].map((m) => Number(m[1]));
    expect(durations).toHaveLength(300);
    let us = 0;
    let n = 0;
    durations.forEach((d, i) => {
      us += Math.round(d * 1e6);
      n += frames[i]!;
      expect(Math.abs(us - (n * 1e6) / 30)).toBeLessThanOrEqual(0.5);
    });
  });

  it('路徑裡的單引號會跳脫', () => {
    expect(concatList(["/a/it's.mov"], [3], 30)).toBe("file '/a/it'\\''s.mov'\nduration 0.100000");
  });
});

describe('剪接輸出逐格對到素材', () => {
  const fps = 30;
  let dir = '';
  let src = '';
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'segments-test-'));
    src = join(dir, 'source.mp4');
    makeBarcodeClip(src, { fps, seconds: 12, width: 320, height: 180 });
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('很多短段（各種長度）：時間戳記都在格線上、每格都是素材的那一格', async () => {
    // 24 段，長度 1–11 格，起點不在整秒
    const plan = Array.from({ length: 24 }, (_, i) => ({ start: 3 + i * 13, frames: 1 + ((i * 5) % 11) }));
    const out = join(dir, 'many.mp4');
    await renderSegments({
      segments: plan.map((s) => ({ src, hasAudio: false, start: s.start / fps, frames: s.frames })),
      fps,
      width: 320,
      height: 180,
      fadeMs: 30,
      fit: 'fill',
      quality: 'preview',
      workDir: join(dir, 'work-many'),
      out,
    });
    expect(offGrid(videoPts(out), fps)).toEqual([]);
    const r = compareFrames(readFrameIndices(out), plan.flatMap((s) => range(s.start, s.frames)));
    expect(r.wrong).toEqual([]);
  }, 60_000);

  it('2 倍速：每格跳一格，時間戳記也在格線上', async () => {
    const out = join(dir, 'speed.mp4');
    await renderSegments({
      segments: [
        { src, hasAudio: false, start: 10 / fps, frames: 20, speed: 2 },
        { src, hasAudio: false, start: 100 / fps, frames: 17 },
      ],
      fps,
      width: 320,
      height: 180,
      fadeMs: 30,
      fit: 'fill',
      quality: 'full',
      workDir: join(dir, 'work-speed'),
      out,
    });
    expect(offGrid(videoPts(out), fps)).toEqual([]);
    const want = [...range(0, 20).map((i) => 10 + i * 2), ...range(100, 17)];
    expect(compareFrames(readFrameIndices(out), want).wrong).toEqual([]);
  }, 60_000);
});
