import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, mkdirSync, writeFileSync, utimesSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { clipDiff, framesToCheck, looksSame, type MainClip, PART_FRAMES, pictureParts, runsToDraw, soundParts, worstBlock } from '../src/model/picture-keys.ts';
import { DEFAULT_PROPS, type ShortProps } from '../src/remotion/props.ts';
import { badTimes, joinParts, pruneParts, splitParts } from '../src/server/parts.ts';
import { keyframesEvery } from '../src/server/remotion.ts';
import { compareFrames, makeBarcodeClip, offGrid, range, readFrameIndices, videoPts } from './frames.ts';

const page = (id: string, start: number, end: number, text: string) => ({ id, start, end, words: [{ id: `W${id}`, text, start, end }] });
const text = (id: string, start: number, end: number, t: string) => ({ kind: 'text' as const, id, start, end, text: t, template: 'title' as const });
/** 10 秒的片：兩段素材、三頁字幕、一張字卡、片尾 2 秒 */
const base = (): ShortProps => ({
  ...DEFAULT_PROPS,
  durationInFrames: 300,
  captions: { style: 'static', pages: [page('1', 0, 24, '水電很容易'), page('2', 100, 130, '第二頁'), page('3', 200, 239, '第三頁')] } as unknown as ShortProps['captions'],
  visuals: [text('i1', 90, 120, '字卡')],
  framing: [{ from: 0, duration: 130, scale: 1 }, { from: 130, duration: 110, scale: 1.12 }],
  outro: { from: 240, frames: 60, title: '片尾', background: '#fff', color: '#000', accent: '#0af' },
});
const main = (): MainClip[] => [{ from: 0, frames: 130, data: { src: 'a', start: 1 } }, { from: 130, frames: 110, data: { src: 'a', start: 9 } }];
/** 哪幾段變了 */
const changed = (a: unknown[], b: unknown[]) => Array.from({ length: Math.max(a.length, b.length) }, (_, i) => i).filter((i) => JSON.stringify(a[i]) !== JSON.stringify(b[i]));
const diff = (edit: (p: ShortProps, m: MainClip[]) => void) => {
  const [p, m] = [base(), main()];
  edit(p, m);
  return changed(pictureParts(base(), main()), pictureParts(p, m));
};

describe('每段畫面的指紋', () => {
  it('內容一樣，指紋就一樣', () => {
    expect(pictureParts(base(), main())).toHaveLength(300 / PART_FRAMES);
    expect(diff(() => {})).toEqual([]);
  });
  it('改片頭兩個字，只有第一段要重畫', () => {
    expect(diff((p) => (p.captions!.pages[0]!.words[0]!.text = '水電真容易'))).toEqual([0]);
  });
  it('靠近邊界的東西，隔壁段也重畫', () => {
    // 字卡 90–120 格：第 1 段（60–119）和緊鄰的第 2 段（120–179）
    expect(diff((p) => ((p.visuals[0] as { text: string }).text = '改了'))).toEqual([1, 2]);
  });
  it('移動一樣東西：原來的位置和新的位置都重畫', () => {
    expect(diff((p) => (p.visuals = [text('i1', 10, 30, '字卡')]))).toEqual([0, 1, 2]);
  });
  it('換掉一段素材，只有那一段的範圍重畫；片尾底下停的是最後一格，也要重畫', () => {
    expect(diff((_, m) => (m[1]!.data = { src: 'b', start: 9 }))).toEqual([1, 2, 3, 4]);
    expect(diff((_, m) => (m[0]!.data = { src: 'b', start: 1 }))).toEqual([0, 1, 2]);
  });
  it('只換配樂、音量、壓低方式，畫面都不用重畫，聲音要重算', () => {
    const edit = (p: ShortProps) => {
      p.mainGainDb = 3;
      p.audio = [{ id: 'a1', start: 0, end: 300, src: 'x', trimBefore: 0, loop: false, gainDb: -20, fadeIn: 0, fadeOut: 0, duck: true }];
      p.speech = [[0, 30]];
      p.beats = [{ frame: 3, pos: 0 }];
    };
    expect(diff(edit)).toEqual([]);
    const p = base();
    edit(p);
    expect(JSON.stringify(soundParts(p, main()))).not.toBe(JSON.stringify(soundParts(base(), main())));
  });
  it('主軌只換聲道：畫面不用重畫，聲音要重算', () => {
    expect(diff((_, m) => (m[0]!.sound = 'left'))).toEqual([]);
    const m = main();
    m[0]!.sound = 'left';
    expect(JSON.stringify(soundParts(base(), m))).not.toBe(JSON.stringify(soundParts(base(), main())));
  });
  it('改字幕的字不會動到聲音', () => {
    const p = base();
    p.captions!.pages[0]!.words[0]!.text = '改';
    expect(soundParts(p, main())).toEqual(soundParts(base(), main()));
  });
  it('字幕顏色、浮水印、顆粒這類影響整支的，全部重畫', () => {
    const all = [0, 1, 2, 3, 4];
    expect(diff((p) => (p.look = { ...p.look, color: '#f00' }))).toEqual(all);
    expect(diff((p) => (p.grain = 0.2))).toEqual(all);
    expect(diff((p) => (p.watermark = { src: 'x', x: 0, y: 0, width: 0.1, opacity: 1 }))).toEqual(all);
    expect(diff((p) => (p.captions = null))).toEqual(all);
  });
  it('以後加了沒處理過的欄位，當成影響整支，不會漏掉', () => {
    expect(diff((p) => ((p as unknown as Record<string, unknown>).newThing = 1))).toEqual([0, 1, 2, 3, 4]);
  });
  it('只改片尾，前面不重畫', () => {
    expect(diff((p) => (p.outro!.title = '新片尾'))).toEqual([3, 4]);
  });
  it('影片變短，最後一段長度不同要重畫', () => {
    expect(diff((p) => (p.durationInFrames = 290))).toEqual([4]);
  });
});

