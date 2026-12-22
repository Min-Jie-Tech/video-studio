/**
 * 自動發布（第二期）：一支片發到 FB 粉專 Reels、IG Reels、Threads，留第一則留言，寫回 episode.yaml。
 * 規劃見 docs/PUBLISHING.md；帳號、權杖見 social.ts（social/keys.env）。
 *
 * 規則：
 * - 發布由使用者按（編輯台、或使用者自己跑 npm run publish-video -- … --go）。Claude 不自己發文。
 * - 文案、首圖要先在影片頁核准；已經發過的平台不再發（除非明講 again）。
 * - 進度寫在單集的 publish/publish-state.json：發到一半失敗再跑，已經發出去的不會重發，只補留言。
 * - 任何輸出、錯誤訊息都不能帶權杖。
 *
 * 各平台流程（2026-11-17 照 Meta 文件，API 版本看 keys.env 的 META_GRAPH_VERSION）：
 * - FB：POST /{page}/video_reels start → 傳到 rupload（本機檔）→（首圖當縮圖，試試看）→ finish（PUBLISHED／DRAFT）→ 等狀態 → 留言
 * - IG：POST /{ig}/media（REELS、resumable、cover_url 公開網址）→ 傳到 rupload → 等 FINISHED → media_publish → 留言
 * - Threads：POST /{tid}/threads（VIDEO、video_url 公開網址）→ 等 FINISHED → threads_publish → 回覆自己（第一則留言）
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'yaml';
import { isTutorial } from '../model/episode-stages.ts';
import { type CaptionSection, EPISODES_DIR, parseCaption, recordPublished } from './episodes.ts';
import { redact, saveKeys, tiktokAccessToken, youtubeAccessToken } from './social.ts';

/** 自動發布的平台：FB、IG、Threads 直接發；TikTok 送到草稿匣（使用者在 App 裡按發布，docs/PUBLISHING.md 第 13 節） */
export const AUTO_PLATFORMS = ['facebook', 'instagram', 'threads', 'tiktok', 'youtube'] as const;
export type AutoPlatform = (typeof AUTO_PLATFORMS)[number];
export const AUTO_NAMES: Record<AutoPlatform, string> = { facebook: 'FB', instagram: 'IG', threads: 'Threads', tiktok: 'TikTok', youtube: 'YouTube' };

// ── 文案（純函式）───────────────────────────────────────

export interface PublishTexts {
  /** Reels（IG、FB 共用） */
  reels: string;
  threads: string;
  /** Threads 的主題標籤（caption.md 的「主題：」那行） */
  topic?: string;
  /** 第一則留言（caption.md 的「置頂留言」） */
  comment?: string;
  /** YouTube：caption.md 的「YouTube 標題」「YouTube 說明」「YouTube 標籤」（標籤用逗號分開） */
  youtube?: { title: string; description: string; tags: string[] };
}

const NOTE = /^主題：\s*(.*)$/;

