import { describe, expect, it } from 'vitest';
import { ANIM_IN, animFrame } from '../src/model/anim.ts';
import { applyOp } from '../src/model/dispatch.ts';
import { DEFAULT_TEXT_STYLES, mergeTextStyles, styleExtent } from '../src/model/textstyle.ts';
import { fixture } from './fixture.ts';

const FPS = 30;

describe('文字動畫', () => {
  it('進場結束、出場開始前都回到原樣', () => {
    for (const spec of [{ in: 'pop' }, { in: 'zoom' }, { in: 'blur' }, { in: 'from_left' }, { in: 'drop' }, { in: 'typewriter' }] as const) {
      const mid = animFrame({ ...spec, out: 'fade' }, 45, 90, FPS);
      expect(mid).toEqual({ opacity: 1, tx: 0, ty: 0, scale: 1, rotate: 0, blur: 0, reveal: 1 });
    }
  });

  it('彈入：從小開始、稍微超過再回到 1', () => {
    const scales = Array.from({ length: 12 }, (_, f) => animFrame({ in: 'pop' }, f, 90, FPS).scale);
    expect(scales[0]).toBeCloseTo(0.6, 5);
    expect(Math.max(...scales)).toBeGreaterThan(1);
    expect(scales[11]).toBe(1);
  });

  it('從下滑入、掉落：位移從下方／上方回到 0；打字機逐字出現', () => {
    expect(animFrame({ in: 'from_bottom' }, 0, 90, FPS).ty).toBeGreaterThan(0.5);
    expect(animFrame({ in: 'drop' }, 0, 90, FPS).ty).toBeLessThan(-1);
    expect(animFrame({ in: 'from_right' }, 0, 90, FPS).tx).toBeGreaterThan(1);
    const r = [0, 6, 12, 24].map((f) => animFrame({ in: 'typewriter' }, f, 90, FPS).reveal);
    expect(r).toEqual([0, 0.25, 0.5, 1]);
  });

  it('影片第 0 格就在的字：第一格就完整看得到、快到定位，之後照樣動完', () => {
    for (const i of ANIM_IN.filter((x) => x !== 'typewriter')) {
      const f = animFrame({ in: i }, 0, 90, FPS, true);
      expect([i, f.opacity, f.blur, f.reveal]).toEqual([i, 1, 0, 1]);
      expect(Math.abs(f.scale - 1)).toBeLessThan(0.06);
      expect(Math.abs(f.tx) + Math.abs(f.ty)).toBeLessThan(0.4);
      expect(animFrame({ in: i }, 45, 90, FPS, true)).toEqual(animFrame({ in: i }, 45, 90, FPS));
      // 出場照舊
      expect(animFrame({ in: i, out: 'fade' }, 90, 90, FPS, true).opacity).toBe(0);
    }
    // 不是開場的照舊從看不見開始；打字機本來就是一個字一個字出來
    expect(animFrame({ in: 'pop' }, 0, 90, FPS).opacity).toBe(0);
    expect(animFrame({ in: 'typewriter' }, 0, 90, FPS, true).reveal).toBe(0);
  });
  it('出場：最後一格消失；縮小、往下滑、放大消失', () => {
    expect(animFrame({ out: 'fade' }, 90, 90, FPS).opacity).toBe(0);
    expect(animFrame({ out: 'shrink' }, 89, 90, FPS).scale).toBeLessThan(0.7);
    expect(animFrame({ out: 'slide_down' }, 89, 90, FPS).ty).toBeGreaterThan(0.4);
    expect(animFrame({ out: 'zoom_out' }, 89, 90, FPS).scale).toBeGreaterThan(1.3);
    // none：一直保持不透明
    expect(animFrame({ out: 'none' }, 90, 90, FPS).opacity).toBe(1);
  });

  it('循環：呼吸、晃動、上下飄，進出場時強度漸弱', () => {
    const at = (loop: 'breathe' | 'wiggle' | 'float', f: number) => animFrame({ loop }, f, 300, FPS);
    expect(Math.max(...Array.from({ length: 60 }, (_, i) => at('breathe', 60 + i).scale))).toBeGreaterThan(1.03);
    expect(Math.max(...Array.from({ length: 30 }, (_, i) => Math.abs(at('wiggle', 60 + i).rotate)))).toBeGreaterThan(2);
    expect(Math.max(...Array.from({ length: 60 }, (_, i) => Math.abs(at('float', 60 + i).ty)))).toBeGreaterThan(0.07);
    expect(at('wiggle', 0).rotate).toBe(0);
  });
});