describe('要重畫哪幾段', () => {
  const have = (s: string) => [...s].map((c) => c === 'o');
  it('連在一起的一起畫，只隔一段的也接起來', () => {
    expect(runsToDraw(have('ooooo'))).toEqual([]);
    expect(runsToDraw(have('xoooo'))).toEqual([[0, 1]]);
    expect(runsToDraw(have('xoxoooxx'))).toEqual([[0, 3], [6, 8]]);
  });
  it('太長的切成幾批，頭尾相接、不漏不重複', () => {
    const runs = runsToDraw(have('x'.repeat(31)));
    expect(runs).toHaveLength(3);
    expect(runs[0]![0]).toBe(0);
    expect(runs.at(-1)![1]).toBe(31);
    runs.slice(1).forEach((r, i) => expect(r[0]).toBe(runs[i]![1]));
  });
});

describe('抽查', () => {
  it('先看緊鄰重畫段落的那幾格，不看重畫的段落', () => {
    const got = framesToCheck([true, false, true, true, true], 290);
    expect(got).toContain(59);
    expect(got).toContain(120);
    expect(got.every((f) => (f < 60 || f >= 120) && f < 290)).toBe(true);
    expect(got.length).toBeLessThanOrEqual(6);
  });
  it('全部重畫時不用抽查', () => expect(framesToCheck([false, false], 120)).toEqual([]));
  it('雜訊差很小，少一塊字差很大', () => {
    const a = new Uint8Array(64 * 64).fill(100);
    const noisy = a.map((v, i) => v + (i % 2 ? 6 : -6));
    expect(worstBlock(a, noisy, 64)).toBeLessThan(1);
    const missing = a.slice();
    for (let y = 8; y < 16; y++) for (let x = 8; x < 12; x++) missing[y * 64 + x] = 255;
    expect(worstBlock(a, missing, 64)).toBeGreaterThan(50);
    expect(worstBlock(a, new Uint8Array(3), 64)).toBe(Infinity);
  });
  describe('重畫一段再比：雜訊閃一下就過，真的畫錯會持續或一大片', () => {
    const [W, H, N] = [64, 64, 30];
    const clip = (paint: (frame: number, x: number, y: number) => number) =>
      Uint8Array.from({ length: W * H * N }, (_, i) => paint(Math.floor(i / (W * H)), i % W, Math.floor(i / W) % H));
    const base = clip(() => 100);
    const compare = (b: Uint8Array) => clipDiff(base, b, W * H, W, 10);
    const inBlock = (x: number, y: number, cx: number, cy: number) => Math.floor(x / 8) === cx && Math.floor(y / 8) === cy;
    it('零星幾小格差到 20、每次幾格就過：一樣', () => {
      const d = compare(clip((f, x, y) => (inBlock(x, y, f % 5, 2) || (f % 10 < 5 && inBlock(x, y, 6, 6)) ? 120 : 100)));
      expect(d).toEqual({ worst: 20, longest: 5, most: 2 });
      expect(looksSame(d, N)).toBe(true);
    });
    it('只有一小格，但是一直在（少一個標點）：不一樣', () => {
      const d = compare(clip((_f, x, y) => (inBlock(x, y, 3, 3) ? 112 : 100)));
      expect(d).toEqual({ worst: 12, longest: N, most: 1 });
      expect(looksSame(d, N)).toBe(false);
    });
    it('只有一格，但是一大片（拿錯格）：不一樣', () => {
      const d = compare(clip((f, x) => (f === 9 && x < 32 ? 112 : 100)));
      expect(d).toEqual({ worst: 12, longest: 1, most: 32 });
      expect(looksSame(d, N)).toBe(false);
    });
    it('最後一段很短時，從頭到尾都差就算不一樣；格數不一樣也是', () => {
      expect(looksSame({ worst: 12, longest: 3, most: 1 }, 3)).toBe(false);
      expect(looksSame(compare(base.slice(W * H)), N)).toBe(false);
    });
  });
  it('格數不對、時間不對都抓得到', () => {
    const ok = range(0, 5).map((n) => n / 30);
    expect(badTimes([ok[1]!, ok[0]!, ...ok.slice(2)], 30, 5)).toBeNull();
    expect(badTimes(ok, 30, 6)).toContain('5 格');
    expect(badTimes([...ok.slice(0, 4), 0.2], 30, 5)).toContain('第 4 格');
  });
});

