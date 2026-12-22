// 音樂剪輯：一首長的歌要用哪一段。依每小節的響度和起音密度，建議幾個起點（最熱鬧的段落、副歌進來的地方），
// 起點都落在小節第一拍。純函式，服務、編輯台、測試共用。
import type { BeatInfo } from './beats.ts';

export interface BarEnergy {
  /** 小節開始（秒） */
  t: number;
  /** 響度（dB） */
  loud: number;
  /** 起音密度（鼓點、音符多不多） */
  onset: number;
}

export interface MusicSection {
  /** 音樂內的起點（秒） */
  start: number;
  end: number;
  score: number;
  reason: string;
}

/** 0–1 正規化（取第 10、95 百分位，避免前奏的安靜和最後的空白拉大範圍） */
function normalize(values: number[]): number[] {
  const sorted = values.toSorted((a, b) => a - b);
  const q = (p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))]!;
  const lo = q(0.1);
  const hi = q(0.95);
  return values.map((v) => (hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0.5));
}

/**
 * 依要用的長度（秒）建議起點。分數＝這段的平均熱度＋開頭比前面突然變熱鬧的程度（副歌進來）。
 * 回傳最多 count 個、彼此重疊不到一半的段落，分數高的在前。
 */
export function suggestSections(bars: readonly BarEnergy[], duration: number, length: number, count = 3): MusicSection[] {
  const usable = bars.filter((b) => b.t < duration - 0.2 && b.loud > -90);
  if (!usable.length || length <= 0) return [];
  if (length >= duration - 0.5) return [{ start: 0, end: duration, score: 0, reason: '整首（比要用的長度短，會從頭放）' }];
  const loud = normalize(usable.map((b) => b.loud));
  const onset = normalize(usable.map((b) => b.onset));
  const heat = usable.map((_, i) => 0.7 * loud[i]! + 0.3 * onset[i]!);
  const cands: MusicSection[] = [];
  usable.forEach((b, i) => {
    const end = b.t + length;
    if (end > duration + 0.05) return;
    const inside = usable.map((x, j) => ({ x, j })).filter(({ x }) => x.t >= b.t && x.t < end);
    const mean = inside.reduce((s, { j }) => s + heat[j]!, 0) / inside.length;
    // 副歌進來：開頭兩小節比前面兩小節熱鬧多少
    const before = [heat[i - 1], heat[i - 2]].filter((v): v is number => v !== undefined);
    const head = (heat[i]! + (heat[i + 1] ?? heat[i]!)) / 2;
    const jump = before.length ? Math.max(0, head - before.reduce((s, v) => s + v, 0) / before.length) : 0;
    const r3 = (v: number) => Math.round(v * 1000) / 1000;
    cands.push({ start: r3(b.t), end: r3(end), score: mean + 0.6 * jump, reason: jump > 0.3 ? '副歌進來' : mean > 0.7 ? '最熱鬧的段落' : '' });
  });
  const picked: MusicSection[] = [];
  for (const c of cands.toSorted((a, b) => b.score - a.score)) {
    const overlap = (a: MusicSection) => Math.max(0, Math.min(a.end, c.end) - Math.max(a.start, c.start)) / length;
    if (picked.every((p) => overlap(p) < 0.5)) picked.push({ ...c, score: Math.round(c.score * 100) / 100, reason: c.reason || '節奏穩定的段落' });
    if (picked.length >= count) break;
  }
  return picked;
}

/** 拖曳音樂起點時吸到最近的小節第一拍（距離 max 秒內） */
export function snapToDownbeat(t: number, info: Pick<BeatInfo, 'downbeats'>, max: number): number {
  let best = t;
  let dist = max;
  for (const d of info.downbeats) {
    const x = Math.abs(d - t);
    if (x <= dist) {
      dist = x;
      best = d;
    }
  }
  return best;
}

/** 波形：把音訊樣本切成 n 段，每段取最大振幅（0–1） */
export function peaks(samples: ArrayLike<number>, n: number): number[] {
  const out: number[] = [];
  const size = samples.length / n;
  for (let i = 0; i < n; i++) {
    let m = 0;
    const end = Math.min(samples.length, Math.floor((i + 1) * size));
    for (let j = Math.floor(i * size); j < end; j++) m = Math.max(m, Math.abs(samples[j]!));
    out.push(Math.round(m * 1000) / 1000);
  }
  return out;
}
