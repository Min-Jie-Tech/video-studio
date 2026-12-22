import { describe, expect, it } from 'vitest';
import { audioStats, detectCuts, shotStats, speechStats, textBands } from '../src/media/analyze.ts';

describe('參考影片分析', () => {
  it('剪接節奏：鏡頭長度、每 10 秒幾刀，太近的切點合併', () => {
    const s = shotStats([0, 1.5, 1.6, 3, 7.5, 7.55, 10], 10);
    // 有效切點 1.5、3、7.5（1.6、7.55 太近被合併，0 和結尾不算）
    expect(s.cuts).toBe(3);
    expect(s.cutsPer10s).toBe(3);
    expect(s.firstCut).toBe(1.5);
    expect(s.avgShot).toBe(2.5);
    expect(s.shortest).toBe(1.5);
    expect(s.longest).toBe(4.5);
    expect(s.buckets).toEqual({ under1: 0, s1to2: 0.5, s2to4: 0.25, over4: 0.25 });
  });

  it('剪接點：明顯換鏡頭、比前後高很多的跳剪；轉場附近的多個候選合併', () => {
    // 30fps、6 秒，背景分數 0.002
    const frames = Array.from({ length: 180 }, (_, i) => ({ t: i / 30, score: 0.002 }));
    const at = (t: number, score: number) => (frames[Math.round(t * 30)]!.score = score);
    at(2, 0.6); // 換鏡頭
    at(2.1, 0.15); // 同一個轉場的餘波
    at(4, 0.1); // 跳剪
    at(5, 0.03); // 太小，不算
    expect(detectCuts(frames)).toEqual({ hard: [2], soft: [4] });
  });

  it('聲音密度：安靜中的短促聲音算起伏，安靜比例和最長安靜', () => {
    const rate = 16000;
    const pcm = new Int16Array(rate * 4);
    // 每 0.5 秒一個 60ms 的聲音，共 4 個（0.5、1.0、1.5、2.0 秒），後面 2 秒安靜
    for (const t of [0.5, 1.0, 1.5, 2.0]) {
      for (let i = 0; i < rate * 0.06; i++) pcm[Math.round(t * rate) + i] = Math.round(Math.sin(i / 3) * 12000);
    }
    const a = audioStats(pcm, rate);
    expect(a.onsetsPerSec).toBe(1);
    expect(a.silentRatio).toBeGreaterThan(0.85);
    expect(a.longestSilence).toBeCloseTo(1.94, 1);
  });

  it('語速：中文一字一個、英文一個單字一個，只算說話的時間', () => {
    const s = speechStats(
      {
        model: 't',
        language: 'zh',
        segments: [
          { start: 0, end: 2, text: '今天教你用 Claude Code', words: [] },
          { start: 3, end: 4, text: '超簡單！', words: [] },
        ],
      },
      10,
    );
    expect(s.totalChars).toBe(10);
    expect(s.charsPerSec).toBe(3.3);
    expect(s.speechRatio).toBe(0.3);
    expect(s.firstLine).toBe('今天教你用 Claude Code');
  });

  it('畫面文字分帶：出現最多的一帶排第一，算出字高和每行字數', () => {
    const line = (text: string, y: number, h = 0.04) => ({ text, box: [0.2, y, 0.6, h] as [number, number, number, number], confidence: 0.9 });
    const bands = textBands({
      width: 1080,
      height: 1920,
      frames: [
        { t: 0, lines: [line('三個步驟', 0.2, 0.06), line('今天教你', 0.68)] },
        { t: 1, lines: [line('超簡單的', 0.69)] },
        { t: 2, lines: [line('剪輯方法', 0.68)] },
        { t: 3, lines: [line('x', 0.4)] },
      ],
    });
    // 字高扣掉描邊和行距（×0.78）
    expect(bands[0]).toMatchObject({ y: 0.7, px1920: 60, charsPerLine: 4, coverage: 0.75 });
    expect(bands[1]).toMatchObject({ y: 0.23, px1920: 90, coverage: 0.25 });
  });
});
