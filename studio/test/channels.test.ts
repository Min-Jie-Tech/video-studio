// 左右聲道不平均的素材：判斷、說明、開關，以及真的跑 ffmpeg 量、剪一次。素材都用 ffmpeg 合成。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { measureChannels, measureLufs, probe, renderSegments } from '../src/media/ffmpeg.ts';
import { centeredGainDb, channelNote, channelWindows, type ChannelWindow, judgeChannels, mainChannel } from '../src/model/channels.ts';
import { applyOp } from '../src/model/dispatch.ts';
import type { ChannelGap } from '../src/model/types.ts';
import { cutKey } from '../src/server/parts.ts';
import { fixture } from './fixture.ts';

/** 一小段：左右各多少 dB、兩邊的波形相關 */
const win = (l: number, r: number, corr = 0.6): ChannelWindow => {
  const [left, right] = [10 ** (l / 10), 10 ** (r / 10)];
  return { left, right, cross: corr * Math.sqrt(left * right) };
};
const many = (n: number, w: ChannelWindow) => Array.from({ length: n }, () => w);

describe('判斷左右聲道', () => {
  it('差 3 dB 以上才算，記下哪一邊大聲、差多少', () => {
    expect(judgeChannels(many(20, win(60, 57.1)))).toBeNull();
    expect(judgeChannels(many(20, win(60, 56.6)))).toEqual({ louder: 'left', diffDb: 3.4 });
    expect(judgeChannels(many(20, win(51, 60)))).toEqual({ louder: 'right', diffDb: 9 });
  });
  it('沒有聲音、沒有資料：不算', () => {
    expect(judgeChannels([])).toBeNull();
    expect(judgeChannels(many(5, { left: 0, right: 0, cross: 0 }))).toBeNull();
  });
  it('一邊完全沒聲音、或只有底噪：不用比內容', () => {
    expect(judgeChannels(many(5, { left: 1e6, right: 0, cross: 0 }))).toEqual({ louder: 'left', diffDb: 60 });
    expect(judgeChannels(many(5, win(60, 25, 0)))).toEqual({ louder: 'left', diffDb: 35 });
  });
  it('停頓時哪邊大聲不看', () => {
    expect(judgeChannels([...many(16, win(60, 51)), ...many(4, win(20, 24, 0))])).toEqual({ louder: 'left', diffDb: 9 });
  });
  it('兩支麥克風分開收：有幾段是另一邊比較大聲，不處理', () => {
    expect(judgeChannels([...many(18, win(60, 50, 0.9)), ...many(2, win(50, 58, 0.9))])).toMatchObject({ louder: 'left', stereo: true });
  });
  it('左右內容不同（相關很低），不處理', () => {
    expect(judgeChannels(many(20, win(60, 54, 0.05)))).toEqual({ louder: 'left', diffDb: 6, stereo: true });
    // 波形上下顛倒還是同一個聲音
    expect(judgeChannels(many(20, win(60, 54, -0.9)))).toEqual({ louder: 'left', diffDb: 6 });
  });
  it('左右交錯的 PCM 切成小段，最後不滿一段的丟掉', () => {
    expect(channelWindows(Int16Array.from([3, 1, 4, 2, 5, 5]), 2)).toEqual([{ left: 25, right: 5, cross: 11 }]);
  });
});

describe('開關和說明', () => {
  const left: ChannelGap = { louder: 'left', diffDb: 9 };
  it('預設處理；關掉、立體聲、沒有這個欄位的舊素材都不處理', () => {
    expect(mainChannel({ channels: left }, {})).toBe('left');
    expect(mainChannel({ channels: left }, { balanceVoice: false })).toBeUndefined();
    expect(mainChannel({ channels: { ...left, stereo: true } }, {})).toBeUndefined();
    expect(mainChannel({}, {})).toBeUndefined();
  });
  it('說明只有一行，寫清楚會怎麼處理', () => {
    expect(channelNote({}, {})).toBeNull();
    expect(channelNote({ channels: left }, {})).toBe('聲音偏左（左聲道比右聲道大 9.0 dB），輸出時主軌會把左聲道放到左右兩邊，原始檔不動（不要的話 project_settings 的 balance_voice 設 false）');
    expect(channelNote({ channels: left }, { balanceVoice: false })).toMatch(/維持原樣$/);
    expect(channelNote({ channels: { louder: 'right', diffDb: 4, stereo: true } }, {})).toMatch(/^聲音偏右.*不處理$/);
    expect(channelNote({ channels: { louder: 'right', diffDb: 60 } }, {})).toMatch(/^聲音只在右聲道/);
  });
  it('專案設定可以關掉再打開', () => {
    const { p, t } = fixture();
    const off = applyOp(p, [t], 'settings', { balanceVoice: false }, 'claude');
    expect(off.changed).toBe(true);
    expect(off.project.settings.balanceVoice).toBe(false);
    expect(applyOp(off.project, [t], 'settings', { balanceVoice: false }, 'claude').changed).toBe(false);
    expect(applyOp(off.project, [t], 'settings', { balanceVoice: true }, 'claude').project.settings.balanceVoice).toBe(true);
    // 預設就是開的
    expect(applyOp(p, [t], 'settings', { balanceVoice: true }, 'claude').changed).toBe(false);
  });
});

