// 參考影片分析的計算（純函式，方便測試）：剪接節奏、聲音密度、語速、畫面文字（字幕、字卡）的位置和大小。
import type { RawTranscript } from '../model/transcript.ts';

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const median = (xs: number[]) => {
  if (!xs.length) return 0;
  const s = xs.toSorted((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

/**
 * 從每格的畫面變化分數（ffmpeg scene，0–1）找剪接點：
 * - 確定換鏡頭：分數 ≥ 0.3
 * - 疑似跳剪：同機位跳剪只有 0.05–0.2，但比前後半秒的中位數高 6 倍以上（字卡進出、特效也可能被算進來）
 * 0.4 秒內的多個候選（轉場、閃白）合併成一次，取分數最高的那格。
 */
export function detectCuts(frames: readonly { t: number; score: number }[]): { hard: number[]; soft: number[] } {
  const cands: { t: number; score: number; hard: boolean }[] = [];
  frames.forEach((f, i) => {
    const near = [...frames.slice(Math.max(0, i - 15), Math.max(0, i - 1)), ...frames.slice(i + 2, i + 16)].map((x) => x.score);
    const base = Math.max(median(near), 0.004);
    if (f.score >= 0.3) cands.push({ ...f, hard: true });
    else if (f.score >= 0.06 && f.score >= base * 6) cands.push({ ...f, hard: false });
  });
  const merged: typeof cands = [];
  for (const c of cands) {
    const last = merged.at(-1);
    if (last && c.t - last.t < 0.4) {
      if (c.score > last.score) Object.assign(last, { t: c.t, score: c.score });
      last.hard ||= c.hard;
    } else merged.push({ ...c });
  }
  return { hard: merged.filter((c) => c.hard).map((c) => c.t), soft: merged.filter((c) => !c.hard).map((c) => c.t) };
}

export interface ShotStats {
  cuts: number;
  /** 每 10 秒幾刀 */
  cutsPer10s: number;
  avgShot: number;
  medianShot: number;
  shortest: number;
  longest: number;
  /** 第一刀在幾秒（開頭節奏） */
  firstCut: number | null;
  /** 鏡頭長度分布：<1s、1–2s、2–4s、≥4s 的比例 */
  buckets: { under1: number; s1to2: number; s2to4: number; over4: number };
}

/** 剪接點（秒）→ 鏡頭長度統計。太近的切點（<0.15 秒，通常是轉場閃爍）合併 */
export function shotStats(cutTimes: readonly number[], duration: number): ShotStats {
  const cuts: number[] = [];
  for (const t of cutTimes.toSorted((a, b) => a - b)) {
    if (t <= 0.05 || t >= duration - 0.05) continue;
    if (cuts.length && t - cuts.at(-1)! < 0.15) continue;
    cuts.push(t);
  }
  const edges = [0, ...cuts, duration];
  const shots = edges.slice(1).map((e, i) => e - edges[i]!);
  const share = (f: (s: number) => boolean) => round(shots.filter(f).length / shots.length);
  return {
    cuts: cuts.length,
    cutsPer10s: round((cuts.length / duration) * 10, 1),
    avgShot: round(duration / shots.length),
    medianShot: round(median(shots)),
    shortest: round(Math.min(...shots)),
    longest: round(Math.max(...shots)),
    firstCut: cuts.length ? round(cuts[0]!) : null,
    buckets: { under1: share((s) => s < 1), s1to2: share((s) => s >= 1 && s < 2), s2to4: share((s) => s >= 2 && s < 4), over4: share((s) => s >= 4) },
  };
}

export interface AudioStats {
  /** 每秒幾個聲音起伏（說話音節、音效、節拍都算） */
  onsetsPerSec: number;
  /** 安靜（< -45 dBFS）的時間比例：越低代表剪得越緊或有背景音樂墊底 */
  silentRatio: number;
  /** 最長的安靜段（秒） */
  longestSilence: number;
}

/** 16-bit 單聲道 PCM → 聲音密度。每 20ms 一格算能量，比前 200ms 平均高 8dB 以上算一次起伏 */
export function audioStats(pcm: Int16Array, sampleRate: number): AudioStats {
  const hop = Math.round(sampleRate * 0.02);
  const db: number[] = [];
  for (let i = 0; i + hop <= pcm.length; i += hop) {
    let sum = 0;
    for (let j = i; j < i + hop; j++) sum += (pcm[j]! / 32768) ** 2;
    db.push(10 * Math.log10(sum / hop + 1e-12));
  }
  let onsets = 0;
  let last = -Infinity;
  let silent = 0;
  let run = 0;
  let longest = 0;
  db.forEach((d, i) => {
    if (d < -45) {
      silent++;
      run++;
      longest = Math.max(longest, run);
    } else run = 0;
    const prev = db.slice(Math.max(0, i - 10), i);
    if (prev.length < 3) return;
    const avg = prev.reduce((s, x) => s + x, 0) / prev.length;
    if (d > -40 && d - avg > 8 && i - last >= 6) {
      onsets++;
      last = i;
    }
  });
  const seconds = (db.length * hop) / sampleRate || 1;
  return { onsetsPerSec: round(onsets / seconds, 1), silentRatio: round(silent / (db.length || 1)), longestSilence: round(longest * 0.02, 1) };
}

export interface SpeechStats {
  /** 每秒幾個字（中文一字算一個，英文一個單字算一個） */
  charsPerSec: number;
  /** 有在說話的時間比例 */
  speechRatio: number;
  /** 開頭第一句（hook） */
  firstLine: string;
  totalChars: number;
}

const countChars = (s: string) => (s.match(/[㐀-鿿豈-﫿]/g)?.length ?? 0) + (s.match(/[A-Za-z0-9]+/g)?.length ?? 0);

export function speechStats(raw: RawTranscript, duration: number): SpeechStats {
  const segs = raw.segments.filter((s) => s.text.trim());
  const spoken = segs.reduce((s, x) => s + Math.max(0, x.end - x.start), 0);
  const totalChars = segs.reduce((s, x) => s + countChars(x.text), 0);
  return {
    charsPerSec: spoken ? round(totalChars / spoken, 1) : 0,
    speechRatio: round(Math.min(1, spoken / duration)),
    firstLine: segs[0]?.text.trim() ?? '',
    totalChars,
  };
}

export interface OcrResult {
  width: number;
  height: number;
  frames: { t: number; lines: { text: string; box: [number, number, number, number]; confidence: number }[] }[];
}

export interface TextBand {
  /** 這一帶的中心高度（0＝頂端、1＝底部） */
  y: number;
  /** 文字高度佔畫面高度的比例 */
  height: number;
  /** 換算成 1080×1920 時的字級（像素，約略值，已扣掉描邊和行距） */
  px1920: number;
  /** 一行幾個字（中位數） */
  charsPerLine: number;
  /** 有幾成的取樣畫面在這一帶有字 */
  coverage: number;
  samples: string[];
}

/** 把畫面文字依高度分帶：出現最多的通常是字幕，頂端或中上方的是字卡、標題 */
export function textBands(ocr: OcrResult, minConfidence = 0.4): TextBand[] {
  const lines = ocr.frames.flatMap((f, fi) =>
    f.lines.filter((l) => l.confidence >= minConfidence && countChars(l.text) > 0).map((l) => ({ ...l, fi, cy: l.box[1] + l.box[3] / 2 })),
  );
  const bands: (typeof lines)[] = [];
  for (const l of lines.toSorted((a, b) => a.cy - b.cy)) {
    const band = bands.find((b) => Math.abs(median(b.map((x) => x.cy)) - l.cy) < 0.05);
    if (band) band.push(l);
    else bands.push([l]);
  }
  const frames = ocr.frames.length || 1;
  return bands
    .map((b) => {
      const h = median(b.map((x) => x.box[3]));
      return {
        y: round(median(b.map((x) => x.cy))),
        height: round(h, 3),
        // Vision 的框含描邊和行距；用自己輸出的字幕校正過（76px 字、10px 描邊量到約 97px）
        px1920: Math.round(h * 1920 * 0.78),
        charsPerLine: Math.round(median(b.map((x) => countChars(x.text)))),
        coverage: round(new Set(b.map((x) => x.fi)).size / frames),
        samples: [...new Set(b.map((x) => x.text))].slice(0, 3),
      };
    })
    .filter((b) => b.coverage >= 0.1)
    .toSorted((a, b) => b.coverage - a.coverage);
}
