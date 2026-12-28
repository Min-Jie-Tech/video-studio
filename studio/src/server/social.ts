/**
 * 自動發布（FB 粉專 Reels、IG Reels、Threads）的帳號與權杖：讀寫 social/keys.env、連線檢查。
 * 規劃見 docs/PUBLISHING.md；帳號設定步驟見 docs/SETUP.md「自動發布帳號設定」。
 *
 * 規則：權杖只存在本機 social/keys.env（不進 GitHub），**任何輸出、錯誤訊息都不能帶權杖**。
 * 這一期（第一期）只讀帳號資料、不發文。
 */
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { ROOT } from './paths.ts';

export const SOCIAL_DIR = join(ROOT, 'social');
export const KEYS_PATH = join(SOCIAL_DIR, 'keys.env');
export const KEYS_EXAMPLE = join(SOCIAL_DIR, 'keys.example.env');

/** Facebook 登入要的權限：發 Reels、IG 發文、留第一則留言 */
export const FB_SCOPES = [
  'pages_show_list',
  'pages_read_engagement',
  'pages_manage_posts',
  'pages_manage_engagement',
  'instagram_basic',
  'instagram_content_publish',
  'instagram_manage_comments',
] as const;
/** 讀成效另外要的權限（insights.ts）：沒有也能發布，所以少了只提醒 */
export const INSIGHT_SCOPES = ['read_insights', 'instagram_manage_insights'] as const;
/** Threads 要的權限（用 Threads 的使用者權杖產生器時勾） */
export const THREADS_SCOPES = ['threads_basic', 'threads_content_publish', 'threads_manage_replies'] as const;

// ── keys.env（純函式，有測試）────────────────────────────