export function captionTexts(sections: CaptionSection[]): PublishTexts {
  const find = (re: RegExp) => sections.find((s) => re.test(s.name))?.text ?? '';
  const th = find(/^Threads/);
  const lines = th.split('\n');
  const topic = lines.map((l) => NOTE.exec(l.trim())?.[1]?.trim()).find(Boolean);
  const threads = lines.filter((l) => !NOTE.test(l.trim())).join('\n').trim();
  const comment = find(/^置頂留言/).trim();
  const ytTitle = find(/^YouTube 標題/).trim().split('\n')[0]?.trim() ?? '';
  const youtube = ytTitle
    ? { title: ytTitle, description: find(/^YouTube 說明/).trim(), tags: find(/^YouTube 標籤/).split(/[,，、\n]/).map((x) => x.trim().replace(/^#/, '')).filter(Boolean) }
    : undefined;
  return { reels: find(/^Reels/).trim(), threads, ...(topic && { topic }), ...(comment && { comment }), ...(youtube && { youtube }) };
}

/** Threads 的 500 字：emoji 這類多位元組的字會算比較多，保守一點用 UTF-8 位元組超過 3 的字算 2 */
export function threadsLength(text: string): number {
  return [...text].reduce((n, ch) => n + (Buffer.byteLength(ch) > 3 ? 2 : 1), 0);
}

export function checkTexts(t: PublishTexts, platforms: readonly AutoPlatform[]): string[] {
  const out: string[] = [];
  if (platforms.some((p) => p === 'facebook' || p === 'instagram')) {
    if (!t.reels) out.push('caption.md 沒有「Reels」那段');
    if ([...t.reels].length > 2200) out.push(`Reels 文案 ${[...t.reels].length} 字，IG 上限 2,200`);
    const tags = t.reels.match(/#[^\s#]+/g) ?? [];
    if (tags.length > 30) out.push(`Reels 有 ${tags.length} 個 hashtag，IG 上限 30`);
  }
  if (platforms.includes('threads')) {
    if (!t.threads) out.push('caption.md 沒有「Threads」那段');
    if (threadsLength(t.threads) > 500) out.push(`Threads 文案約 ${threadsLength(t.threads)} 字，上限 500`);
    if (t.topic && (t.topic.length > 50 || /[.&]/.test(t.topic))) out.push(`Threads 主題「${t.topic}」要 1–50 字、不能有 . 和 &`);
  }
  if (platforms.includes('youtube')) {
    const y = t.youtube;
    if (!y) out.push('caption.md 沒有「YouTube 標題」那段');
    else {
      if ([...y.title].length > 100) out.push(`YouTube 標題 ${[...y.title].length} 字，上限 100`);
      if (/[<>]/.test(y.title + y.description)) out.push('YouTube 標題、說明不能有 < 或 >');
      if (Buffer.byteLength(y.description) > 5000) out.push(`YouTube 說明 ${Buffer.byteLength(y.description)} 位元組，上限 5,000`);
      // 標籤總長 500 字元（有空白的標籤會被加上引號，多算 2）
      const tagLen = y.tags.reduce((n, x) => n + [...x].length + (/\s/.test(x) ? 2 : 0), 0) + Math.max(0, y.tags.length - 1);
      if (tagLen > 500) out.push(`YouTube 標籤總長約 ${tagLen} 字元，上限 500`);
    }
  }
  return out;
}

// ── 影片規格（純函式）─────────────────────────────────────

export interface VideoInfo {
  width: number;
  height: number;
  fps: number;
  vcodec: string;
  acodec?: string;
  sampleRate?: number;
  duration: number;
  size: number;
}

export function parseProbe(json: any): VideoInfo {
  const v = (json.streams ?? []).find((s: any) => s.codec_type === 'video') ?? {};
  const a = (json.streams ?? []).find((s: any) => s.codec_type === 'audio');
  const [n, d] = String(v.r_frame_rate ?? '0/1').split('/').map(Number);
  return {
    width: Number(v.width ?? 0),
    height: Number(v.height ?? 0),
    fps: d ? n! / d : 0,
    vcodec: String(v.codec_name ?? ''),
    ...(a && { acodec: String(a.codec_name), sampleRate: Number(a.sample_rate) }),
    duration: Number(json.format?.duration ?? 0),
    size: Number(json.format?.size ?? 0),
  };
}

export function checkVideo(v: VideoInfo, p: AutoPlatform): string[] {
  const out: string[] = [];
  if (!['h264', 'hevc'].includes(v.vcodec)) out.push(`影片編碼是 ${v.vcodec}，要 H.264 或 HEVC`);
  if (v.width > 1920 && p !== 'youtube') out.push(`寬 ${v.width}，上限 1920`);
  if (v.fps < 23 || v.fps > 60) out.push(`每秒 ${v.fps.toFixed(1)} 格，要 23–60`);
  if (v.acodec && v.acodec !== 'aac') out.push(`聲音編碼是 ${v.acodec}，要 AAC`);
  if (v.sampleRate && v.sampleRate > 48000) out.push(`聲音取樣率 ${v.sampleRate}，上限 48 kHz`);
  if (p === 'facebook' && (v.duration < 3 || v.duration > 90)) out.push(`FB Reels 要 3–90 秒（現在 ${v.duration.toFixed(1)} 秒）`);
  if (p === 'instagram' && (v.duration < 3 || v.duration > 900)) out.push(`IG Reels 要 3 秒–15 分鐘（現在 ${v.duration.toFixed(1)} 秒）`);
  if (p === 'instagram' && v.size > 300e6) out.push('IG 影片上限 300 MB');
  if (p === 'threads' && v.duration > 300) out.push('Threads 影片上限 5 分鐘');
  if (p === 'threads' && v.size > 1e9) out.push('Threads 影片上限 1 GB');
  if (p === 'tiktok' && v.duration > 600) out.push('TikTok 用 API 上傳上限 10 分鐘');
  if (p === 'tiktok' && v.size > 4e9) out.push('TikTok 影片上限 4 GB');
  if (p === 'youtube' && v.size > 256e9) out.push('YouTube 影片上限 256 GB');
  return out;
}

// ── API（真的打 Meta；測試換成假的）───────────────────────────

export interface Api {
  get(url: string, params: Record<string, string>): Promise<any>;
  post(url: string, params: Record<string, string>): Promise<any>;
  /** 把本機檔案整個傳上去（rupload） */
  upload(url: string, token: string, file: string): Promise<any>;
  /** multipart：file 放在 field */
  postFile(url: string, params: Record<string, string>, field: string, file: string, type: string): Promise<any>;
  /** TikTok：JSON body、Bearer 權杖 */
  json(url: string, body: unknown, token: string): Promise<any>;
  /** TikTok：PUT 檔案的一段（start–end，含頭含尾） */
  put(url: string, headers: Record<string, string>, file: string, start: number, end: number): Promise<any>;
  /** YouTube：續傳上傳（先送影片資料拿上傳網址，再整個檔案 PUT 上去），回傳影片資源 */
  resumable(url: string, meta: unknown, token: string, file: string, type: string): Promise<any>;
  /** YouTube：把一個檔案當 body 送出（縮圖） */
  media(url: string, token: string, file: string, type: string): Promise<any>;
}

export class PublishError extends Error {}

export function makeApi(secrets: (string | undefined)[]): Api {
  const clean = (s: string) => redact(s, secrets);
  const handle = async (res: Response) => {
    const body: any = await res.json().catch(() => ({}));
    // TikTok 的成功也會帶 error（code: ok）
    if (!res.ok || (body.error && body.error.code !== 'ok')) {
      const e = body.error ?? {};
      const msg = e.error_user_msg || e.message || body.debug_info?.message || `HTTP ${res.status}`;
      throw new PublishError(clean(`${msg}${e.code ? `（code ${e.code}${e.error_subcode ? `/${e.error_subcode}` : ''}）` : ''}`));
    }
    return body;
  };
  const wrap = async (url: string, init: RequestInit, timeout = 60000) => {
    try {
      return await handle(await fetch(url, { ...init, signal: AbortSignal.timeout(timeout) }));
    } catch (e) {
      if (e instanceof PublishError) throw e;
      throw new PublishError(clean(`連不上 ${new URL(url).host}：${e instanceof Error ? e.message : e}`));
    }
  };
  return {
    get: (url, params) => wrap(`${url}?${new URLSearchParams(params)}`, { method: 'GET' }),
    post: (url, params) => wrap(url, { method: 'POST', body: new URLSearchParams(params) }),
    upload: (url, token, file) =>
      wrap(url, { method: 'POST', headers: { Authorization: `OAuth ${token}`, offset: '0', file_size: String(statSync(file).size) }, body: readFileSync(file) }, 600000),
    postFile: (url, params, field, file, type) => {
      const form = new FormData();
      for (const [k, v] of Object.entries(params)) form.append(k, v);
      form.append(field, new Blob([readFileSync(file)], { type }), file.split('/').pop());
      return wrap(url, { method: 'POST', body: form }, 120000);
    },
    json: (url, body, token) =>
      wrap(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(body) }),
    resumable: async (url, meta, token, file, type) => {
      const size = statSync(file).size;
      let loc: string | null = null;
      try {
        const init = await fetch(url, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': type },
          body: JSON.stringify(meta),
          signal: AbortSignal.timeout(60000),
        });
        if (!init.ok) await handle(init);
        loc = init.headers.get('location');
      } catch (e) {
        if (e instanceof PublishError) throw e;
        throw new PublishError(clean(`連不上 ${new URL(url).host}：${e instanceof Error ? e.message : e}`));
      }
      if (!loc) throw new PublishError('YouTube 沒有給上傳網址');
      return wrap(loc, { method: 'PUT', headers: { 'Content-Type': type, 'Content-Length': String(size) }, body: readFileSync(file) }, 30 * 60000);
    },
    media: (url, token, file, type) => wrap(url, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body: readFileSync(file) }, 120000),
    put: async (url, headers, file, start, end) => {
      const chunk = readFileSync(file).subarray(start, end + 1);
      try {
        const res = await fetch(url, { method: 'PUT', headers: { ...headers, 'Content-Length': String(chunk.length) }, body: chunk, signal: AbortSignal.timeout(600000) });
        if (!res.ok && res.status !== 206) throw new PublishError(clean(`上傳失敗：HTTP ${res.status} ${(await res.text().catch(() => '')).slice(0, 200)}`));
        return {};
      } catch (e) {
        if (e instanceof PublishError) throw e;
        throw new PublishError(clean(`上傳失敗：${e instanceof Error ? e.message : e}`));
      }
    },
  };
}

// ── 進度（publish/publish-state.json）────────────────────────

export interface PlatformState {
  /** inbox：TikTok 已送到收件匣（使用者在 App 裡完成發布）；private：YouTube 已上傳成私人影片（使用者在 YouTube 工作室改公開） */
  status: 'running' | 'done' | 'draft' | 'inbox' | 'private' | 'error';
  step?: string;
  /** FB 的 video id、IG／Threads 的容器 id */
  containerId?: string;
  postId?: string;
  url?: string;
  /** 第一則留言：done，或失敗原因 */
  comment?: string;
  /** YouTube：已加進播放清單（中途失敗重跑時不重複加） */
  playlist?: string;
  warnings?: string[];
  error?: string;
  updated: string;
}
export type PublishState = Partial<Record<AutoPlatform, PlatformState>>;

export const statePath = (id: string) => join(EPISODES_DIR, id, 'publish', 'publish-state.json');
export function readState(id: string): PublishState {
  const p = statePath(id);
  return existsSync(p) ? (JSON.parse(readFileSync(p, 'utf8')) as PublishState) : {};
}

// ── 各平台流程 ────────────────────────────────────────

export interface Ctx {
  api: Api;
  keys: Record<string, string>;
  texts: PublishTexts;
  video: string;
  cover?: string;
  /** 公開網址（臨時通道），IG 首圖、Threads 影片要用 */
  publicUrl?: (name: 'video.mp4' | 'cover.jpg') => string;
  draft?: boolean;
  /** TikTok：拿一個有效的權杖（過期會自動換新） */
  tiktokToken?: () => Promise<string>;
  /** YouTube：拿一個有效的權杖（過期會自動換新） */
  youtubeToken?: () => Promise<string>;
  /** YouTube：縮圖（橫式教學片用 publish/thumbnail.jpg）、播放清單、分類 */
  youtube?: { thumbnail?: string; playlist?: string; category?: string };
  /** 之前做到哪（有 postId 就不重發） */
  prev?: PlatformState;
  sleep: (ms: number) => Promise<void>;
  /** 每一步呼叫一次：存進度、印出來 */
  step: (patch: Partial<PlatformState>) => void;
  pollMs?: number;
  timeoutMs?: number;
}

const graph = (k: Record<string, string>) => `https://graph.facebook.com/${k.META_GRAPH_VERSION || 'v27.0'}`;
const THREADS = 'https://graph.threads.net/v1.0';

async function poll<T>(ctx: Ctx, what: string, check: () => Promise<{ done: boolean; value?: T; fail?: string }>, firstWaitMs = 0): Promise<T | undefined> {
  const every = ctx.pollMs ?? 10000;
  const deadline = Date.now() + (ctx.timeoutMs ?? 10 * 60000);
  if (firstWaitMs) await ctx.sleep(firstWaitMs);
  for (let i = 0; ; i++) {
    const r = await check();
    if (r.fail) throw new PublishError(`${what}失敗：${r.fail}`);
    if (r.done) return r.value;
    if (Date.now() > deadline) throw new PublishError(`${what}等太久（平台還在處理，稍後可以再跑一次接著做）`);
    await ctx.sleep(every);
  }
}

export async function publishFacebook(ctx: Ctx): Promise<void> {
  const { api, keys, texts } = ctx;
  const G = graph(keys);
  const page = keys.FB_PAGE_ID!, token = keys.FB_PAGE_TOKEN!;
  let videoId = ctx.prev?.postId;
  if (!videoId) {
    ctx.step({ step: '開始上傳' });
    const start = await api.post(`${G}/${page}/video_reels`, { upload_phase: 'start', access_token: token });
    videoId = String(start.video_id);
    ctx.step({ step: '上傳影片', containerId: videoId });
    await api.upload(start.upload_url ?? `https://rupload.facebook.com/video-upload/${keys.META_GRAPH_VERSION || 'v27.0'}/${videoId}`, token, ctx.video);
    const warnings: string[] = [];
    if (ctx.cover) {
      try {
        await api.postFile(`${G}/${videoId}/thumbnails`, { is_preferred: 'true', access_token: token }, 'source', ctx.cover, 'image/jpeg');
      } catch (e) {
        warnings.push(`首圖沒有設成縮圖（${e instanceof Error ? e.message : e}），到 FB 手動換`);
      }
    }
    ctx.step({ step: ctx.draft ? '存成草稿' : '發布', ...(warnings.length && { warnings }) });
    await api.post(`${G}/${page}/video_reels`, {
      upload_phase: 'finish',
      video_id: videoId,
      video_state: ctx.draft ? 'DRAFT' : 'PUBLISHED',
      description: texts.reels,
      access_token: token,
    });
    ctx.step({ step: 'FB 處理中' });
    await poll(ctx, 'FB 處理影片', async () => {
      const s = (await api.get(`${G}/${videoId}`, { fields: 'status', access_token: token })).status ?? {};
      const err = s.uploading_phase?.error?.message || s.processing_phase?.error?.message || s.publishing_phase?.error?.message;
      if (err || s.video_status === 'error' || s.video_status === 'upload_failed') return { done: false, fail: err || s.video_status };
      const ok = ctx.draft ? s.processing_phase?.status === 'complete' : s.publishing_phase?.status === 'complete' || s.publishing_phase?.publish_status === 'published';
      return { done: !!ok };
    });
    let url: string | undefined;
    try {
      const p = (await api.get(`${G}/${videoId}`, { fields: 'permalink_url', access_token: token })).permalink_url as string | undefined;
      url = p ? (p.startsWith('http') ? p : `https://www.facebook.com${p}`) : undefined;
    } catch {
      // 拿不到網址不算失敗
    }
    ctx.step({ status: ctx.draft ? 'draft' : 'done', step: ctx.draft ? '草稿存好了' : '已發布', postId: videoId, ...(url && { url }) });
  }
  if (!ctx.draft && texts.comment && ctx.prev?.comment !== 'done') {
    try {
      await api.post(`${G}/${videoId}/comments`, { message: texts.comment, access_token: token });
      ctx.step({ comment: 'done' });
    } catch (e) {
      ctx.step({ comment: `留言失敗：${e instanceof Error ? e.message : e}` });
    }
  }
}

export async function publishInstagram(ctx: Ctx): Promise<void> {
  const { api, keys, texts } = ctx;
  const G = graph(keys);
  const ig = keys.IG_USER_ID!, token = keys.FB_PAGE_TOKEN!;
  let mediaId = ctx.prev?.postId;
  if (!mediaId) {
    ctx.step({ step: '建立 Reels' });
    const params: Record<string, string> = { media_type: 'REELS', upload_type: 'resumable', caption: texts.reels, share_to_feed: 'true', access_token: token };
    if (ctx.cover && ctx.publicUrl) params.cover_url = ctx.publicUrl('cover.jpg');
    const c = await api.post(`${G}/${ig}/media`, params);
    const container = String(c.id);
    ctx.step({ step: '上傳影片', containerId: container });
    await api.upload(c.uri ?? `https://rupload.facebook.com/ig-api-upload/${keys.META_GRAPH_VERSION || 'v27.0'}/${container}`, token, ctx.video);
    ctx.step({ step: 'IG 處理中' });
    await poll(ctx, 'IG 處理影片', async () => {
      const s = await api.get(`${G}/${container}`, { fields: 'status_code,status', access_token: token });
      if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') return { done: false, fail: `${s.status_code} ${s.status ?? ''}`.trim() };
      return { done: s.status_code === 'FINISHED' };
    });
    ctx.step({ step: '發布' });
    mediaId = String((await api.post(`${G}/${ig}/media_publish`, { creation_id: container, access_token: token })).id);
    let url: string | undefined;
    try {
      url = (await api.get(`${G}/${mediaId}`, { fields: 'permalink', access_token: token })).permalink;
    } catch {
      // 拿不到網址不算失敗
    }
    ctx.step({ status: 'done', step: '已發布', postId: mediaId, ...(url && { url }) });
  }
  if (texts.comment && ctx.prev?.comment !== 'done') {
    try {
      await api.post(`${G}/${mediaId}/comments`, { message: texts.comment, access_token: token });
      ctx.step({ comment: 'done' });
    } catch (e) {
      ctx.step({ comment: `留言失敗：${e instanceof Error ? e.message : e}` });
    }
  }
}

export async function publishThreads(ctx: Ctx): Promise<void> {
  const { api, keys, texts } = ctx;
  const tid = keys.THREADS_USER_ID!, token = keys.THREADS_TOKEN!;
  if (!ctx.publicUrl) throw new PublishError('Threads 要公開網址（臨時通道沒開）');
  let mediaId = ctx.prev?.postId;
  if (!mediaId) {
    ctx.step({ step: '建立串文（Threads 從網址抓影片）' });
    const params: Record<string, string> = { media_type: 'VIDEO', video_url: ctx.publicUrl('video.mp4'), text: texts.threads, access_token: token };
    if (texts.topic) params.topic_tag = texts.topic;
    const container = String((await api.post(`${THREADS}/${tid}/threads`, params)).id);
    ctx.step({ step: 'Threads 處理中', containerId: container });
    await poll(
      ctx,
      'Threads 處理影片',
      async () => {
        const s = await api.get(`${THREADS}/${container}`, { fields: 'status,error_message', access_token: token });
        if (s.status === 'ERROR' || s.status === 'EXPIRED') return { done: false, fail: `${s.status} ${s.error_message ?? ''}`.trim() };
        return { done: s.status === 'FINISHED' };
      },
      30000, // 官方建議至少等 30 秒
    );
    ctx.step({ step: '發布' });
    mediaId = String((await api.post(`${THREADS}/${tid}/threads_publish`, { creation_id: container, access_token: token })).id);
    let url: string | undefined;
    try {
      url = (await api.get(`${THREADS}/${mediaId}`, { fields: 'permalink', access_token: token })).permalink;
    } catch {
      // 拿不到網址不算失敗
    }
    ctx.step({ status: 'done', step: '已發布', postId: mediaId, ...(url && { url }) });
  }
  if (texts.comment && ctx.prev?.comment !== 'done') {
    try {
      const reply = String((await api.post(`${THREADS}/${tid}/threads`, { media_type: 'TEXT', text: texts.comment, reply_to_id: mediaId, access_token: token })).id);
      await ctx.sleep(ctx.pollMs ?? 5000);
      await api.post(`${THREADS}/${tid}/threads_publish`, { creation_id: reply, access_token: token });
      ctx.step({ comment: 'done' });
    } catch (e) {
      ctx.step({ comment: `回覆失敗：${e instanceof Error ? e.message : e}` });
    }
  }
}

const TIKTOK = 'https://open.tiktokapis.com';
const MB = 1024 * 1024;

/** TikTok 上傳分段：64 MB 以內一次傳完；更大就切 10 MB 一段，最後一段把尾巴吃掉（TikTok 的規定） */
export function tiktokChunks(size: number): { chunkSize: number; count: number; ranges: [number, number][] } {
  if (size <= 64 * MB) return { chunkSize: size, count: 1, ranges: [[0, size - 1]] };
  const chunkSize = 10 * MB;
  const count = Math.floor(size / chunkSize);
  const ranges: [number, number][] = [];
  for (let i = 0; i < count; i++) ranges.push([i * chunkSize, i === count - 1 ? size - 1 : (i + 1) * chunkSize - 1]);
  return { chunkSize, count, ranges };
}

/** TikTok：送到使用者的草稿匣（收件匣通知），使用者在 App 裡貼文案、按發布。文案沒辦法用 API 帶過去 */
export async function publishTikTok(ctx: Ctx): Promise<void> {
  if (ctx.prev?.status === 'inbox' && ctx.prev.postId) return;
  const { api } = ctx;
  const token = ctx.tiktokToken ? await ctx.tiktokToken() : ctx.keys.TIKTOK_ACCESS_TOKEN!;
  const size = statSync(ctx.video).size;
  const { chunkSize, count, ranges } = tiktokChunks(size);
  ctx.step({ step: '開始上傳' });
  const init = await api.json(`${TIKTOK}/v2/post/publish/inbox/video/init/`, { source_info: { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: count } }, token);
  const publishId = String(init.data?.publish_id ?? '');
  const uploadUrl = String(init.data?.upload_url ?? '');
  if (!publishId || !uploadUrl) throw new PublishError('TikTok 沒有給上傳網址');
  ctx.step({ step: '上傳影片', containerId: publishId });
  for (const [start, end] of ranges) await api.put(uploadUrl, { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${start}-${end}/${size}` }, ctx.video, start, end);
  ctx.step({ step: 'TikTok 處理中' });
  await poll(ctx, 'TikTok 處理影片', async () => {
    const d = (await api.json(`${TIKTOK}/v2/post/publish/status/fetch/`, { publish_id: publishId }, token)).data ?? {};
    if (d.status === 'FAILED') return { done: false, fail: d.fail_reason || 'FAILED' };
    return { done: d.status === 'SEND_TO_USER_INBOX' || d.status === 'PUBLISH_COMPLETE' };
  });
  ctx.step({ status: 'inbox', step: '已送到 TikTok 收件匣：打開 TikTok App 的通知，貼文案、選封面、按發布', postId: publishId });
}

const YT_UPLOAD = 'https://www.googleapis.com/upload/youtube/v3';
const YT = 'https://www.googleapis.com/youtube/v3';

/**
 * YouTube：上傳影片（續傳）→ 縮圖 → 加進播放清單 → 第一則留言。
 * 隱私預設 private：API 專案還沒通過 YouTube 審核前，用 API 上傳的影片一律會被鎖成私人；
 * 使用者到 YouTube 工作室改成公開。審核通過後 keys.env 設 YT_PRIVACY=public 就會直接公開。
 */
export async function publishYouTube(ctx: Ctx): Promise<void> {
  const { api } = ctx;
  const y = ctx.texts.youtube;
  if (!y) throw new PublishError('caption.md 沒有「YouTube 標題」那段');
  const token = ctx.youtubeToken ? await ctx.youtubeToken() : ctx.keys.YT_ACCESS_TOKEN!;
  const privacy = ['public', 'unlisted', 'private'].includes(ctx.keys.YT_PRIVACY ?? '') ? ctx.keys.YT_PRIVACY! : 'private';
  let videoId = ctx.prev?.postId;
  let locked = false;
  // 這次跑出來的注意事項；最後整個蓋掉上次的（重跑補好縮圖時，舊的「縮圖沒設成功」要消失）
  const warnings: string[] = [];
  if (!videoId) {
    ctx.step({ step: '上傳影片到 YouTube' });
    const meta = {
      snippet: { title: y.title, description: y.description, tags: y.tags, categoryId: ctx.youtube?.category ?? '28', defaultLanguage: 'zh-Hant', defaultAudioLanguage: 'zh-Hant' },
      status: { privacyStatus: privacy, selfDeclaredMadeForKids: false, embeddable: true },
    };
    const v = await api.resumable(`${YT_UPLOAD}/videos?uploadType=resumable&part=snippet,status`, meta, token, ctx.video, 'video/mp4');
    videoId = String(v.id ?? '');
    if (!videoId) throw new PublishError('YouTube 沒有回傳影片 id');
    locked = !!v.status?.privacyStatus && v.status.privacyStatus !== privacy;
    ctx.step({
      postId: videoId,
      url: `https://youtu.be/${videoId}`,
    });
    if (locked) warnings.push(`YouTube 把影片設成「${v.status.privacyStatus}」（API 專案還沒通過審核時會這樣），要到 YouTube 工作室改`);
  }
  if (ctx.youtube?.thumbnail && !ctx.prev?.containerId) {
    ctx.step({ step: '設縮圖' });
    try {
      await api.media(`${YT_UPLOAD}/thumbnails/set?videoId=${videoId}&uploadType=media`, token, ctx.youtube.thumbnail, 'image/jpeg');
      ctx.step({ containerId: 'thumbnail' });
    } catch (e) {
      warnings.push(`縮圖沒設成功（頻道要先完成電話驗證才能用自訂縮圖）：${e instanceof Error ? e.message : e}`);
    }
  }
  if (ctx.youtube?.playlist && ctx.prev?.playlist !== ctx.youtube.playlist) {
    ctx.step({ step: '加進播放清單' });
    try {
      await api.json(`${YT}/playlistItems?part=snippet`, { snippet: { playlistId: ctx.youtube.playlist, resourceId: { kind: 'youtube#video', videoId } } }, token);
      ctx.step({ playlist: ctx.youtube.playlist });
    } catch (e) {
      warnings.push(`沒加進播放清單：${e instanceof Error ? e.message : e}`);
    }
  }
  // 私人、不公開的影片不能用 API 留言（審核通過前一定是私人），直接提醒手動貼；
  // 公開時要 youtube.force-ssl 權限（docs/PUBLISHING.md 第 14 節），沒有的話會失敗並記原因
  if (ctx.texts.comment && ctx.prev?.comment !== 'done' && (privacy !== 'public' || locked)) {
    ctx.step({ comment: '私人影片不能留言：改公開後到 YouTube 工作室貼上 caption.md 的「置頂留言」並置頂' });
  } else if (ctx.texts.comment && ctx.prev?.comment !== 'done') {
    try {
      await api.json(`${YT}/commentThreads?part=snippet`, { snippet: { videoId, topLevelComment: { snippet: { textOriginal: ctx.texts.comment } } } }, token);
      ctx.step({ comment: 'done' });
    } catch (e) {
      // 私人影片不能留言：使用者改公開時在 YouTube 工作室貼上、置頂（API 本來就不能置頂）
      ctx.step({ comment: `第一則留言沒留成（私人影片不能留言）：改公開後到 YouTube 工作室貼上 caption.md 的「置頂留言」並置頂。${e instanceof Error ? e.message : e}` });
    }
  }
  ctx.step({
    warnings: warnings.length ? warnings : undefined,
    ...(privacy !== 'public' && { status: 'private', step: privacy === 'unlisted' ? '已上傳成「不公開」：到 YouTube 工作室改成公開' : '已上傳成私人影片：到 YouTube 工作室改成公開，再到影片頁勾 YouTube' }),
  });
}

