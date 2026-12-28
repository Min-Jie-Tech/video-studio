/**
 * 成效數據的整理和判讀（純函式）：Meta 的回應 → 我們的欄位、前 3 秒、最多人離開的那一秒、用文案對貼文。
 * 讀 Meta、存檔在 src/server/insights.ts；影片頁也用這裡的判讀。
 */
export const INSIGHT_PLATFORMS = ['facebook', 'instagram'] as const;
export type InsightPlatform = (typeof INSIGHT_PLATFORMS)[number];

export interface PostStats {
  /** 什麼時候讀的 */
  at: string;
  views?: number;
  /** 看到的人數 */
  reach?: number;
  replays?: number;
  /** 平均看幾秒 */
  avgWatch?: number;
  /** 前 3 秒滑掉的比例，0–100（只有 IG） */
  skip3?: number;
  /** [秒, 還在看的比例 0–1]（只有 FB） */
  curve?: [number, number][];
  likes?: number;
  comments?: number;
  shares?: number;
  saved?: number;
  /** 這支片帶來的追蹤（只有 FB） */
  follows?: number;
}

export interface PostInsights {
  postId: string;
  url?: string;
  /** publish：自動發布時記的；caption：用文案對到的 */
  from: 'publish' | 'caption';
  /** 一天留一筆，舊到新；觀看曲線只留最新的 */
  history: PostStats[];
}
export type InsightsFile = Partial<Record<InsightPlatform, PostInsights>>;

export interface InsightsView {
  platforms: Partial<Record<InsightPlatform, { url?: string; latest?: PostStats; previous?: PostStats }>>;
  /** 有發過、但數據還沒讀過或超過 6 小時：打開影片頁時自動更新 */
  stale: boolean;
  problems: string[];
}

export interface Post {
  id: string;
  text: string;
  url?: string;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const sum = (v: unknown) => (v && typeof v === 'object' ? Object.values(v).reduce((n: number, x) => n + (num(x) ?? 0), 0) : num(v));
/** Meta 有時給大寫、有時給小寫的名稱（COMMENT、comment） */
const pick = (v: unknown, name: RegExp) => (v && typeof v === 'object' ? num(Object.entries(v).find(([k]) => name.test(k))?.[1]) : undefined);
const seconds = (ms: number | undefined) => (ms === undefined ? undefined : Math.round(ms / 100) / 10);
const known = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/** 回應的 data[] → { 名稱: 值 } */
export function metricValues(data: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const x of Array.isArray(data) ? data : []) out[x.name] = x.values?.[0]?.value ?? x.total_value?.value;
  return out;
}

export function parseCurve(v: unknown): [number, number][] | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const points = Object.entries(v)
    .map(([k, y]): [number, number] => [Number(k), Number(y)])
    .filter(([x, y]) => Number.isFinite(x) && Number.isFinite(y))
    .sort((a, b) => a[0] - b[0]);
  if (points.length < 2) return undefined;
  const scale = Math.max(...points.map((p) => p[1])) > 2 ? 100 : 1;
  return points.map(([x, y]) => [x, Math.round((y / scale) * 1000) / 1000]);
}

export function facebookStats(m: Record<string, unknown>, at: string): PostStats {
  return known({
    at,
    views: num(m.blue_reels_play_count),
    reach: num(m.post_impressions_unique),
    replays: num(m.fb_reels_replay_count),
    avgWatch: seconds(num(m.post_video_avg_time_watched)),
    curve: parseCurve(m.post_video_retention_graph),
    likes: sum(m.post_video_likes_by_reaction_type),
    comments: pick(m.post_video_social_actions, /comment/i),
    shares: pick(m.post_video_social_actions, /share/i),
    follows: num(m.post_video_followers),
  });
}

export function instagramStats(m: Record<string, unknown>, at: string): PostStats {
  return known({
    at,
    views: num(m.views),
    reach: num(m.reach),
    avgWatch: seconds(num(m.ig_reels_avg_watch_time)),
    skip3: num(m.reels_skip_rate),
    likes: num(m.likes),
    comments: num(m.comments),
    shares: num(m.shares),
    saved: num(m.saved),
  });
}

/** 前 3 秒離開的比例 0–100：IG 直接給；FB 從曲線算 */
export function left3(s: PostStats): number | undefined {
  if (s.skip3 !== undefined) return s.skip3;
  const at3 = s.curve?.find(([x]) => x === 3)?.[1];
  return at3 === undefined ? undefined : Math.max(0, Math.round((1 - at3) * 1000) / 10);
}

/** 最多人離開的那一秒（FB 才有曲線） */
export function biggestDrop(curve: [number, number][] | undefined): { from: number; to: number; lost: number } | undefined {
  let best: { from: number; to: number; lost: number } | undefined;
  for (let i = 1; i < (curve?.length ?? 0); i++) {
    const [from, a] = curve![i - 1]!, [to, b] = curve![i]!;
    const lost = Math.round((a - b) * 1000) / 10;
    if (lost > 0 && (!best || lost > best.lost)) best = { from, to, lost };
  }
  return best;
}

/** 比文案用：只留字和數字，標點、空白、表情符號、# 都不算 */
const plain = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** 手動發的貼文：文案開頭 30 個字一樣，而且只有一篇這樣，才算是這支片 */
export function matchPost(caption: string, posts: Post[]): Post | undefined {
  const head = plain(caption).slice(0, 30);
  if (head.length < 10) return undefined;
  const same = posts.filter((p) => plain(p.text).startsWith(head));
  return same.length === 1 ? same[0] : undefined;
}

const day = (iso: string) => new Date(iso).toLocaleDateString('sv');
/** 一天留一筆；曲線只留最新的，檔案才不會越來越大 */
export function addStats(history: PostStats[], s: PostStats): PostStats[] {
  const older = history.filter((h) => day(h.at) !== day(s.at)).map(({ curve: _, ...h }) => h);
  return [...older, s];
}