describe('花字樣式', () => {
  it('style.yaml 可以只覆寫部分欄位、也可以新增', () => {
    const s = mergeTextStyles({ neon: { glow: '#00E5FF' }, brand: { name: '品牌紅', fill: '#FFFFFF', stroke: { color: '#B71C1C', width: 0.12 } } });
    expect(s.neon).toMatchObject({ name: '霓虹', glow: '#00E5FF', fill: '#FFFFFF' });
    expect(s.brand).toMatchObject({ name: '品牌紅', highlight: DEFAULT_TEXT_STYLES.classic!.highlight });
    expect(s.classic).toEqual(DEFAULT_TEXT_STYLES.classic);
  });

  it('底框、描邊在字外面多佔的大小（排版估算用）', () => {
    expect(styleExtent(DEFAULT_TEXT_STYLES.tag!)).toEqual({ x: 0.76, y: 0.24 });
    expect(styleExtent(DEFAULT_TEXT_STYLES.double!).x).toBeCloseTo(0.4, 5);
    expect(styleExtent(DEFAULT_TEXT_STYLES.bubble!).y).toBeCloseTo(0.61, 5);
  });

  it('字卡、字幕、爆字都可以指定樣式和動畫；格式錯誤會擋下', () => {
    const { p, t } = fixture();
    let q = applyOp(p, [t], 'tracks', { add: [{ kind: 'text', role: 'title' }] }, 'claude').project;
    const track = q.layers![0]!.id;
    q = applyOp(q, [t], 'items', { add: [{ track, at: 'W00003', text: '重點', style: 'neon', anim: { in: 'drop', loop: 'wiggle' } }] }, 'claude').project;
    const item = q.layers![0]!.items[0]!;
    expect(item).toMatchObject({ style: 'neon', anim: { in: 'drop', loop: 'wiggle' } });
    q = applyOp(q, [t], 'items', { update: [{ item: item.id, style: null, anim: null }] }, 'claude').project;
    expect(q.layers![0]!.items[0]!.style).toBeUndefined();
    expect(q.layers![0]!.items[0]!.anim).toBeUndefined();
    expect(() => applyOp(q, [t], 'items', { update: [{ item: item.id, anim: { in: 'spin' } }] }, 'claude')).toThrow('anim.in 只能是');
    expect(() => applyOp(q, [t], 'items', { update: [{ item: item.id, style: '霓虹 粉' }] }, 'claude')).toThrow('style 要是花字樣式 ID');

    const c = applyOp(q, [t], 'captions', { textStyle: 'yellow', emphasis: 'marker', anim: 'from_bottom' }, 'you');
    expect(c.project.captions).toMatchObject({ textStyle: 'yellow', emphasis: 'marker', anim: 'from_bottom' });
    expect(c.summary).toContain('螢光筆底');
    const reset = applyOp(c.project, [t], 'captions', { textStyle: null, emphasis: null, anim: null }, 'you').project.captions!;
    expect([reset.textStyle, reset.emphasis, reset.anim]).toEqual([undefined, undefined, undefined]);
    expect(() => applyOp(q, [t], 'captions', { emphasis: 'blink' }, 'you')).toThrow('emphasis 只能是');

    let e = applyOp(q, [t], 'effects', { addPops: [{ word: 'W00003', style: 'depth' }] }, 'claude').project;
    expect(e.effects!.pops[0]).toMatchObject({ id: 'X1', style: 'depth' });
    e = applyOp(e, [t], 'effects', { updatePops: [{ pop: 'X1', style: null, text: '聊聊' }] }, 'claude').project;
    expect(e.effects!.pops[0]).toEqual({ id: 'X1', from: 'W00003', to: 'W00003', zoom: true, text: '聊聊' });
  });
});