/** KEY=VALUE 一行一個；# 開頭是註解；值前後的空白和引號去掉 */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^([A-Z0-9_]+)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    out[m[1]!] = m[2]!.trim().replace(/^(['"])(.*)\1$/, '$2');
  }
  return out;
}

/** 改幾個值、保留註解和順序；檔案裡沒有的 key 加在最後 */
export function updateEnv(text: string, updates: Record<string, string>): string {
  const left = new Map(Object.entries(updates));
  const lines = text.split('\n').map((raw) => {
    const m = /^(\s*)([A-Z0-9_]+)(\s*=\s*)(.*)$/.exec(raw);
    if (!m || !left.has(m[2]!)) return raw;
    const v = left.get(m[2]!)!;
    left.delete(m[2]!);
    return `${m[1]}${m[2]}=${v}`;
  });
  if (left.size) {
    if (lines.length && lines[lines.length - 1] !== '') lines.push('');
    for (const [k, v] of left) lines.push(`${k}=${v}`);
    lines.push('');
  }
  return lines.join('\n');
}

export function missingScopes(granted: readonly string[], required: readonly string[]): string[] {
  const g = new Set(granted);
  return required.filter((s) => !g.has(s));
}

export interface PageInfo {
  id: string;
  name: string;
  access_token?: string;
  instagram_business_account?: { id: string; username?: string };
}

/** 選要發的粉專：有指定就用指定的；只有一個就用它；好幾個時，只有一個連結了 IG 就用它；不然要使用者指定 */
export function choosePage(pages: PageInfo[], wanted?: string): { page: PageInfo } | { error: string; choices: { id: string; name: string; ig?: string }[] } {
  const choices = pages.map((p) => ({ id: p.id, name: p.name, ...(p.instagram_business_account?.username && { ig: p.instagram_business_account.username }) }));
  if (wanted) {
    const p = pages.find((x) => x.id === wanted);
    return p ? { page: p } : { error: `找不到 FB_PAGE_ID=${wanted} 這個粉專（權杖看得到的粉專列在下面）`, choices };
  }
  if (pages.length === 1) return { page: pages[0]! };
  const withIg = pages.filter((p) => p.instagram_business_account);
  if (withIg.length === 1) return { page: withIg[0]! };
  if (!pages.length) return { error: '權杖看不到任何粉專：產生權杖時要勾 pages_show_list，並在授權畫面選你的粉專', choices };
  return { error: '有好幾個粉專，請在 social/keys.env 填 FB_PAGE_ID（選下面其中一個）', choices };
}

/** 可以從剪貼簿存進 keys.env 的欄位（npm run social -- --paste <欄位>） */
export const PASTE_KEYS = ['META_USER_TOKEN', 'META_APP_SECRET', 'THREADS_TOKEN', 'THREADS_APP_SECRET', 'TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET', 'YT_CLIENT_ID', 'YT_CLIENT_SECRET'] as const;

/** 檢查貼進來的值像不像那一欄（不對就回傳原因；不印出內容） */
export function validateKeyValue(key: string, value: string): string | null {
  if (!value) return '剪貼簿是空的';
  if (/\s/.test(value)) return '中間有空白或換行';
  if (/[“”‘’"'=]/.test(value)) return '帶到引號或等號，可能多複製了別的字';
  if (key === 'TIKTOK_CLIENT_KEY') return /^[A-Za-z0-9]{10,40}$/.test(value) ? null : 'TikTok Client key 應該是一串英數字';
  if (key === 'YT_CLIENT_ID') return /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(value) ? null : 'YouTube 用戶端 ID 應該長得像 123456-abc….apps.googleusercontent.com';
  if (key === 'YT_CLIENT_SECRET') return /^[A-Za-z0-9_-]{20,60}$/.test(value) ? null : 'YouTube 用戶端密鑰應該是一串英數字（通常 GOCSPX- 開頭）';
  if (key === 'TIKTOK_CLIENT_SECRET') return /^[A-Za-z0-9_-]{20,80}$/.test(value) ? null : 'TikTok Client secret 應該是一長串英數字';
  if (key.endsWith('_SECRET')) return /^[0-9a-f]{32}$/i.test(value) ? null : '應用程式密鑰應該是 32 個英數字';
  if (key === 'META_USER_TOKEN') return /^EA[A-Za-z0-9]{40,}$/.test(value) ? null : 'Facebook 權杖應該是 EA 開頭的一長串英數字';
  if (key === 'THREADS_TOKEN') return /^TH[A-Za-z0-9_-]{40,}$/.test(value) ? null : 'Threads 權杖應該是 TH 開頭的一長串英數字';
  return null;
}

/** 錯誤訊息裡不小心帶到權杖時遮掉（只留前 4 碼） */
export function redact(text: string, secrets: (string | undefined)[]): string {
  let out = text;
  for (const s of secrets) if (s && s.length >= 12) out = out.split(s).join(`${s.slice(0, 4)}…（已遮）`);
  return out;
}

// ── 讀寫檔案 ────────────────────────────────────────

export function readKeys(): Record<string, string> {
  if (!existsSync(KEYS_PATH)) throw new Error('還沒有 social/keys.env：先跑 cp social/keys.example.env social/keys.env，照 docs/SETUP.md「自動發布帳號設定」填好');
  return parseEnv(readFileSync(KEYS_PATH, 'utf8'));
}

export function saveKeys(updates: Record<string, string>) {
  writeFileSync(KEYS_PATH, updateEnv(readFileSync(KEYS_PATH, 'utf8'), updates), { mode: 0o600 });
}

// ── Graph API（Facebook、IG）與 Threads API ─────────────────

export class ApiError extends Error {}

async function getJson(url: string, secrets: (string | undefined)[]): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new ApiError(redact(`連不上 ${new URL(url).host}：${e instanceof Error ? e.message : e}`, secrets));
  }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body.error) {
    const err = body.error ?? {};
    const msg = err.error_user_msg || err.message || `HTTP ${res.status}`;
    throw new ApiError(redact(`${msg}${err.code ? `（code ${err.code}${err.error_subcode ? `/${err.error_subcode}` : ''}）` : ''}`, secrets));
  }
  return body;
}

const qs = (o: Record<string, string>) => new URLSearchParams(o).toString();

