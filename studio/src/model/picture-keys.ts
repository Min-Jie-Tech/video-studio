// 只重算有變的片段：把成片切成一段一段，每段用「會影響這一段畫面的所有東西」算一個指紋。
// 指紋沒變就沿用上次畫好的那一段，有變才重畫。純函式，不碰檔案。
//
// 原則是寧可多畫，不可少畫：
// - 認得時間範圍的東西（字幕頁、字卡、插入畫面、轉場…）只影響它出現的那幾段，前後多抓 MARGIN 格。
// - 其他欄位一律當成影響整支。以後 ShortProps 加了新欄位，沒有在這裡處理就會整支重畫，不會漏掉。
import type { ShortProps } from '../remotion/props.ts';

/** 一段幾格（30 fps 是 2 秒） */
export const PART_FRAMES = 60;
/** 每樣東西的時間範圍前後多抓幾格 */
export const MARGIN = 15;

/**
 * 主軌剪好的片段：from 是時間軸影格，data 是剪接時真正用到的設定（素材、起點、速度、調色、裁切）。
 * sound 是只影響聲音的設定（用哪個聲道），改了不用重畫畫面。
 */
export type MainClip = { from: number; frames: number; data: unknown; sound?: unknown };

type Span = { a: number; b: number; data: unknown };

const spans = <T>(kind: string, list: readonly T[] | undefined | null, range: (x: T) => readonly [number, number]): Span[] =>
  (list ?? []).map((x) => {
    const [a, b] = range(x);
    return { a, b, data: [kind, x] };
  });
const byStartEnd = (x: { start: number; end: number }) => [x.start, x.end] as const;

/** 每一段的內容（還沒雜湊）：同樣的內容畫出來一定一樣 */
export function pictureParts(props: ShortProps, main: readonly MainClip[], size = PART_FRAMES): unknown[] {
  const {
    // 聲音，不影響畫面
    audio: _audio,
    speech: _speech,
    duck: _duck,
    mainGainDb: _gain,
    // 編輯台用，合成不使用
    beats: _beats,
    layoutIssues: _issues,
    // 主軌用 main（剪接時真正的設定），這裡的網址不算
    video: _video,
    // 總長度只決定最後一段多長（下面的 to）
    durationInFrames,
    captions,
    framing,
    punches,
    pops,
    visuals,
    transitions,
    focus,
    beatHits,
    outro,
    ...whole
  } = props;
  const { pages, fx, ...captionLook } = captions ?? { pages: [], fx: undefined };
  const { pages: fxPages, chips, behind, issues: _fxIssues, ...fxLook } = fx ?? { pages: [], chips: [], behind: [], issues: [] };
  const all = [whole, captions ? captionLook : null, fx ? fxLook : null];
  const timed: Span[] = [
    ...main.map(({ sound: _sound, ...c }) => ({ a: c.from, b: c.from + c.frames, data: ['main', c] })),
    ...spans('page', pages, byStartEnd),
    ...spans('fx', fxPages, byStartEnd),
    ...spans('chip', chips, byStartEnd),
    ...spans('behind', behind, (x) => [x.token.start, x.end]),
    ...spans('framing', framing, (x) => [x.from, x.from + x.duration]),
    ...spans('punch', punches, byStartEnd),
    ...spans('pop', pops, byStartEnd),
    ...spans('visual', visuals, byStartEnd),
    ...spans('transition', transitions, (x) => [x.at - x.frames, x.at + x.frames]),
    ...spans('focus', focus, byStartEnd),
    ...spans('beat', beatHits, (x) => [x.frame, x.frame + props.fps]),
  ];
  const out: unknown[] = [];
  for (let from = 0; from < durationInFrames; from += size) {
    const to = Math.min(durationInFrames, from + size);
    const ending = outro && to + MARGIN > outro.from ? outro : null;
    // 片尾一開始，底下停在最後一格內容（Ending.tsx 的 Held），所以最後一格有什麼也要算進來
    const lo = (ending ? Math.min(from, ending.from - 1) : from) - MARGIN;
    const hi = to + MARGIN;
    out.push([from, to, all, timed.filter((s) => s.a < hi && s.b > lo).map((s) => s.data), ending]);
  }
  return out;
}

/** 會影響聲音的所有東西 */
export function soundParts(props: ShortProps, main: readonly MainClip[]): unknown {
  return [
    props.fps,
    props.durationInFrames,
    main,
    props.audio,
    props.speech,
    props.duck,
    props.mainGainDb,
    props.outro?.from ?? null,
    props.visuals.flatMap((v) => (v.kind === 'video' && v.gainDb !== undefined ? [v] : [])),
  ];
}

/**
 * 要重畫哪幾段（段的編號，含頭不含尾）。
 * 每開一次合成都有固定的準備時間，所以中間只隔一兩段的就連起來一起畫；太長的切成幾批，
 * 做到一半被取消或失敗時，畫好的那幾批還能用。
 */
