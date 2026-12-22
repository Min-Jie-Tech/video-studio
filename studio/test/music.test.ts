import { describe, expect, it } from 'vitest';
import { type BarEnergy, peaks, snapToDownbeat, suggestSections } from '../src/model/music.ts';

// 一首 2 秒一小節的歌：前奏 8 小節（安靜）→ 主歌 16 → 副歌 16（大聲）→ 主歌 16 → 副歌 16 → 尾奏 8
function song(): { bars: BarEnergy[]; duration: number } {
  const plan: [number, number, number][] = [
    [8, -36, 0.03],
    [16, -30, 0.2],
    [16, -23, 0.4],
    [16, -30, 0.2],
    [16, -23, 0.4],
    [8, -34, 0.05],
  ];
  const bars: BarEnergy[] = [];
  let t = 0;
  for (const [n, loud, onset] of plan) for (let i = 0; i < n; i++, t += 2) bars.push({ t, loud, onset });
  return { bars, duration: t };
}

describe('音樂段落建議', () => {
  it('30 秒的影片：建議從副歌進來的地方開始，起點在小節上', () => {
    const { bars, duration } = song();
    const s = suggestSections(bars, duration, 30);
    // 副歌從 48 秒、112 秒開始
    expect([48, 112]).toContain(s[0]!.start);
    expect(s[0]!.reason).toBe('副歌進來');
    expect(s[0]!.end - s[0]!.start).toBe(30);
    // 建議彼此重疊不到一半
    for (const a of s) for (const b of s) if (a !== b) expect(Math.abs(a.start - b.start)).toBeGreaterThanOrEqual(15);
    expect(s.every((x) => bars.some((b) => b.t === x.start))).toBe(true);
  });

  it('影片比音樂長：只建議整首從頭放', () => {
    const { bars, duration } = song();
    expect(suggestSections(bars, duration, 400)).toEqual([{ start: 0, end: duration, score: 0, reason: '整首（比要用的長度短，會從頭放）' }]);
  });

  it('段落不會超出音樂結尾；沒有分析資料就不建議', () => {
    const { bars, duration } = song();
    expect(suggestSections(bars, duration, 60).every((x) => x.end <= duration)).toBe(true);
    expect(suggestSections([], 100, 30)).toEqual([]);
  });

  it('拖曳吸到最近的小節第一拍；太遠不吸', () => {
    const info = { downbeats: [0.25, 2.28, 4.31, 6.35] };
    expect(snapToDownbeat(2.1, info, 0.4)).toBe(2.28);
    expect(snapToDownbeat(3.3, info, 0.4)).toBe(3.3);
  });

  it('波形：每段取最大振幅', () => {
    expect(peaks([0, 0.5, -0.8, 0.1, 0.2, -0.3], 3)).toEqual([0.5, 0.8, 0.3]);
  });
});