export interface FbStatus {
  ok: boolean;
  page?: { id: string; name: string };
  instagram?: { id: string; username?: string; quota?: string };
  userTokenExpires?: string; // ISO 日期；'never' 表示不會過期
  missing: string[];
  /** 少了的成效權限（不影響發布） */
  missingInsights?: string[];
  problems: string[];
  choices?: { id: string; name: string; ig?: string }[];
}

/**
 * Facebook 登入這一半：使用者權杖換成長效 → 找粉專和連結的 IG → 存粉專權杖、IG 編號。
 * 回傳的東西都可以顯示，不含權杖。
 */
export async function setupFacebook(keys: Record<string, string>, save: (u: Record<string, string>) => void): Promise<FbStatus> {
  const v = keys.META_GRAPH_VERSION || 'v27.0';
  const G = `https://graph.facebook.com/${v}`;
  const appId = keys.META_APP_ID, secret = keys.META_APP_SECRET;
  let userToken = keys.META_USER_TOKEN;
  const secrets = [secret, userToken, keys.FB_PAGE_TOKEN];
  const st: FbStatus = { ok: false, missing: [], problems: [] };
  if (!appId || !secret) st.problems.push('還沒填 META_APP_ID、META_APP_SECRET');
  if (!userToken) st.problems.push('還沒填 META_USER_TOKEN');
  if (st.problems.length) return st;

  const appToken = `${appId}|${secret}`;
  secrets.push(appToken);
  const dbg = async (t: string) => (await getJson(`${G}/debug_token?${qs({ input_token: t, access_token: appToken })}`, [...secrets, t])).data ?? {};
  let info = await dbg(userToken!);
  if (!info.is_valid) {
    st.problems.push(`META_USER_TOKEN 已經失效${info.error?.message ? `：${redact(info.error.message, secrets)}` : ''}，請重新產生`);
    return st;
  }
  // 短效（約 1–2 小時）→ 換成長效（約 60 天）
  const exp = Number(info.expires_at ?? 0);
  if (exp && exp - Date.now() / 1000 < 7 * 86400) {
    const r = await getJson(`${G}/oauth/access_token?${qs({ grant_type: 'fb_exchange_token', client_id: appId!, client_secret: secret!, fb_exchange_token: userToken! })}`, secrets);
    userToken = r.access_token as string;
    secrets.push(userToken);
    save({ META_USER_TOKEN: userToken });
    info = await dbg(userToken);
  }
  const uexp = Number(info.expires_at ?? 0);
  st.userTokenExpires = uexp ? new Date(uexp * 1000).toISOString().slice(0, 10) : 'never';
  st.missing = missingScopes(info.scopes ?? [], FB_SCOPES);
  st.missingInsights = missingScopes(info.scopes ?? [], INSIGHT_SCOPES);

  const pages: PageInfo[] = (await getJson(`${G}/me/accounts?${qs({ fields: 'id,name,access_token,instagram_business_account{id,username}', limit: '100', access_token: userToken! })}`, secrets)).data ?? [];
  for (const p of pages) if (p.access_token) secrets.push(p.access_token);
  const pick = choosePage(pages, keys.FB_PAGE_ID || undefined);
  if ('error' in pick) {
    st.problems.push(pick.error);
    st.choices = pick.choices;
    return st;
  }
  const page = pick.page;
  st.page = { id: page.id, name: page.name };
  const ig = page.instagram_business_account;
  save({ FB_PAGE_ID: page.id, FB_PAGE_TOKEN: page.access_token ?? '', IG_USER_ID: ig?.id ?? '' });
  if (!page.access_token) st.problems.push('拿不到粉專權杖：你在這個粉專要有「建立內容」的權限');
  if (!ig) {
    st.problems.push('這個粉專沒有連結 IG 商業／創作者帳號（或產生權杖時沒有勾 instagram_basic）');
  } else {
    const igInfo = await getJson(`${G}/${ig.id}?${qs({ fields: 'username', access_token: page.access_token ?? userToken! })}`, secrets);
    st.instagram = { id: ig.id, username: igInfo.username ?? ig.username };
    try {
      const lim = (await getJson(`${G}/${ig.id}/content_publishing_limit?${qs({ fields: 'quota_usage,config', access_token: page.access_token ?? userToken! })}`, secrets)).data?.[0];
      if (lim) st.instagram.quota = `${lim.quota_usage ?? 0}／${lim.config?.quota_total ?? '?'}`;
    } catch (e) {
      st.problems.push(`讀不到 IG 發文額度：${e instanceof Error ? e.message : e}（多半是少了 instagram_content_publish）`);
    }
  }
  st.ok = !st.problems.length && !st.missing.length;
  return st;
}

