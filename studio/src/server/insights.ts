/**
 * 成效數據：讀 FB 粉專 Reels、IG Reels 每支片的觀看、前 3 秒、平均看多久、互動，存在單集的 publish/insights.json。
 * 帳號、權杖跟自動發布同一組（social.ts）；要多兩個權限，見 docs/SETUP.md 第 6.8 節。
 *
 * 規則：
 * - 只讀，不發文、不改貼文。任何輸出、錯誤訊息都不能帶權杖。
 * - 一個平台讀不到，不影響另一個。Meta 沒給的數字就空著，不當成 0（文件：沒有數據時回空的，不是 0）。
 * - 自動發布的片用記下來的貼文編號；手動發的用文案開頭對，剛好對到一篇才算。
 *
 * 數字的意思（Meta 文件，2026-12-28 查）：
 * - IG reels_skip_rate：前 3 秒滑掉的比例（0–100，估計值）。數據最多晚 48 小時。
 * - FB post_video_retention_graph：每一秒還在看的比例，最多 41 個點（只到第 40 秒）；重播算繼續看，所以會超過片長。
 *   它的母數是 Meta 挑的一部分播放，觀看少的時候很不準。
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { EPISODES_DIR, getEpisode } from './episodes.ts';
import { type Api, captionTexts, makeApi, readState } from './publish.ts';
import { readKeys } from './social.ts';
import { addStats, facebookStats, INSIGHT_PLATFORMS, type InsightPlatform, type InsightsFile, type InsightsView, instagramStats, matchPost, metricValues, type Post, type PostInsights, type PostStats } from '../model/insights.ts';

const STALE_MS = 6 * 3600_000;
const FB_METRICS = ['blue_reels_play_count', 'fb_reels_replay_count', 'post_impressions_unique', 'post_video_avg_time_watched', 'post_video_followers', 'post_video_likes_by_reaction_type', 'post_video_social_actions', 'post_video_retention_graph'];
const IG_METRICS = ['views', 'reach', 'ig_reels_avg_watch_time', 'reels_skip_rate', 'likes', 'comments', 'shares', 'saved'];

// ── 讀 Meta ────────────────────────────────────────

const graph = (k: Record<string, string>) => `https://graph.facebook.com/${k.META_GRAPH_VERSION || 'v27.0'}`;
const errorCode = (e: unknown) => Number(/（code (\d+)/.exec(e instanceof Error ? e.message : '')?.[1] ?? 0);
const NAMES: Record<InsightPlatform, string> = { facebook: 'FB', instagram: 'IG' };

function explain(p: InsightPlatform, e: unknown): string {
  const msg = e instanceof Error ? e.message : String(e), code = errorCode(e);
  if (code === 190) return `${NAMES[p]}：權杖失效了，照 docs/SETUP.md 第 6.3 節重新產生，再跑 cd studio && npm run social`;
  if (code === 10 || code === 283 || (code >= 200 && code < 300))
    return `${NAMES[p]}：權杖還沒有讀成效的權限（${p === 'facebook' ? 'read_insights' : 'instagram_manage_insights'}），照 docs/SETUP.md 第 6.8 節加。Meta 的訊息：${msg}`;
  return `${NAMES[p]} 讀不到成效：${msg}`;
}

/** 一次問全部；有哪一項 Meta 不認得（code 100，數據項目常改名）就一項一項問，其他的照樣拿得到 */
async function metrics(api: Api, url: string, names: string[], token: string): Promise<Record<string, unknown>> {
  const ask = async (metric: string) => metricValues((await api.get(url, { metric, access_token: token })).data);
  try {
    return await ask(names.join(','));
  } catch (e) {
    if (errorCode(e) !== 100) throw e;
    const each = await Promise.allSettled(names.map(ask));
    if (each.every((r) => r.status === 'rejected')) throw e;
    return Object.assign({}, ...each.map((r) => (r.status === 'fulfilled' ? r.value : {})));
  }
}

export async function readStats(api: Api, keys: Record<string, string>, p: InsightPlatform, postId: string, at: string): Promise<PostStats> {
  const token = keys.FB_PAGE_TOKEN!;
  return p === 'facebook'
    ? facebookStats(await metrics(api, `${graph(keys)}/${postId}/video_insights`, FB_METRICS, token), at)
    : instagramStats(await metrics(api, `${graph(keys)}/${postId}/insights`, IG_METRICS, token), at);
}

/** 帳號最近發的 Reels（最多 100 支），用來對手動發的貼文 */
export async function recentPosts(api: Api, keys: Record<string, string>, p: InsightPlatform): Promise<Post[]> {
  const token = keys.FB_PAGE_TOKEN!;
  if (p === 'facebook') {
    const r = await api.get(`${graph(keys)}/${keys.FB_PAGE_ID}/video_reels`, { fields: 'id,description,permalink_url', limit: '100', access_token: token });
    return (r.data ?? []).map((x: any) => ({ id: String(x.id), text: x.description ?? '', ...(x.permalink_url && { url: x.permalink_url.startsWith('http') ? x.permalink_url : `https://www.facebook.com${x.permalink_url}` }) }));
  }
  const r = await api.get(`${graph(keys)}/${keys.IG_USER_ID}/media`, { fields: 'id,caption,permalink,media_product_type', limit: '100', access_token: token });
  return (r.data ?? []).filter((x: any) => x.media_product_type === 'REELS').map((x: any) => ({ id: String(x.id), text: x.caption ?? '', ...(x.permalink && { url: x.permalink }) }));
}