export const FLOWS: Record<AutoPlatform, (ctx: Ctx) => Promise<void>> = { facebook: publishFacebook, instagram: publishInstagram, threads: publishThreads, tiktok: publishTikTok, youtube: publishYouTube };

// ── 準備：檢查能不能發（不打任何會寫入的 API）─────────────────────

export interface Plan {
  id: string;
  title: string;
  platforms: AutoPlatform[];
  /** 已經發過、這次跳過的 */
  skipped: { platform: AutoPlatform; why: string }[];
  texts: PublishTexts;
  video: string;
  cover?: string;
  /** YouTube 的縮圖（橫式教學片的 publish/thumbnail.jpg） */
  thumbnail?: string;
  /** episode.yaml 的 youtube：{ playlist, category } */
  youtube?: { playlist?: string; category?: string };
  info?: VideoInfo;
  problems: string[];
  warnings: string[];
}

const NEED_KEYS: Record<AutoPlatform, string[]> = {
  facebook: ['FB_PAGE_ID', 'FB_PAGE_TOKEN'],
  instagram: ['IG_USER_ID', 'FB_PAGE_TOKEN'],
  threads: ['THREADS_USER_ID', 'THREADS_TOKEN'],
  tiktok: ['TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET', 'TIKTOK_REFRESH_TOKEN'],
  youtube: ['YT_CLIENT_ID', 'YT_CLIENT_SECRET', 'YT_REFRESH_TOKEN'],
};