export interface ThreadsStatus {
  ok: boolean;
  user?: { id: string; username?: string };
  tokenExpires?: string;
  problems: string[];
  notes: string[];
}

/** Threads 這一半：讀帳號；權杖能換新就換新（長效權杖要滿 24 小時才能換），記下到期日 */
export async function setupThreads(keys: Record<string, string>, save: (u: Record<string, string>) => void): Promise<ThreadsStatus> {
  const T = 'https://graph.threads.net';
  let token = keys.THREADS_TOKEN;
  const secrets = [token, keys.THREADS_APP_SECRET];
  const st: ThreadsStatus = { ok: false, problems: [], notes: [] };
  if (!token) {
    st.problems.push('還沒填 THREADS_TOKEN');
    return st;
  }
  const me = await getJson(`${T}/v1.0/me?${qs({ fields: 'id,username', access_token: token })}`, secrets);
  st.user = { id: me.id, username: me.username };
  save({ THREADS_USER_ID: me.id });
  // 先試換新（長效權杖用）；不行再試短效換長效（要 Threads 的應用程式密鑰）
  let got: { access_token: string; expires_in?: number } | null = null;
  try {
    got = await getJson(`${T}/refresh_access_token?${qs({ grant_type: 'th_refresh_token', access_token: token })}`, secrets);
  } catch (e) {
    if (keys.THREADS_APP_SECRET) {
      try {
        got = await getJson(`${T}/access_token?${qs({ grant_type: 'th_exchange_token', client_secret: keys.THREADS_APP_SECRET, access_token: token })}`, secrets);
      } catch (e2) {
        st.notes.push(`權杖還不能換新：${e2 instanceof Error ? e2.message : e2}`);
      }
    } else {
      st.notes.push(`權杖還不能換新（新產生的長效權杖要滿 24 小時才能換）：${e instanceof Error ? e.message : e}`);
    }
  }
  if (got?.access_token) {
    token = got.access_token;
    const expires = got.expires_in ? new Date(Date.now() + got.expires_in * 1000).toISOString().slice(0, 10) : '';
    save({ THREADS_TOKEN: token, THREADS_TOKEN_EXPIRES: expires });
    st.tokenExpires = expires || undefined;
  } else if (keys.THREADS_TOKEN_EXPIRES) {
    st.tokenExpires = keys.THREADS_TOKEN_EXPIRES;
  }
  st.ok = true;
  return st;
}

// ── TikTok（送到草稿匣，docs/PUBLISHING.md 第 13 節）────────────────────
// 登入用 TikTok 的桌面版 Login Kit：轉回這台電腦 http://127.0.0.1:3455/callback/，要 PKCE。
// 使用者權杖 2 小時就過期，靠 refresh token（約 180 天）自動換新；每次換新 refresh token 也會換，要存新的。

export const TIKTOK_SCOPES = ['user.info.basic', 'video.upload'] as const;
export const TIKTOK_PORT = 3455;
export const TIKTOK_REDIRECT = `http://127.0.0.1:${TIKTOK_PORT}/callback/`;
const TT = 'https://open.tiktokapis.com';

/** PKCE：verifier 43–128 個英數字（用 base64url，安全亂數）；challenge 是 SHA-256 的十六進位（TikTok 桌面版的規定） */
export function pkcePair(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('hex') };
}

export function tiktokAuthorizeUrl(clientKey: string, state: string, challenge: string): string {
  return `https://www.tiktok.com/v2/auth/authorize/?${qs({
    client_key: clientKey,
    response_type: 'code',
    scope: TIKTOK_SCOPES.join(','),
    redirect_uri: TIKTOK_REDIRECT,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })}`;
}

