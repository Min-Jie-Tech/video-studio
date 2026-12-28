// 自動轉直式：依追蹤資料（人臉優先、沒有就用顯著區）決定橫式素材每個時間點要裁哪一段。
// 預覽（Remotion 的 object-position）和成品（ffmpeg crop 運算式）用同一組關鍵點，畫面才會一致。純函式。

export interface TrackSample {
  /** 素材時間（秒） */
  t: number;
  /** [x, y, w, h, 信心]，0–1、左上角原點 */
  faces: number[][];
  focus: number[] | null;
}

export interface TrackData {
  rate: number;
  width: number;
  height: number;
  samples: TrackSample[];
}

/** 關鍵點：[素材時間（秒）, 關注點 X（0–1）] */
export type ReframeKeys = [number, number][];

/** 這個取樣的關注點 X：最大的人臉中心；沒有人臉用顯著區；都沒有就置中 */
export function focusX(s: TrackSample): number {
  const faces = s.faces.filter((f) => (f[4] ?? 1) >= 0.5);
  if (faces.length) {
    const biggest = faces.reduce((a, b) => (a[2]! * a[3]! >= b[2]! * b[3]! ? a : b));
    return biggest[0]! + biggest[2]! / 2;
  }
  return s.focus?.[0] ?? 0.5;
}

/**
 * 平滑成關鍵點：先做約 1 秒的移動平均（去掉抖動），再限制移動速度（每秒最多移動畫面寬的 maxSpeed），
 * 最後每 step 秒取一個點，鏡頭才不會晃。
 */
export function reframeKeys(data: TrackData, opts: { windowSec?: number; maxSpeed?: number; stepSec?: number } = {}): ReframeKeys {
  const { samples } = data;
  if (!samples.length) return [[0, 0.5]];
  const raw = samples.map(focusX);
  const half = Math.max(1, Math.round(((opts.windowSec ?? 1) * data.rate) / 2));
  const avg = raw.map((_, i) => {
    const slice = raw.slice(Math.max(0, i - half), i + half + 1);
    return slice.reduce((a, b) => a + b, 0) / slice.length;
  });
  const maxStep = (opts.maxSpeed ?? 0.25) / data.rate;
  const limited: number[] = [];
  avg.forEach((x, i) => {
    const prev = limited[i - 1];
    limited.push(prev === undefined ? x : prev + Math.max(-maxStep, Math.min(maxStep, x - prev)));
  });
  const every = Math.max(1, Math.round((opts.stepSec ?? 0.5) * data.rate));
  const keys: ReframeKeys = [];
  limited.forEach((x, i) => {
    if (i % every === 0 || i === limited.length - 1) keys.push([samples[i]!.t, Math.round(x * 1000) / 1000]);
  });
  return keys;
}

/** 某個素材時間的關注點 X（線性內插） */
export function xAt(keys: ReframeKeys, t: number): number {
  if (!keys.length) return 0.5;
  if (t <= keys[0]![0]) return keys[0]![1];
  for (let i = 1; i < keys.length; i++) {
    const [t1, x1] = keys[i]!;
    if (t <= t1) {
      const [t0, x0] = keys[i - 1]!;
      return x0 + ((x1 - x0) * (t - t0)) / (t1 - t0 || 1);
    }
  }
  return keys.at(-1)![1];
}

/** 裁切後看得到來源寬度的多少（0–1）：來源比輸出寬時才會小於 1 */
export function visibleFraction(srcW: number, srcH: number, outW: number, outH: number): number {
  return Math.min(1, outW / outH / (srcW / srcH));
}

/** 裁切左緣（0–1）：讓關注點盡量置中，但不超出畫面 */
export function cropLeft(center: number, visible: number): number {
  return Math.max(0, Math.min(1 - visible, center - visible / 2));
}

/** CSS object-position 的 X 百分比（object-fit: cover 時，0% 靠左、100% 靠右） */
export function objectPositionPct(center: number, visible: number): number {
  if (visible >= 1) return 50;
  return (cropLeft(center, visible) / (1 - visible)) * 100;
}