export function runsToDraw(have: readonly boolean[], opts: { bridge?: number; batch?: number } = {}): [number, number][] {
  const { bridge = 1, batch = 10 } = opts;
  const joined: [number, number][] = [];
  have.forEach((ok, i) => {
    if (ok) return;
    const last = joined.at(-1);
    if (last && i - last[1] <= bridge) last[1] = i + 1;
    else joined.push([i, i + 1]);
  });
  return joined.flatMap(([a, b]) => {
    const n = Math.max(1, Math.round((b - a) / batch));
    return Array.from({ length: n }, (_, k): [number, number] => [a + Math.round((k * (b - a)) / n), a + Math.round(((k + 1) * (b - a)) / n)]);
  });
}

/**
 * 抽查哪幾格：沿用的段落裡挑幾格重畫一次來比。
 * 先挑緊鄰重畫段落的那幾格（最容易漏算影響範圍的地方），再平均分散。
 */
export function framesToCheck(reused: readonly boolean[], total: number, max = 6, size = PART_FRAMES): number[] {
  const near: number[] = [];
  const mid: number[] = [];
  reused.forEach((ok, i) => {
    if (!ok) return;
    const [a, b] = [i * size, Math.min(total, (i + 1) * size) - 1];
    if (reused[i - 1] === false) near.push(a);
    if (reused[i + 1] === false) near.push(b);
    mid.push(Math.floor((a + b) / 2));
  });
  const pick = (list: number[], n: number) => (list.length <= n ? list : Array.from({ length: n }, (_, k) => list[Math.floor(((k + 0.5) * list.length) / n)]!));
  const first = pick(near, Math.ceil(max / 2));
  return [...new Set([...first, ...pick(mid, max - first.length)])].toSorted((x, y) => x - y);
}

/**
 * 兩張同大小的灰階圖差多少：切成 8×8 的小格，回傳平均亮度差最大的那一格（0–255）。
 * 壓縮造成的雜訊在小格裡會互相抵消；少一個字、多一條線會讓某幾格差很多。
 */
export function worstBlock(a: Uint8Array, b: Uint8Array, width: number, block = 8): number {
  if (a.length !== b.length || !a.length) return Infinity;
  return blockDiffs(a, b, width, block).reduce((m, v) => Math.max(m, v), 0);
}

/** 每一小格的平均亮度差多少（由左到右、由上到下） */
function blockDiffs(a: Uint8Array, b: Uint8Array, width: number, block: number): Float64Array {
  const [cols, rows] = [Math.floor(width / block), Math.floor(a.length / width / block)];
  const out = new Float64Array(cols * rows);
  for (let y = 0; y < rows * block; y++) {
    for (let x = 0; x < cols * block; x++) out[Math.floor(y / block) * cols + Math.floor(x / block)]! += a[y * width + x]! - b[y * width + x]!;
  }
  return out.map((v) => Math.abs(v) / (block * block));
}

export interface ClipDiff {
  /** 差最多的那一小格差多少 */
  worst: number;
  /** 同一小格最長連續幾格都差超過 over */
  longest: number;
  /** 一格畫面裡最多有幾小格差超過 over */
  most: number;
}

/** 同一小格連續差這麼多格，就是畫面真的不一樣（少了字、位置跑掉） */
export const REAL_RUN = 8;
/** 一格畫面裡超過這麼多小格不一樣，就是畫面真的不一樣（拿錯格、整塊沒畫） */
export const REAL_BLOCKS = 24;

/** 兩段灰階畫面（一格接一格，每格 size 個位元組）比：差多少、是不是持續、範圍多大。格數不一樣全部是無限大 */
export function clipDiff(a: Uint8Array, b: Uint8Array, size: number, width: number, over: number, block = 8): ClipDiff {
  if (a.length !== b.length || !a.length || a.length % size) return { worst: Infinity, longest: Infinity, most: Infinity };
  const got: ClipDiff = { worst: 0, longest: 0, most: 0 };
  let runs: Uint32Array | undefined;
  for (let at = 0; at < a.length; at += size) {
    const diffs = blockDiffs(a.subarray(at, at + size), b.subarray(at, at + size), width, block);
    runs ??= new Uint32Array(diffs.length);
    let count = 0;
    for (let i = 0; i < diffs.length; i++) {
      const bad = diffs[i]! > over;
      runs[i] = bad ? runs[i]! + 1 : 0;
      if (bad) count++;
      got.worst = Math.max(got.worst, diffs[i]!);
      got.longest = Math.max(got.longest, runs[i]!);
    }
    got.most = Math.max(got.most, count);
  }
  return got;
}

/**
 * 分辨壓縮雜訊和真的畫錯。同樣的內容重新壓縮，每格分到的畫質不一樣，手在動的地方會有零星幾小格差到 20，
 * 但是閃一下就過；真的畫錯會連續好幾格、或一次一大片。
 * 2026-12-29 用真人片實測：壓得很差（crf 36）的雜訊最長連續 4 格、一格最多 5 小格；
 * 改一個字、標題移 4 像素、店名沒畫都連續 60 格，慢一格的一次 270 小格。
 */
export const looksSame = (d: ClipDiff, frames: number) => d.longest < Math.min(REAL_RUN, frames) && d.most <= REAL_BLOCKS;