interface TikTokTokens {
  access_token: string;
  expires_in: number;
  refresh_token: string;
  refresh_expires_in: number;
  open_id: string;
  scope?: string;
}

async function tiktokTokenRequest(params: Record<string, string>, secrets: (string | undefined)[]): Promise<TikTokTokens> {
  let res: Response;
  try {
    res = await fetch(`${TT}/v2/oauth/token/`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params),
      signal: AbortSignal.timeout(20000),
    });
  } catch (e) {
    throw new ApiError(redact(`連不上 TikTok：${e instanceof Error ? e.message : e}`, secrets));
  }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body.error || !body.access_token) throw new ApiError(redact(`TikTok 權杖：${body.error_description || body.error || `HTTP ${res.status}`}`, secrets));
  return body as TikTokTokens;
}

function tiktokSaveTokens(t: TikTokTokens, save: (u: Record<string, string>) => void) {
  const at = (sec: number) => new Date(Date.now() + sec * 1000).toISOString();
  save({
    TIKTOK_ACCESS_TOKEN: t.access_token,
    TIKTOK_ACCESS_EXPIRES: at(t.expires_in),
    TIKTOK_REFRESH_TOKEN: t.refresh_token,
    TIKTOK_REFRESH_EXPIRES: at(t.refresh_expires_in),
    TIKTOK_OPEN_ID: t.open_id,
  });
}

/** 拿一個還有效的 TikTok 權杖（剩不到 5 分鐘就用 refresh token 換新，並存回 keys.env） */
export async function tiktokAccessToken(keys: Record<string, string>, save: (u: Record<string, string>) => void): Promise<string> {
  const exp = Date.parse(keys.TIKTOK_ACCESS_EXPIRES || '') || 0;
  if (keys.TIKTOK_ACCESS_TOKEN && exp - Date.now() > 5 * 60000) return keys.TIKTOK_ACCESS_TOKEN;
  if (!keys.TIKTOK_REFRESH_TOKEN) throw new ApiError('還沒連結 TikTok：跑 cd studio && npm run social -- --tiktok-login');
  const t = await tiktokTokenRequest(
    { client_key: keys.TIKTOK_CLIENT_KEY ?? '', client_secret: keys.TIKTOK_CLIENT_SECRET ?? '', grant_type: 'refresh_token', refresh_token: keys.TIKTOK_REFRESH_TOKEN },
    [keys.TIKTOK_CLIENT_SECRET, keys.TIKTOK_REFRESH_TOKEN],
  );
  tiktokSaveTokens(t, save);
  keys.TIKTOK_ACCESS_TOKEN = t.access_token;
  return t.access_token;
}

/**
 * 連結 TikTok（使用者在自己的終端機跑 npm run social -- --tiktok-login）：
 * 在 127.0.0.1:3455 等 TikTok 轉回來 → 檢查 state → 用 code＋PKCE 換權杖 → 存進 keys.env。
 * openBrowser 打開授權網址（macOS 用 open）；5 分鐘沒完成就放棄。
 */
