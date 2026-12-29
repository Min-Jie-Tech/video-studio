import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  LIMITER_WARN_DB,
  loudnessFilter,
  loudnessReport,
  measureLufs,
  MAKEUP_MAX_DB,
  nextHeadroomDb,
  nextMakeupDb,
  normalizeLoudness,
  parseEbur128,
} from '../src/media/ffmpeg.ts';

describe('響度標準化', () => {
  it('整段加同一個增益，限幅在目標真峰值再預留 AAC 的 0.5 dB', () => {
    expect(loudnessFilter(-17.9, -14, -1)).toBe(
      'volume=3.90dB,aresample=192000,alimiter=limit=0.8414:attack=1:release=50:level=0:latency=1,aresample=48000',
    );
  });
  it('太大聲就減增益；限幅值在 alimiter 允許的範圍內', () => {
    expect(loudnessFilter(-10, -14, -1)).toMatch(/^volume=-4\.00dB,/);
    expect(loudnessFilter(-14, -14, 3)).toMatch(/limit=1\.0000/);
    expect(loudnessFilter(-14, -14, -40)).toMatch(/limit=0\.0625/);
  });
  it('多預留的量會壓低限幅值', () => {
    expect(loudnessFilter(-17.9, -14, -1, 1.5)).toMatch(/limit=0\.7079/);
  });
  it('輸出後真峰值超標才重做，下次多預留超出的量再加 0.3 dB', () => {
    expect(nextHeadroomDb(-1.6, -1.5, 0)).toBeNull();
    expect(nextHeadroomDb(null, -1.5, 0)).toBeNull();
    expect(nextHeadroomDb(-0.1, -1.5, 0)).toBe(1.7);
    expect(nextHeadroomDb(-1.2, -1.5, 1.7)).toBe(2.3);
  });
  it('輸出後比目標小聲超過 0.5 才多補，有上限', () => {
    expect(nextMakeupDb(-14.5, -14, 0, 0)).toBeNull();
    expect(nextMakeupDb(null, -14, 0, 0)).toBeNull();
    expect(nextMakeupDb(-15.3, -14, 0, 0.8)).toBe(1.8);
    expect(nextMakeupDb(-19, -14, 0, 0)).toBe(MAKEUP_MAX_DB);
    expect(nextMakeupDb(-15, -14, MAKEUP_MAX_DB, 0)).toBeNull();
  });
  it('很尖的音效讓限幅多壓很多時不硬補', () => {
    expect(nextMakeupDb(-16.3, -14, 0, 3.1)).toBeNull();
  });
});

describe('讀 ebur128 的結果', () => {
  const summary = (i: string, peak: string) =>
    `[Parsed_ebur128_0 @ 0x1] t: 5.9  TARGET:-23 LUFS    M: -15.0 S: -15.2     I: -18.0 LUFS       LRA:   1.0 LU  FTPK: -3.0 dBFS  TPK: -2.0 dBFS\n` +
    `[Parsed_ebur128_0 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:         ${i} LUFS\n    Threshold: -26.3 LUFS\n\n` +
    `  Loudness range:\n    LRA:         5.1 LU\n\n  True peak:\n    Peak:       ${peak} dBFS\n`;
  it('取最後的摘要（不是逐格的紀錄）', () => {
    expect(parseEbur128(summary('-16.3', '-4.6'))).toEqual({ lufs: -16.3, truePeak: -4.6 });
  });
  it('沒有聲音：響度 -70 當作量不到；峰值 -inf 也是', () => {
    expect(parseEbur128(summary('-70.0', '-inf'))).toEqual({ lufs: null, truePeak: null });
  });
});