describe('真的跑 ffmpeg', () => {
  let dir = '';
  const file = (name: string) => join(dir, `${name}.mp4`);
  /** 會停頓的聲音，左右各自的內容 */
  const synth = (name: string, channels: string[]) =>
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=gray:s=64x64:r=30:d=8', '-f', 'lavfi', '-i', `aevalsrc='${channels.join('|')}':s=48000:d=8`, '-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac', '-b:a', '192k', file(name)]);
  const tone = (gain: number, hz = 300) => `${gain}*lt(mod(t,2),1.5)*sin(2*PI*${hz}*t)`;
  /** 成片左右聲道各自的平均音量（dB） */
  const sides = (f: string) =>
    ['c0', 'c1'].map((c) => {
      const pcm = execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vn', '-af', `pan=mono|c0=${c}`, '-f', 's16le', '-']);
      const s = new Int16Array(new Uint8Array(pcm).buffer);
      return 10 * Math.log10(s.reduce((n, v) => n + v * v, 0) / s.length + 1e-9);
    }) as [number, number];
  const cut = async (name: string, channel?: 'left' | 'right') => {
    const out = join(dir, `${name}-${channel ?? 'as-is'}.mp4`);
    await renderSegments({
      segments: [{ src: file(name), hasAudio: true, ...(channel && { channel }), start: 0, frames: 90 }, { src: file(name), hasAudio: true, ...(channel && { channel }), start: 4, frames: 90 }],
      fps: 30, width: 64, height: 64, fadeMs: 30, fit: 'fill', quality: 'preview', workDir: join(dir, `work-${name}-${channel}`), out,
    });
    return out;
  };
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'channels-test-'));
    synth('left', [tone(0.4), tone(0.4 * 10 ** (-9 / 20))]);
    synth('right', [tone(0.4 * 10 ** (-4 / 20)), tone(0.4)]);
    synth('even', [tone(0.4), tone(0.4)]);
    synth('mono', [tone(0.4)]);
    synth('stereo', [tone(0.4), tone(0.2, 470)]);
    synth('two-mics', [`0.4*lt(mod(t,4),3)*sin(2*PI*300*t)`, `0.3*gte(mod(t,4),3)*sin(2*PI*300*t)`]);
  }, 60_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('左大右小、右大左小：量到差多少', async () => {
    expect(await measureChannels(file('left'))).toEqual({ louder: 'left', diffDb: 9 });
    expect(await measureChannels(file('right'))).toEqual({ louder: 'right', diffDb: 4 });
  });
  it('左右平均的不算；單聲道看得出來（匯入時不量）', async () => {
    expect(await measureChannels(file('even'))).toBeNull();
    expect((await probe(file('mono'))).audioChannels).toBe(1);
    expect((await probe(file('left'))).audioChannels).toBe(2);
  });
  it('立體聲、兩支麥克風分開收：記下來但不處理', async () => {
    expect(await measureChannels(file('stereo'))).toMatchObject({ louder: 'left', stereo: true });
    expect(await measureChannels(file('two-mics'))).toMatchObject({ louder: 'left', stereo: true });
  });
  it('讀不到聲音會丟例外，不會當成平均', async () => {
    await expect(measureChannels(join(dir, 'none.mp4'))).rejects.toThrow();
  });
  it('剪接後左右一樣大，用的是大聲的那一邊；沒標記的維持原樣', async () => {
    const [l0, r0] = sides(await cut('left'));
    expect(l0 - r0).toBeCloseTo(9, 0);
    for (const [name, channel] of [['left', 'left'], ['right', 'right']] as const) {
      const [l, r] = sides(await cut(name, channel));
      expect(Math.abs(l - r)).toBeLessThan(0.1);
      expect(Math.abs(l - l0)).toBeLessThan(0.3);
    }
  }, 60_000);
  it('放到兩邊後響度大多少，和算的一樣（配樂音量依這個決定）', async () => {
    const [before, after] = [await measureLufs(await cut('left')), await measureLufs(await cut('left', 'left'))];
    expect(Math.abs(after! - before! - centeredGainDb(9))).toBeLessThan(0.2);
  }, 60_000);
  it('剪接檔的指紋：換聲道就不同，沒有這個欄位時和以前一樣', async () => {
    const seg = { src: file('left'), start: 0, frames: 90 };
    const key = (s: object) => cutKey({ segments: [s] }, [seg.src]);
    expect(await key({ ...seg, channel: 'left' })).not.toBe(await key(seg));
    expect(await key({ ...seg, channel: undefined })).toBe(await key(seg));
  });
});