export async function tiktokLogin(keys: Record<string, string>, save: (u: Record<string, string>) => void, openBrowser: (url: string) => void): Promise<{ openId: string; scope?: string }> {
  if (!keys.TIKTOK_CLIENT_KEY || !keys.TIKTOK_CLIENT_SECRET) throw new ApiError('還沒填 TIKTOK_CLIENT_KEY、TIKTOK_CLIENT_SECRET（TikTok 開發者 App 的 Client key、Client secret）');
  const { verifier, challenge } = pkcePair();
  const state = randomBytes(16).toString('hex');
  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', TIKTOK_REDIRECT);
      if (url.pathname !== '/callback/') {
        res.writeHead(404).end();
        return;
      }
      const done = (msg: string) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<p style="font:16px sans-serif;padding:24px">${msg}</p>`);
        server.close();
      };
      if (url.searchParams.get('state') !== state) {
        done('連結失敗：回傳的 state 不對，請重新跑一次。');
        reject(new ApiError('TikTok 回傳的 state 不對（可能是舊的授權頁），請重新跑一次'));
      } else if (url.searchParams.get('error')) {
        done('連結失敗，可以關掉這頁。');
        reject(new ApiError(`TikTok 授權失敗：${url.searchParams.get('error_description') || url.searchParams.get('error')}`));
      } else {
        done('TikTok 連結好了，可以關掉這頁回到終端機。');
        resolve(url.searchParams.get('code') ?? '');
      }
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new ApiError('5 分鐘內沒有完成授權，請重新跑一次'));
    }, 5 * 60000);
    server.on('close', () => clearTimeout(timer));
    server.on('error', (e) => reject(new ApiError(`開不了 ${TIKTOK_REDIRECT}（${e.message}）：連接埠 ${TIKTOK_PORT} 被占用？`)));
    server.listen(TIKTOK_PORT, '127.0.0.1', () => openBrowser(tiktokAuthorizeUrl(keys.TIKTOK_CLIENT_KEY!, state, challenge)));
  });
  const t = await tiktokTokenRequest(
    { client_key: keys.TIKTOK_CLIENT_KEY, client_secret: keys.TIKTOK_CLIENT_SECRET, code, grant_type: 'authorization_code', redirect_uri: TIKTOK_REDIRECT, code_verifier: verifier },
    [keys.TIKTOK_CLIENT_SECRET, code],
  );
  tiktokSaveTokens(t, save);
  return { openId: t.open_id, ...(t.scope && { scope: t.scope }) };
}

export interface TikTokStatus {
  ok: boolean;
  name?: string;
  refreshExpires?: string;
  missing: string[];
  problems: string[];
}

/** 連線檢查：權杖換新、讀帳號名稱 */
export async function setupTikTok(keys: Record<string, string>, save: (u: Record<string, string>) => void): Promise<TikTokStatus> {
  const st: TikTokStatus = { ok: false, missing: [], problems: [] };
  if (!keys.TIKTOK_CLIENT_KEY || !keys.TIKTOK_CLIENT_SECRET) {
    st.problems.push('還沒填 TIKTOK_CLIENT_KEY、TIKTOK_CLIENT_SECRET');
    return st;
  }
  if (!keys.TIKTOK_REFRESH_TOKEN) {
    st.problems.push('還沒連結 TikTok：在自己的終端機跑 cd studio && npm run social -- --tiktok-login');
    return st;
  }
  const token = await tiktokAccessToken(keys, save);
  const secrets = [token, keys.TIKTOK_CLIENT_SECRET, keys.TIKTOK_REFRESH_TOKEN];
  let res: Response;
  try {
    res = await fetch(`${TT}/v2/user/info/?fields=open_id,display_name`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new ApiError(redact(`連不上 TikTok：${e instanceof Error ? e.message : e}`, secrets));
  }
  const body: any = await res.json().catch(() => ({}));
  if (body.error?.code && body.error.code !== 'ok') st.problems.push(redact(`讀不到 TikTok 帳號：${body.error.message || body.error.code}`, secrets));
  else st.name = body.data?.user?.display_name;
  const exp = Date.parse(keys.TIKTOK_REFRESH_EXPIRES || '');
  if (exp) st.refreshExpires = new Date(exp).toISOString().slice(0, 10);
  st.ok = !st.problems.length;
  return st;
}

// ── YouTube（2026-11-27）：Google OAuth（桌面應用程式、127.0.0.1 回呼、PKCE），權杖自動換新 ─────────

/** youtube.upload：上傳影片、設縮圖；youtube：讀頻道、加進播放清單 */
export const YT_SCOPES = ['https://www.googleapis.com/auth/youtube.upload', 'https://www.googleapis.com/auth/youtube'] as const;
export const YT_PORT = 3456;
export const YT_REDIRECT = `http://127.0.0.1:${YT_PORT}/callback`;
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';
const YT_API = 'https://www.googleapis.com/youtube/v3';

/** Google 的 PKCE 用 S256（base64url），和 TikTok 的 hex 不一樣 */
export function googlePkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(48).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
}

