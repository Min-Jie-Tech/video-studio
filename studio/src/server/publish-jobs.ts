/**
 * 編輯台的「自動發布」（第三期）：預覽、開始發布、進度。實際的發布流程在 publish.ts。
 * 一支片同時只能有一個發布在跑；進度留在記憶體（log），各平台結果在單集的 publish/publish-state.json。
 * 發布只能由使用者在編輯台按（POST 要 x-studio 標頭、只收 localhost 來源，見 http.ts）；不做成 MCP 工具，Claude 不自己發文。
 */
import { OpError } from '../model/ops.ts';
import { type AutoPlatform, AUTO_PLATFORMS, type Plan, planPublish, type PublishState, readState, runPublish, threadsLength } from './publish.ts';
import { readKeys } from './social.ts';
import { openPublicFiles } from './tunnel.ts';

export interface PublishLogLine {
  at: string;
  platform: AutoPlatform | null;
  msg: string;
}

export interface PublishJobView {
  status: 'running' | 'done';
  platforms: AutoPlatform[];
  draft: boolean;
  started: string;
  ended?: string;
  log: PublishLogLine[];
  error?: string;
}

export interface PublishPreview {
  /** 這次可以發的平台（還沒發過的） */
  platforms: AutoPlatform[];
  skipped: { platform: AutoPlatform; why: string }[];
  problems: string[];
  warnings: string[];
  texts?: { reelsChars: number; threadsChars: number; topic?: string; comment?: string; youtubeTitle?: string };
  video?: { width: number; height: number; duration: number; mb: number };
  state: PublishState;
  job?: PublishJobView;
  /** TikTok 連結了沒（keys.env 有 refresh token） */
  tiktokConnected: boolean;
  youtubeConnected: boolean;
}

const jobs = new Map<string, PublishJobView>();

function preview(id: string, plan: Plan | null, problems: string[] = [], keys: Record<string, string> = {}): PublishPreview {
  return {
    tiktokConnected: !!keys.TIKTOK_REFRESH_TOKEN,
    youtubeConnected: !!keys.YT_REFRESH_TOKEN,
    platforms: plan?.platforms ?? [],
    skipped: plan?.skipped ?? [],
    problems: [...problems, ...(plan?.problems ?? [])],
    warnings: plan?.warnings ?? [],
    ...(plan && {
      texts: {
        reelsChars: [...plan.texts.reels].length,
        threadsChars: threadsLength(plan.texts.threads),
        ...(plan.texts.topic && { topic: plan.texts.topic }),
        ...(plan.texts.comment && { comment: plan.texts.comment }),
        ...(plan.texts.youtube && { youtubeTitle: plan.texts.youtube.title }),
      },
    }),
    ...(plan?.info && { video: { width: plan.info.width, height: plan.info.height, duration: Math.round(plan.info.duration * 10) / 10, mb: Math.round(plan.info.size / 1e5) / 10 } }),
    state: readState(id),
    ...(jobs.has(id) && { job: jobs.get(id)! }),
  };
}

function keysOrProblem(): { keys: Record<string, string> } | { problem: string } {
  try {
    return { keys: readKeys() };
  } catch {
    return { problem: '這台電腦還沒設定自動發布帳號：照 docs/SETUP.md 第 6 節設定，再跑 cd studio && npm run social' };
  }
}

export function publishPreview(id: string): PublishPreview {
  const k = keysOrProblem();
  if ('problem' in k) return preview(id, null, [k.problem]);
  return preview(id, planPublish(id, k.keys), [], k.keys);
}

/** 開始發布（背景執行）；回傳最新的預覽（含 job） */
export function startPublish(id: string, body: { platforms?: unknown; draft?: unknown }): PublishPreview {
  if (jobs.get(id)?.status === 'running') throw new OpError('這支片正在發布，等它跑完');
  const k = keysOrProblem();
  if ('problem' in k) throw new OpError(k.problem);
  const want = Array.isArray(body.platforms) ? body.platforms.map(String) : [];
  const platforms = AUTO_PLATFORMS.filter((p) => want.includes(p));
  if (!platforms.length) throw new OpError('沒有選平台');
  const draft = body.draft === true;
  const plan = planPublish(id, k.keys, { platforms, draft });
  if (plan.problems.length) throw new OpError(`還不能發：${plan.problems.join('；')}`);
  if (!plan.platforms.length) throw new OpError('選的平台都已經發過了');
  const job: PublishJobView = { status: 'running', platforms: plan.platforms, draft, started: new Date().toISOString(), log: [] };
  jobs.set(id, job);
  const log = (platform: AutoPlatform | null, msg: string) => job.log.push({ at: new Date().toISOString(), platform, msg });
  void runPublish(plan, k.keys, { draft, openTunnel: openPublicFiles, onLog: log })
    .catch((e) => {
      job.error = e instanceof Error ? e.message : String(e);
      log(null, `發布中斷：${job.error}`);
    })
    .finally(() => {
      job.status = 'done';
      job.ended = new Date().toISOString();
    });
  return preview(id, plan, [], k.keys);
}