/**
 * ffmpeg crop 的 x 運算式（像素）。濾鏡裡的 t 是這一段的輸出時間，
 * 素材時間 = start + t × speed；先把來源縮放到 scaledW 寬，再裁出 outW。
 * 只取這一段用得到的關鍵點，避免運算式太長。
 */
export function cropXExpr(keys: ReframeKeys, opts: { start: number; duration: number; speed: number; scaledW: number; outW: number }): string {
  const { start, duration, speed, scaledW, outW } = opts;
  const end = start + duration * speed;
  const inRange = keys.filter(([t]) => t >= start - 0.5 && t <= end + 0.5);
  const pts: ReframeKeys = inRange.length ? inRange : [[start, xAt(keys, start)]];
  const T = `(${start.toFixed(3)}+t*${speed})`;
  // 由後往前組出分段線性的巢狀 if
  let expr = pts.at(-1)![1].toFixed(4);
  for (let i = pts.length - 2; i >= 0; i--) {
    const [t0, x0] = pts[i]!;
    const [t1, x1] = pts[i + 1]!;
    const seg = `${x0.toFixed(4)}+${(x1 - x0).toFixed(4)}*(${T}-${t0.toFixed(3)})/${Math.max(0.001, t1 - t0).toFixed(3)}`;
    expr = `if(lt(${T},${t1.toFixed(3)}),${seg},${expr})`;
  }
  if (pts.length > 1) expr = `if(lt(${T},${pts[0]![0].toFixed(3)}),${pts[0]![1].toFixed(4)},${expr})`;
  const maxX = Math.max(0, scaledW - outW);
  return `max(0,min(${maxX},(${expr})*${scaledW}-${outW / 2}))`;
}

/**
 * 離 want 最近、又碰不到這些範圍的高度（畫面比例；half 是自己的半高）。原本就碰不到回傳 want，全部放不下回傳 undefined。
 * worse：同樣放得下時，哪個高度比較不好（例如會蓋到臉）
 */
export function clearY(boxes: readonly (readonly number[])[], want: number, half: number, top: number, bottom: number, worse: (y: number) => number = () => 0): number | undefined {
  const GAP = 0.012;
  const hits = (y: number) => boxes.some((b) => y + half + GAP > b[1]! + 1e-6 && y - half - GAP < b[1]! + b[3]! - 1e-6);
  if (!hits(want)) return want;
  const spots = boxes.flatMap((b) => [b[1]! - half - GAP, b[1]! + b[3]! + half + GAP]).filter((y) => y - half >= top - 1e-6 && y + half <= bottom + 1e-6 && !hits(y));
  if (!spots.length) return undefined;
  const best = spots.reduce((a, b) => (worse(b) + Math.abs(b - want) < worse(a) + Math.abs(a - want) ? b : a));
  return Math.round(best * 1e4) / 1e4;
}

/**
 * 字幕避開人臉：某一頁字幕期間，若人臉（換算到輸出畫面）壓到字幕帶，就把這頁移到別的高度。
 * faceBoxes 是這頁期間出現過的人臉（輸出畫面座標 0–1）。回傳新的 y，或 undefined（不用移）。
 */
export function avoidY(faceBoxes: number[][], captionY: number, opts: { band?: number; lower?: number; upper?: number } = {}): number | undefined {
  const band = opts.band ?? 0.07;
  const hit = faceBoxes.filter((f) => f[1]! < captionY + band && f[1]! + f[3]! > captionY - band && f[0]! + f[2]! > 0.05 && f[0]! < 0.95);
  if (!hit.length) return undefined;
  const faceMid = hit.reduce((s, f) => s + f[1]! + f[3]! / 2, 0) / hit.length;
  return faceMid < captionY ? (opts.lower ?? 0.76) : (opts.upper ?? 0.45);
}