export function planPublish(
  id: string,
  keys: Record<string, string>,
  opts: { platforms?: AutoPlatform[]; draft?: boolean; again?: boolean; probe?: (file: string) => VideoInfo } = {},
): Plan {
  const dir = join(EPISODES_DIR, id);
  if (!existsSync(join(dir, 'episode.yaml'))) throw new PublishError(`找不到影片 ${id}`);
  const ep = (parse(readFileSync(join(dir, 'episode.yaml'), 'utf8')) ?? {}) as Record<string, any>;
  const stages = (ep.stages ?? {}) as Record<string, string>;
  const published = (ep.published ?? {}) as Record<string, string>;
  const state = readState(id);
  const problems: string[] = [];
  const warnings: string[] = [];
  const skipped: Plan['skipped'] = [];
  const brief = existsSync(join(dir, 'brief.yaml')) ? ((parse(readFileSync(join(dir, 'brief.yaml'), 'utf8')) ?? {}) as Record<string, any>) : {};
  const tutorial = isTutorial(brief.format);
  const captionRaw = existsSync(join(dir, 'caption.md')) ? readFileSync(join(dir, 'caption.md'), 'utf8') : '';
  // 沒指定平台：橫式教學片只發 YouTube；直式短片發 FB、IG、Threads，再加上已經連結的 TikTok、YouTube（caption.md 有 YouTube 段落才發）
  const defaults: AutoPlatform[] = tutorial
    ? ['youtube']
    : AUTO_PLATFORMS.filter((p) => (p === 'tiktok' ? keys.TIKTOK_REFRESH_TOKEN : p === 'youtube' ? keys.YT_REFRESH_TOKEN && /^## YouTube 標題/m.test(captionRaw) : true));
  let platforms = [...(opts.platforms ?? defaults)];
  if (opts.draft) {
    if (platforms.some((p) => p !== 'facebook')) problems.push('草稿只有 FB 能用（IG、Threads 沒有草稿），請只選 FB');
    platforms = platforms.filter((p) => p === 'facebook');
  }
  if (!opts.again) {
    platforms = platforms.filter((p) => {
      const why = published[p]
        ? `episode.yaml 記著 ${published[p]} 發過`
        : state[p]?.status === 'done'
          ? '這台電腦已經發過'
          : state[p]?.status === 'inbox'
            ? '已經送到 TikTok 收件匣（到 App 完成發布）'
            : state[p]?.status === 'private'
              ? '已經上傳成 YouTube 私人影片（到 YouTube 工作室改公開，再到影片頁勾 YouTube）'
              : null;
      if (why && !opts.draft) skipped.push({ platform: p, why });
      return !why || opts.draft;
    });
  }
  const video = join(dir, typeof ep.final === 'string' ? ep.final : 'publish/final.mp4');
  const coverPng = join(dir, 'publish', 'cover.png');
  if (!existsSync(video)) problems.push(`沒有成片（${typeof ep.final === 'string' ? ep.final : 'publish/final.mp4'}）`);
  const thumbJpg = join(dir, 'publish', 'thumbnail.jpg');
  if (!existsSync(coverPng) && platforms.includes('instagram')) warnings.push('沒有首圖（publish/cover.png）：IG 會用影片第一格當封面');
  if (platforms.includes('youtube') && tutorial && !existsSync(thumbJpg)) warnings.push('沒有 YouTube 縮圖（publish/thumbnail.jpg）：YouTube 會自動挑一格');
  if (stages.caption !== 'done') problems.push('文案還沒核准：到編輯台的影片頁按「核准」');
  if (stages.cover !== 'done' && existsSync(coverPng)) problems.push('首圖還沒核准：到編輯台的影片頁按「核准」');
  for (const p of platforms) {
    const missing = NEED_KEYS[p].filter((k) => !keys[k]);
    if (missing.length) problems.push(`${AUTO_NAMES[p]} 少了 ${missing.join('、')}：先跑 npm run social`);
  }
  const captionPath = join(dir, 'caption.md');
  const texts = existsSync(captionPath) ? captionTexts(parseCaption(readFileSync(captionPath, 'utf8'))) : { reels: '', threads: '' };
  if (!existsSync(captionPath)) problems.push('沒有 caption.md');
  else problems.push(...checkTexts(texts, platforms));
  if (!texts.comment && platforms.some((p) => p !== 'tiktok')) warnings.push('caption.md 沒有「置頂留言」：不會留第一則留言');
  let info: VideoInfo | undefined;
  if (existsSync(video)) {
    info = (opts.probe ?? probeVideo)(video);
    for (const p of platforms) for (const msg of checkVideo(info, p)) problems.push(`${AUTO_NAMES[p]}：${msg}`);
    if (platforms.includes('youtube') && info.duration > 15 * 60) warnings.push('影片超過 15 分鐘：YouTube 頻道要先完成電話驗證才能上傳');
    if (platforms.some((p) => p !== 'youtube') && (info.width / info.height > 0.6 || info.width / info.height < 0.5)) warnings.push(`影片比例 ${info.width}×${info.height}，Reels 建議 9:16`);
  }
  if (!platforms.length && !problems.length) problems.push('沒有要發的平台（都發過了；真的要再發一次請加 --again）');
  const yt = (ep.youtube ?? {}) as Record<string, unknown>;
  const youtube = { ...(typeof yt.playlist === 'string' && { playlist: yt.playlist }), ...(yt.category !== undefined && { category: String(yt.category) }), ...(tutorial && yt.category === undefined && { category: '27' }) };
  // 縮圖：橫式片用 thumbnail.jpg；直式短片（Shorts）用 API 設不了自訂縮圖，不設
  const landscape = info ? info.width > info.height : tutorial;
  const thumbnail = landscape ? (existsSync(thumbJpg) ? thumbJpg : existsSync(coverPng) ? coverPng : undefined) : undefined;
  return {
    id, title: String(ep.title ?? id), platforms, skipped, texts, video,
    ...(existsSync(coverPng) && { cover: coverPng }),
    ...(thumbnail && platforms.includes('youtube') && { thumbnail }),
    ...(Object.keys(youtube).length && { youtube }),
    ...(info && { info }), problems, warnings,
  };
}

export function probeVideo(file: string): VideoInfo {
  const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate', '-show_entries', 'format=duration,size', '-of', 'json', file], { encoding: 'utf8' });
  return parseProbe(JSON.parse(out));
}

/** 發布用的檔案：影片轉成 moov 在前面（faststart，IG、Threads 要求）、首圖轉 JPEG（IG 要 JPEG） */
export function prepareFiles(plan: Plan): { dir: string; video: string; cover?: string; thumbnail?: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'oneclick-publish-'));
  const video = join(dir, 'video.mp4');
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', plan.video, '-c', 'copy', '-movflags', '+faststart', video]);
  let cover: string | undefined;
  if (plan.cover) {
    cover = join(dir, 'cover.jpg');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', plan.cover, '-q:v', '2', '-pix_fmt', 'yuvj420p', cover]);
    if (statSync(cover).size > 8e6) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', plan.cover, '-q:v', '6', '-pix_fmt', 'yuvj420p', cover]);
  }
  // YouTube 縮圖：JPEG、2 MB 以內、寬不超過 1280
  let thumbnail: string | undefined;
  if (plan.thumbnail) {
    thumbnail = join(dir, 'thumbnail.jpg');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', plan.thumbnail, '-vf', "scale='min(1280,iw)':-2", '-q:v', '3', '-pix_fmt', 'yuvj420p', thumbnail]);
    if (statSync(thumbnail).size > 2e6) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', plan.thumbnail, '-vf', "scale='min(1280,iw)':-2", '-q:v', '8', '-pix_fmt', 'yuvj420p', thumbnail]);
  }
  return { dir, video, ...(cover && { cover }), ...(thumbnail && { thumbnail }), cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

// ── 執行 ─────────────────────────────────────────────

export interface RunOptions {
  api?: Api;
  draft?: boolean;
  /** 開臨時通道，回傳每個檔案的公開網址和關閉函式（測試換成假的） */
  openTunnel?: (files: Record<string, string>) => Promise<{ url: (name: string) => string; close: () => Promise<void> }>;
  sleep?: (ms: number) => Promise<void>;
  pollMs?: number;
  timeoutMs?: number;
  onLog?: (platform: AutoPlatform | null, msg: string) => void;
  /** 寫回 episode.yaml（測試換掉） */
  record?: (id: string, p: AutoPlatform, url?: string) => void;
  /** TikTok 權杖（測試換掉；平常用 keys.env 的 refresh token 自動換新） */
  tiktokToken?: () => Promise<string>;
  /** YouTube 權杖（測試換掉） */
  youtubeToken?: () => Promise<string>;
}

export async function runPublish(plan: Plan, keys: Record<string, string>, opts: RunOptions = {}): Promise<PublishState> {
  if (plan.problems.length) throw new PublishError(`還不能發：${plan.problems.join('；')}`);
  const log = opts.onLog ?? (() => {});
  const api = opts.api ?? makeApi([keys.META_APP_SECRET, keys.META_USER_TOKEN, keys.FB_PAGE_TOKEN, keys.THREADS_TOKEN, keys.THREADS_APP_SECRET, keys.TIKTOK_CLIENT_SECRET, keys.TIKTOK_REFRESH_TOKEN, keys.YT_CLIENT_SECRET, keys.YT_REFRESH_TOKEN, keys.YT_ACCESS_TOKEN]);
  const sleep = opts.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  const record = opts.record ?? ((id, p, url) => recordPublished(id, p, url));
  const state = readState(plan.id);
  const save = () => writeFileSync(statePath(plan.id), JSON.stringify(state, null, 1));
  const files = prepareFiles(plan);
  let tunnel: Awaited<ReturnType<NonNullable<RunOptions['openTunnel']>>> | undefined;
  try {
    // IG 的首圖、Threads 的影片要公開網址：要用到才開
    const needTunnel = plan.platforms.some((p) => (p === 'threads' && !state.threads?.postId) || (p === 'instagram' && !state.instagram?.postId && files.cover));
    if (needTunnel) {
      if (!opts.openTunnel) throw new PublishError('要開臨時通道，但沒有 openTunnel');
      log(null, '開臨時通道（只放這一支的影片和首圖）');
      tunnel = await opts.openTunnel({ 'video.mp4': files.video, ...(files.cover && { 'cover.jpg': files.cover }) });
    }
    for (const p of plan.platforms) {
      // 之前發到一半：有 postId（已經發出去）才接著做（只補留言）；之前是草稿、這次要正式發，就重新上傳
      const old = state[p];
      const prev = old?.postId && !(old.status === 'draft' && !opts.draft) ? old : undefined;
      state[p] = { ...(prev ?? {}), status: 'running', updated: new Date().toISOString() } as PlatformState;
      delete state[p]!.error;
      save();
      const ctx: Ctx = {
        api,
        keys,
        texts: plan.texts,
        video: files.video,
        ...(files.cover && { cover: files.cover }),
        ...(tunnel && { publicUrl: (name: string) => tunnel!.url(name) }),
        ...(opts.draft && { draft: true }),
        ...(p === 'tiktok' && { tiktokToken: opts.tiktokToken ?? (() => tiktokAccessToken(keys, saveKeys)) }),
        ...(p === 'youtube' && {
          youtubeToken: opts.youtubeToken ?? (() => youtubeAccessToken(keys, saveKeys)),
          youtube: { ...(files.thumbnail && { thumbnail: files.thumbnail }), ...plan.youtube },
        }),
        ...(prev && { prev }),
        sleep,
        ...(opts.pollMs !== undefined && { pollMs: opts.pollMs }),
        ...(opts.timeoutMs !== undefined && { timeoutMs: opts.timeoutMs }),
        step: (patch) => {
          state[p] = { ...state[p]!, ...patch, updated: new Date().toISOString() };
          save();
          if (patch.step) log(p, patch.step);
          if (patch.comment) log(p, patch.comment === 'done' ? '第一則留言好了' : patch.comment);
          for (const w of patch.warnings ?? []) log(p, `注意：${w}`);
        },
      };
      try {
        await FLOWS[p](ctx);
        if (state[p]!.status === 'running') state[p]!.status = 'done';
        save();
        if (state[p]!.status === 'done') record(plan.id, p, state[p]!.url);
      } catch (e) {
        state[p] = { ...state[p]!, status: 'error', error: e instanceof Error ? e.message : String(e), updated: new Date().toISOString() };
        save();
        log(p, `失敗：${state[p]!.error}`);
      }
    }
  } finally {
    if (tunnel) {
      await tunnel.close().catch(() => {});
      log(null, '臨時通道關了');
    }
    files.cleanup();
  }
  return state;
}