describe('切開再接起來', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parts-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  it('關鍵影格只加在壓縮影像的那一道', () => {
    expect(keyframesEvery(['-i', 'x', '-c:v', 'copy'], 60)).toEqual(['-i', 'x', '-c:v', 'copy']);
    expect(keyframesEvery(['-c:v', 'libx264', '-crf', '18'], 60)).toEqual(['-c:v', 'libx264', '-force_key_frames', 'expr:eq(mod(n,60),0)', '-forced-idr', '1', '-crf', '18']);
  });
  it('一格不多、一格不少、順序和時間都對（含 B 影格、最後一段較短、換過中間一段）', async () => {
    const fps = 30;
    const total = 200;
    const src = join(dir, 'src.mp4');
    makeBarcodeClip(src, { fps, seconds: total / fps, width: 320, height: 180 });
    const encode = async (name: string, from: number, to: number) => {
      const whole = join(dir, `${name}.mp4`);
      execFileSync('ffmpeg', ['-y', '-v', 'error', '-i', src, '-vf', `trim=start_frame=${from}:end_frame=${to},setpts=PTS-STARTPTS`, ...keyframesEvery(['-c:v', 'libx264', '-bf', '3'], PART_FRAMES), whole]);
      const cuts = Array.from({ length: Math.ceil((to - from) / PART_FRAMES) - 1 }, (_, i) => (i + 1) * PART_FRAMES);
      await splitParts(whole, cuts, join(dir, `${name}-%02d.mov`));
      return readdirSync(dir).filter((f) => f.startsWith(`${name}-`)).toSorted().map((f) => join(dir, f));
    };
    const files = await encode('all', 0, total);
    expect(files).toHaveLength(4);
    files[1] = (await encode('again', 60, 120))[0]!;
    const sound = join(dir, 's.wav');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=440:r=48000:d=${total / fps}`, sound]);
    const out = join(dir, 'out.mov');
    await joinParts(files, sound, { fps, durationInFrames: total }, out);
    const pts = videoPts(out);
    expect(pts).toHaveLength(total);
    expect(offGrid(pts, fps)).toEqual([]);
    expect(compareFrames(readFrameIndices(out), range(0, total)).mismatches).toBe(0);
    await expect(joinParts(files.slice(1), sound, { fps, durationInFrames: total }, join(dir, 'bad.mov'))).rejects.toThrow('格');
  });
  it('最後一段只有 3 格、畫面全黑（資料量極小），也不會漏接', async () => {
    const whole = join(dir, 'black.mp4');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=30', '-frames:v', '123', ...keyframesEvery(['-c:v', 'libx264'], PART_FRAMES), '-pix_fmt', 'yuv420p', whole]);
    await splitParts(whole, [60, 120], join(dir, 'black-%02d.mov'));
    const files = readdirSync(dir).filter((f) => f.startsWith('black-')).toSorted().map((f) => join(dir, f));
    const sound = join(dir, 's2.wav');
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=440:r=48000:d=4.1', sound]);
    await joinParts(files, sound, { fps: 30, durationInFrames: 123 }, join(dir, 'black-out.mov'));
    expect(videoPts(join(dir, 'black-out.mov'))).toHaveLength(123);
  });
  it('清理：三天沒用的丟掉，剪接檔每種畫質只留最新，不認得的檔案不碰', () => {
    const d = join(dir, 'render');
    mkdirSync(join(d, 'parts'), { recursive: true });
    const now = Date.now();
    const put = (f: string, days: number) => {
      writeFileSync(join(d, f), 'x');
      utimesSync(join(d, f), new Date(now), new Date(now - days * 86_400_000));
    };
    const h = (c: string) => c.repeat(20);
    put(`parts/${h('a')}.mov`, 0);
    put(`parts/${h('b')}.mov`, 4);
    put(`cut-full-${h('a')}.mp4`, 0);
    put(`cut-full-${h('b')}.mp4`, 1);
    put(`cut-preview-${h('c')}.mp4`, 1);
    put(`sound-${h('a')}.wav`, 0);
    put('half-1-full.mp4', 2);
    put('使用者的檔案.mp4', 90);
    pruneParts(d, now);
    const left = ['parts/' + h('a') + '.mov', `cut-full-${h('a')}.mp4`, `cut-preview-${h('c')}.mp4`, `sound-${h('a')}.wav`, '使用者的檔案.mp4'];
    left.forEach((f) => expect(existsSync(join(d, f)), f).toBe(true));
    [`parts/${h('b')}.mov`, `cut-full-${h('b')}.mp4`, 'half-1-full.mp4'].forEach((f) => expect(existsSync(join(d, f)), f).toBe(false));
  });
});