export function youtubeAuthorizeUrl(clientId: string, state: string, challenge: string): string {
  return `https://accounts.google.com/o/oauth2/v2/auth?${qs({
    client_id: clientId,
    redirect_uri: YT_REDIRECT,
    response_type: 'code',
    scope: YT_SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
  })}`;
}

interface GoogleTokens {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
}

async function googleTokenRequest(params: Record<string, string>, secrets: (string | undefined)[]): Promise<GoogleTokens> {
  let res: Response;
  try {
    res = await fetch(GOOGLE_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params), signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new ApiError(redact(`連不上 Google：${e instanceof Error ? e.message : e}`, secrets));
  }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok || body.error || !body.access_token) {
    const hint = body.error === 'invalid_grant' ? '（授權過期或被收回：重新跑 npm run social -- --youtube-login；OAuth 同意畫面還在「測試」狀態時，授權 7 天就會過期）' : '';
    throw new ApiError(redact(`YouTube 權杖：${body.error_description || body.error || `HTTP ${res.status}`}${hint}`, secrets));
  }
  return body as GoogleTokens;
}

/** 拿一個還有效的 YouTube 權杖（剩不到 5 分鐘就用 refresh token 換新，存回 keys.env） */
export async function youtubeAccessToken(keys: Record<string, string>, save: (u: Record<string, string>) => void): Promise<string> {
  const exp = Date.parse(keys.YT_ACCESS_EXPIRES || '') || 0;
  if (keys.YT_ACCESS_TOKEN && exp - Date.now() > 5 * 60000) return keys.YT_ACCESS_TOKEN;
  if (!keys.YT_REFRESH_TOKEN) throw new ApiError('還沒連結 YouTube：跑 cd studio && npm run social -- --youtube-login');
  const t = await googleTokenRequest(
    { client_id: keys.YT_CLIENT_ID ?? '', client_secret: keys.YT_CLIENT_SECRET ?? '', grant_type: 'refresh_token', refresh_token: keys.YT_REFRESH_TOKEN },
    [keys.YT_CLIENT_SECRET, keys.YT_REFRESH_TOKEN],
  );
  const updates: Record<string, string> = { YT_ACCESS_TOKEN: t.access_token, YT_ACCESS_EXPIRES: new Date(Date.now() + t.expires_in * 1000).toISOString() };
  if (t.refresh_token) updates.YT_REFRESH_TOKEN = t.refresh_token;
  save(updates);
  Object.assign(keys, updates);
  return t.access_token;
}

/** 在 127.0.0.1:port 等授權頁轉回來，檢查 state、回傳 code（5 分鐘沒完成就放棄） */
function waitForCode(port: number, path: string, label: string, authorizeUrl: (state: string) => string, openBrowser: (url: string) => void): Promise<string> {
  const state = randomBytes(16).toString('hex');
  return new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? '/', `http://127.0.0.1:${port}`);
      if (url.pathname !== path) {
        res.writeHead(404).end();
        return;
      }
      const done = (msg: string) => {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(`<p style="font:16px sans-serif;padding:24px">${msg}</p>`);
        server.close();
      };
      if (url.searchParams.get('state') !== state) {
        done('連結失敗：回傳的 state 不對，請重新跑一次。');
        reject(new ApiError(`${label} 回傳的 state 不對（可能是舊的授權頁），請重新跑一次`));
      } else if (url.searchParams.get('error')) {
        done('連結失敗，可以關掉這頁。');
        reject(new ApiError(`${label} 授權失敗：${url.searchParams.get('error_description') || url.searchParams.get('error')}`));
      } else {
        done(`${label} 連結好了，可以關掉這頁回到終端機。`);
        resolve(url.searchParams.get('code') ?? '');
      }
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new ApiError('5 分鐘內沒有完成授權，請重新跑一次'));
    }, 5 * 60000);
    server.on('close', () => clearTimeout(timer));
    server.on('error', (e) => reject(new ApiError(`開不了 http://127.0.0.1:${port}${path}（${e.message}）：連接埠 ${port} 被占用？`)));
    server.listen(port, '127.0.0.1', () => openBrowser(authorizeUrl(state)));
  });
}