describe('render 訊息的響度', () => {
  it('寫量到的響度和真峰值，不是目標值', () => {
    expect(loudnessReport({ before: -19.74, after: -14.2, truePeak: -1.3, extraHeadroomDb: 0 }, -14, -1.5)).toEqual([
      '響度 -19.7 → -14.2 LUFS（目標 -14）、真峰值 -1.3 dBTP',
    ]);
  });
  it('2026-12-18 地圖片 v46：限幅多壓 3.1 dB、成片 -16.3 LUFS 要警告', () => {
    const lines = loudnessReport({ before: -19.7, after: -16.3, truePeak: -4.6, extraHeadroomDb: 3.1 }, -14, -1.5);
    expect(lines[0]).toBe('響度 -19.7 → -16.3 LUFS（目標 -14）、真峰值 -4.6 dBTP');
    expect(lines.slice(1)).toEqual([
      '⚠ 限幅壓了 3.1 dB，成片 -16.3 LUFS，低於目標 -14：檢查有沒有特別尖的音效（例如衝擊音），調小再輸出',
    ]);
  });
  it(`限幅多壓超過 ${LIMITER_WARN_DB} dB 就警告，響度還在範圍內也說`, () => {
    expect(loudnessReport({ before: -18, after: -14.6, truePeak: -1.8, extraHeadroomDb: 1.6 }, -14, -1.5)[1]).toBe(
      '⚠ 限幅壓了 1.6 dB，成片 -14.6 LUFS（還在目標範圍內）：檢查有沒有特別尖的音效（例如衝擊音），調小再輸出',
    );
    expect(loudnessReport({ before: -18, after: -14.4, truePeak: -1.8, extraHeadroomDb: 1.5 }, -14, -1.5)).toHaveLength(1);
  });
  it('沒有多壓，但響度離目標超過 1 LU 也警告', () => {
    expect(loudnessReport({ before: -21.9, after: -19.9, truePeak: -1.7, extraHeadroomDb: 0 }, -14, -1.5)[1]).toBe(
      '⚠ 成片 -19.9 LUFS，低於目標 -14：限幅壓掉太多，檢查有沒有特別尖的音效（例如衝擊音），調小再輸出',
    );
    expect(loudnessReport({ before: -10, after: -12.8, truePeak: -1.6, extraHeadroomDb: 0 }, -14, -1.5)[1]).toBe(
      '⚠ 成片 -12.8 LUFS，高於目標 -14',
    );
    expect(loudnessReport({ before: -15, after: -14.9, truePeak: -1.6, extraHeadroomDb: 0 }, -14, -1.5)).toHaveLength(1);
  });
  it('自動多補過要寫出來；補了還是不夠也要警告', () => {
    expect(loudnessReport({ before: -24.8, after: -14.1, truePeak: -1.7, extraHeadroomDb: 0, makeupDb: 1.4 }, -14, -1.5)).toEqual([
      '響度 -24.8 → -14.1 LUFS（目標 -14）、真峰值 -1.7 dBTP；原本偏小聲，已自動多補 1.4 dB',
    ]);
    expect(loudnessReport({ before: -30, after: -16, truePeak: -1.7, extraHeadroomDb: 0, makeupDb: 3 }, -14, -1.5)[1]).toMatch(/^⚠ 成片 -16\.0 LUFS，低於目標 -14：自動多補之後還是不夠/);
  });
  it('真峰值重做三次還是超過品檢上限（目標再多 0.5）才警告', () => {
    expect(loudnessReport({ before: -10.7, after: -14, truePeak: -1.4, extraHeadroomDb: 0.8 }, -14, -1.5)).toHaveLength(1);
    expect(loudnessReport({ before: -10.7, after: -14, truePeak: -0.9, extraHeadroomDb: 2.3 }, -14, -1.5).at(-1)).toBe(
      '⚠ 真峰值 -0.9 dBTP，限幅重做三次還是壓不到 -1.5',
    );
  });
  it('量不到響度（沒有聲音）', () => {
    expect(loudnessReport({ before: NaN, after: null, truePeak: null, extraHeadroomDb: 0 }, -14, -1.5)).toEqual([
      '響度 ? → 量不到（沒有聲音？）',
    ]);
  });
});

// 真的跑 ffmpeg：回傳的 after 是輸出後量到的值，限幅壓太多時看得出來
describe('normalizeLoudness 回傳量到的值', () => {
  let dir = '';
  const synth = (name: string, expr: string) => {
    const f = join(dir, `${name}.wav`);
    execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=48000:d=6`, '-ac', '2', f]);
    return f;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'loudness-test-'));
  });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('一般的聲音：到目標、不用多壓、沒有警告', async () => {
    const out = join(dir, 'tone.mp4');
    const r = await normalizeLoudness(synth('tone', '0.05*sin(2*PI*440*t)'), out, -14, -1.5);
    expect(r.after).not.toBeNull();
    expect(Math.abs(r.after! + 14)).toBeLessThanOrEqual(0.3);
    expect(r.after).toBe(await measureLufs(out));
    expect(r.extraHeadroomDb).toBe(0);
    expect(loudnessReport(r, -14, -1.5)).toHaveLength(1);
  }, 30_000);

  it('錄得很小聲、尖峰又多的人聲：自動多補到目標附近，真峰值還是壓得住', async () => {
    const out = join(dir, 'quiet.mp4');
    // 像講話：一個字一個字的尖峰，平均很小聲
    const src = synth('quiet', '0.65*sin(2*PI*220*t)*exp(-38*mod(t,0.25))');
    const plain = join(dir, 'quiet-plain.mp4');
    const before = await measureLufs(src);
    execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-af', loudnessFilter(before!, -14, -1.5), '-c:a', 'aac', '-b:a', '192k', plain]);
    expect(await measureLufs(plain)).toBeLessThan(-14.5);
    const r = await normalizeLoudness(src, out, -14, -1.5);
    expect(r.makeupDb).toBeGreaterThan(0);
    expect(Math.abs(r.after! + 14)).toBeLessThanOrEqual(0.5);
    expect(r.after).toBe(await measureLufs(out));
    expect(r.truePeak).toBeLessThanOrEqual(-1.5);
  }, 30_000);

  it('很尖的方波脈衝（像衝擊音）：限幅多壓、成片低於目標，回報的是量到的值並警告', async () => {
    const out = join(dir, 'impact.mp4');
    const src = synth('impact', 'if(lt(mod(t,0.5),0.02),0.9*sgn(sin(2*PI*150*t)),0)+0.05*sin(2*PI*440*t)');
    const r = await normalizeLoudness(src, out, -14, -1.5);
    expect(r.extraHeadroomDb).toBeGreaterThan(0);
    expect(r.after).toBeLessThan(-15);
    expect(r.after).toBe(await measureLufs(out));
    expect(r.truePeak).toBeLessThanOrEqual(-1.5);
    expect(loudnessReport(r, -14, -1.5).slice(1).join('')).toMatch(/^⚠.*低於目標 -14/);
  }, 30_000);
});
