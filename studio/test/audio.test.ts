import { describe, expect, it } from 'vitest';
import { applyOp } from '../src/model/dispatch.ts';
import { speechSpans } from '../src/model/tracks.ts';
import { audioGainAt, dbToGain, duckEnvelope } from '../src/remotion/Layers.tsx';
import type { AudioLayer } from '../src/remotion/props.ts';
import { fixture } from './fixture.ts';

const bgm: AudioLayer = { id: 'i1', start: 0, end: 1000, src: 'x', trimBefore: 0, loop: true, gainDb: -8, fadeIn: 50, fadeOut: 100, duck: true };
const duck = { db: -14, rampFrames: 10 };

describe('BGM 自動壓低', () => {
  it('說話中完全壓低，前後 ramp 格內漸變', () => {
    const speech: [number, number][] = [[100, 200]];
    expect(duckEnvelope(150, speech, 10)).toBe(1);
    expect(duckEnvelope(95, speech, 10)).toBeCloseTo(0.5);
    expect(duckEnvelope(204, speech, 10)).toBeCloseTo(0.5);
    expect(duckEnvelope(50, speech, 10)).toBe(0);
  });

  it('音量 = 基本音量 + 壓低，再乘上淡入淡出', () => {
    const speech: [number, number][] = [[100, 200]];
    expect(audioGainAt(bgm, 500, speech, duck)).toBeCloseTo(dbToGain(-8));
    expect(audioGainAt(bgm, 150, speech, duck)).toBeCloseTo(dbToGain(-22));
    expect(audioGainAt(bgm, 0, speech, duck)).toBe(0); // 淡入起點
    expect(audioGainAt(bgm, 25, speech, duck)).toBeCloseTo(dbToGain(-8) * 0.5);
    expect(audioGainAt(bgm, 950, speech, duck)).toBeCloseTo(dbToGain(-8) * 0.5); // 淡出中
    expect(audioGainAt({ ...bgm, duck: false }, 150, speech, duck)).toBeCloseTo(dbToGain(-8));
  });

  it('說話區間來自時間軸上保留的字，跟著剪輯更新', () => {
    const { p, t } = fixture();
    // 字：0.5–1.2｜2.0–3.0｜3.5–3.7 和 3.8–5.0 只隔 0.1 秒（≤ 0.3 秒合併成一段）
    expect(speechSpans(p, [t], 30)).toEqual([
      [50, 120],
      [200, 300],
      [350, 500],
    ]);
    // 去停頓後剩下的間隔只有 0.2 秒：合併成一整段，BGM 不會在短空檔忽大忽小
    const q = applyOp(p, [t], 'remove_silence', {}, 'claude').project;
    expect(speechSpans(q, [t], 30)).toEqual([[8, 368]]);
  });
});