/**
 * 連結 YouTube（使用者在自己的終端機跑 npm run social -- --youtube-login）：
 * 開 Google 授權頁 → 使用者用 OneClick 的 Google 帳號登入、選頻道、按允許 → 用 code＋PKCE 換權杖 → 存進 keys.env。
 */
export async function youtubeLogin(keys: Record<string, string>, save: (u: Record<string, string>) => void, openBrowser: (url: string) => void): Promise<{ scope?: string }> {
  if (!keys.YT_CLIENT_ID || !keys.YT_CLIENT_SECRET) throw new ApiError('還沒填 YT_CLIENT_ID、YT_CLIENT_SECRET（Google Cloud「OAuth 用戶端（電腦版應用程式）」的用戶端 ID、密鑰）');
  const { verifier, challenge } = googlePkce();
  const code = await waitForCode(YT_PORT, '/callback', 'YouTube', (state) => youtubeAuthorizeUrl(keys.YT_CLIENT_ID!, state, challenge), openBrowser);
  const t = await googleTokenRequest(
    { client_id: keys.YT_CLIENT_ID, client_secret: keys.YT_CLIENT_SECRET, code, grant_type: 'authorization_code', redirect_uri: YT_REDIRECT, code_verifier: verifier },
    [keys.YT_CLIENT_SECRET, code],
  );
  if (!t.refresh_token) throw new ApiError('Google 沒有給 refresh token：到 Google 帳號的「第三方存取權」移除這個 App 後重新連結一次');
  save({ YT_ACCESS_TOKEN: t.access_token, YT_ACCESS_EXPIRES: new Date(Date.now() + t.expires_in * 1000).toISOString(), YT_REFRESH_TOKEN: t.refresh_token });
  return { ...(t.scope && { scope: t.scope }) };
}

export interface YouTubeStatus {
  ok: boolean;
  channel?: string;
  channelId?: string;
  /** 頻道有沒有完成電話驗證（自訂縮圖、超過 15 分鐘的影片要驗證） */
  longUploads?: string;
  missingScopes: string[];
  problems: string[];
}

/** 連線檢查：權杖換新、讀頻道名稱（只讀，不上傳） */
export async function setupYouTube(keys: Record<string, string>, save: (u: Record<string, string>) => void): Promise<YouTubeStatus> {
  const st: YouTubeStatus = { ok: false, missingScopes: [], problems: [] };
  if (!keys.YT_CLIENT_ID || !keys.YT_CLIENT_SECRET) {
    st.problems.push('還沒填 YT_CLIENT_ID、YT_CLIENT_SECRET');
    return st;
  }
  if (!keys.YT_REFRESH_TOKEN) {
    st.problems.push('還沒連結 YouTube：在自己的終端機跑 cd studio && npm run social -- --youtube-login');
    return st;
  }
  const token = await youtubeAccessToken(keys, save);
  const secrets = [token, keys.YT_CLIENT_SECRET, keys.YT_REFRESH_TOKEN];
  let res: Response;
  try {
    res = await fetch(`${YT_API}/channels?part=snippet,status&mine=true`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20000) });
  } catch (e) {
    throw new ApiError(redact(`連不上 YouTube：${e instanceof Error ? e.message : e}`, secrets));
  }
  const body: any = await res.json().catch(() => ({}));
  if (!res.ok) st.problems.push(redact(`讀不到 YouTube 頻道：${body.error?.message || `HTTP ${res.status}`}`, secrets));
  else {
    const ch = body.items?.[0];
    if (!ch) st.problems.push('這個 Google 帳號還沒有 YouTube 頻道：先到 youtube.com 建立頻道（建議用 OneClick 的品牌帳號）');
    else {
      st.channel = ch.snippet?.title;
      st.channelId = ch.id;
      st.longUploads = ch.status?.longUploadsStatus;
      if (ch.id && ch.id !== keys.YT_CHANNEL_ID) save({ YT_CHANNEL_ID: ch.id });
    }
  }
  st.ok = !st.problems.length;
  return st;
}