// ── 每支片 ─────────────────────────────────────────

const insightsPath = (id: string) => join(EPISODES_DIR, id, 'publish', 'insights.json');
export function readInsights(id: string): InsightsFile {
  const p = insightsPath(id);
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as InsightsFile) : {};
}

function save(id: string, data: InsightsFile) {
  const p = insightsPath(id);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(`${p}.part`, JSON.stringify(data, null, 1));
  renameSync(`${p}.part`, p);
}

export function insightsView(id: string, problems: string[] = [], now = Date.now()): InsightsView {
  const ep = getEpisode(id), data = readInsights(id), state = readState(id);
  const platforms: InsightsView['platforms'] = {};
  let stale = false;
  for (const p of INSIGHT_PLATFORMS) {
    const x = data[p], latest = x?.history.at(-1), previous = x?.history.at(-2);
    const url = x?.url ?? ep.postUrls[p] ?? state[p]?.url;
    if (x || ep.published[p] || state[p]?.status === 'done') {
      platforms[p] = { ...(url && { url }), ...(latest && { latest }), ...(previous && { previous }) };
      stale ||= !latest || now - Date.parse(latest.at) > STALE_MS;
    }
  }
  return { platforms, stale, problems };
}

export interface RefreshOptions {
  api?: Api;
  keys?: Record<string, string>;
  now?: Date;
  /** 一次更新很多支時共用，貼文清單只問一次 */
  posts?: Map<InsightPlatform, Promise<Post[]>>;
}

const running = new Map<string, Promise<InsightsView>>();
/** 讀一支片現在的數據並存檔。同一支同時只跑一次（開兩個分頁不會問兩遍） */
export function refreshInsights(id: string, opts: RefreshOptions = {}): Promise<InsightsView> {
  const now = running.get(id);
  if (now) return now;
  const job = refresh(id, opts).finally(() => running.delete(id));
  running.set(id, job);
  return job;
}

async function refresh(id: string, opts: RefreshOptions): Promise<InsightsView> {
  const ep = getEpisode(id);
  let keys = opts.keys;
  if (!keys) {
    try {
      keys = readKeys();
    } catch {
      return insightsView(id, ['這台電腦還沒連結帳號：照 docs/SETUP.md 第 6 節設定，再跑 cd studio && npm run social']);
    }
  }
  if (!keys.FB_PAGE_TOKEN || !keys.FB_PAGE_ID) return insightsView(id, ['還沒連結粉專：跑 cd studio && npm run social']);
  const k = keys, api = opts.api ?? makeApi([k.META_APP_SECRET, k.META_USER_TOKEN, k.FB_PAGE_TOKEN]);
  const posts = opts.posts ?? new Map<InsightPlatform, Promise<Post[]>>();
  const at = (opts.now ?? new Date()).toISOString(), state = readState(id), old = readInsights(id), caption = captionTexts(ep.captions).reels;

  const read = async (p: InsightPlatform): Promise<{ data?: PostInsights; problem?: string }> => {
    if (p === 'instagram' && !k.IG_USER_ID) return { problem: 'IG：粉專沒有連結 IG 專業帳號' };
    try {
      const auto = state[p]?.status === 'done' ? state[p] : undefined;
      let post: Omit<PostInsights, 'history'> | undefined;
      if (auto?.postId) post = { postId: auto.postId, from: 'publish', ...(auto.url && { url: auto.url }) };
      else if (old[p]) post = { postId: old[p].postId, from: old[p].from, ...(old[p].url && { url: old[p].url }) };
      else {
        if (!posts.has(p)) posts.set(p, recentPosts(api, k, p));
        const hit = matchPost(caption, await posts.get(p)!);
        if (hit) post = { postId: hit.id, from: 'caption', ...(hit.url && { url: hit.url }) };
      }
      if (!post) return ep.published[p] ? { problem: `${NAMES[p]}：找不到對應的貼文（貼文開頭要和 caption.md 的 Reels 文案一樣，而且只有一篇）` } : {};
      const stats = await readStats(api, k, p, post.postId, at);
      if (Object.keys(stats).length === 1) return { problem: `${NAMES[p]}：Meta 還沒有這支片的數據，剛發的最多要等 48 小時` };
      return { data: { ...post, history: addStats(old[p]?.postId === post.postId ? old[p].history : [], stats) } };
    } catch (e) {
      return { problem: explain(p, e) };
    }
  };
  const got = await Promise.all(INSIGHT_PLATFORMS.map(read));
  const next: InsightsFile = { ...old };
  got.forEach((g, i) => {
    if (g.data) next[INSIGHT_PLATFORMS[i]!] = g.data;
  });
  if (got.some((g) => g.data)) save(id, next);
  return insightsView(id, got.flatMap((g) => g.problem ?? []), Date.parse(at));
}
