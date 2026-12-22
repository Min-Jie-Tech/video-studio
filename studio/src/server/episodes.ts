/**
 * 影片管理：讀 episodes/ 底下每支片（/oneclick-video 的單集資料夾）的成片、首圖、文案、進度，給編輯台的「影片」頁用。
 * 資料都在單集資料夾裡（episode.yaml、brief.yaml、caption.md、qa/review.md、publish/），這裡只讀，
 * 只有「核准文案／首圖」「已發布到哪些平台」會寫回 episode.yaml（published: { instagram: 日期, ... }）。
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse, stringify } from 'yaml';
import { PLATFORMS, type Platform, requiredPlatforms, STAGES } from '../model/episode-stages.ts';
import { ROOT } from './paths.ts';

export { PLATFORMS, type Platform, STAGES };

export const EPISODES_DIR = join(ROOT, 'episodes');

export interface CaptionSection {
  name: string;
  text: string;
}

/** caption.md → 段落（「## 標題」切段；# 大標題和 > 說明行略過） */
export function parseCaption(md: string): CaptionSection[] {
  const out: CaptionSection[] = [];
  let cur: CaptionSection | null = null;
  for (const line of md.split('\n')) {
    const h = /^##\s+(.+?)\s*$/.exec(line);
    if (h) {
      cur = { name: h[1]!, text: '' };
      out.push(cur);
    } else if (cur) cur.text += `${line}\n`;
  }
  return out.map((s) => ({ name: s.name, text: s.text.trim() }));
}

/** qa/review.md → 判定、平均分、「給使用者審片時的提醒」 */
export function parseReview(md: string): { verdict?: string; average?: string; reminders: string[] } {
  const verdict = /^判定：(.+)$/m.exec(md)?.[1]?.trim();
  const average = /^平均：(.+)$/m.exec(md)?.[1]?.trim();
  const at = md.search(/^## 給使用者審片時的提醒/m);
  const rest = at < 0 ? '' : md.slice(at).split('\n').slice(1).join('\n');
  const sec = rest.split(/\n## /)[0]!;
  const reminders = sec
    .split('\n')
    .filter((l) => /^\s*- /.test(l))
    .map((l) => l.replace(/^(\s*)- /, (_, sp: string) => (sp.length ? '　' : '')).trimEnd());
  return { ...(verdict && { verdict }), ...(average && { average }), reminders };
}

export type EpisodeStatus = 'published' | 'ready' | 'making';

/** 狀態：全部平台都發了（或 publish=done）＝已發布；審片過了、還沒發＝待發布；其他＝製作中。next：第一個還沒完成的階段 */
export function episodeStatus(stages: Record<string, string>, published: Record<string, string>, format?: string): { status: EpisodeStatus; next?: string } {
  const done = (s: string) => /^(done|skip)/.test(stages[s] ?? '');
  const next = STAGES.find((s) => !done(s));
  if (done('publish') || requiredPlatforms(format).every((p) => published[p])) return { status: 'published' };
  return { status: done('review') ? 'ready' : 'making', ...(next && { next }) };
}

export interface EpisodeFile {
  url: string;
  bytes: number;
  mtime: string;
}

export interface EpisodeSummary {
  id: string;
  title: string;
  date: string;
  project?: string;
  stages: Record<string, string>;
  status: EpisodeStatus;
  next?: string;
  /** 片型（brief.yaml 的 format：tutorial 橫式教學片、talking 真人出鏡；沒有＝示範片） */
  format?: string;
  keyword?: string;
  mainKeyword?: string;
  final?: EpisodeFile;
  clean?: EpisodeFile;
  cover?: EpisodeFile;
  review?: { verdict?: string; average?: string };
  published: Partial<Record<Platform, string>>;
  /** 自動發布記下的貼文網址 */
  postUrls: Partial<Record<Platform, string>>;
}

export interface EpisodeDetail extends EpisodeSummary {
  feature?: string;
  highlights: string[];
  searchKeywords: string[];
  captions: CaptionSection[];
  reminders: string[];
  coverCheck?: EpisodeFile;
}

const yamlFile = (path: string): Record<string, unknown> => (existsSync(path) ? ((parse(readFileSync(path, 'utf8')) as Record<string, unknown>) ?? {}) : {});
const isEpisode = (id: string) => /^[^./][^/]*$/.test(id) && existsSync(join(EPISODES_DIR, id, 'episode.yaml'));

/** 單集資料夾裡開放給編輯台的檔案（成片、乾淨版、首圖、檢查圖、文案） */
export function episodeFilePath(id: string, rel: string): string | null {
  if (!isEpisode(id)) return null;
  if (!/^(publish\/[^/]+\.(mp4|png|jpe?g)|qa\/[^/]+\.(png|jpe?g)|caption\.md)$/i.test(rel)) return null;
  const base = join(EPISODES_DIR, id);
  const path = resolve(base, rel);
  return path.startsWith(`${base}/`) && existsSync(path) ? path : null;
}

function fileInfo(id: string, rel: string): EpisodeFile | undefined {
  const path = episodeFilePath(id, rel);
  if (!path) return undefined;
  const st = statSync(path);
  // 加上修改時間，重新輸出後瀏覽器才不會拿到舊的
  return { url: `/episode-file/${encodeURIComponent(id)}/${rel}?v=${Math.round(st.mtimeMs)}`, bytes: st.size, mtime: st.mtime.toISOString() };
}

function summary(id: string): EpisodeSummary {
  const dir = join(EPISODES_DIR, id);
  const ep = yamlFile(join(dir, 'episode.yaml'));
  const brief = yamlFile(join(dir, 'brief.yaml'));
  const stages = (ep.stages ?? {}) as Record<string, string>;
  const published = (ep.published ?? {}) as Partial<Record<Platform, string>>;
  const finalRel = typeof ep.final === 'string' ? ep.final : 'publish/final.mp4';
  const reviewPath = join(dir, 'qa', 'review.md');
  const review = existsSync(reviewPath) ? parseReview(readFileSync(reviewPath, 'utf8')) : undefined;
  const kws = Array.isArray(brief.search_keywords) ? brief.search_keywords.map(String) : [];
  const final = fileInfo(id, finalRel);
  const clean = fileInfo(id, finalRel.replace(/\.mp4$/, '-clean.mp4'));
  const cover = fileInfo(id, 'publish/cover.png');
  return {
    id,
    title: String(ep.title ?? id),
    date: String(ep.created ?? id.slice(0, 10)),
    ...(typeof ep.project === 'string' && { project: ep.project }),
    stages,
    ...episodeStatus(stages, published as Record<string, string>, typeof brief.format === 'string' ? brief.format : undefined),
    ...(typeof brief.format === 'string' && { format: brief.format }),
    ...(typeof brief.cta_keyword === 'string' && { keyword: brief.cta_keyword }),
    ...(kws[0] && { mainKeyword: kws[0] }),
    ...(final && { final }),
    ...(clean && { clean }),
    ...(cover && { cover }),
    ...(review && { review: { ...(review.verdict && { verdict: review.verdict }), ...(review.average && { average: review.average }) } }),
    published,
    postUrls: (ep.post_urls ?? {}) as Partial<Record<Platform, string>>,
  };
}

export function listEpisodes(): EpisodeSummary[] {
  if (!existsSync(EPISODES_DIR)) return [];
  return readdirSync(EPISODES_DIR)
    .filter(isEpisode)
    .map(summary)
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
}

export function getEpisode(id: string): EpisodeDetail {
  if (!isEpisode(id)) throw new Error(`找不到影片 ${id}`);
  const dir = join(EPISODES_DIR, id);
  const brief = yamlFile(join(dir, 'brief.yaml'));
  const captionPath = join(dir, 'caption.md');
  const reviewPath = join(dir, 'qa', 'review.md');
  const coverCheck = fileInfo(id, 'qa/cover-check.jpg');
  return {
    ...summary(id),
    ...(typeof brief.feature === 'string' && { feature: brief.feature }),
    highlights: Array.isArray(brief.highlights) ? brief.highlights.map(String) : [],
    searchKeywords: Array.isArray(brief.search_keywords) ? brief.search_keywords.map(String) : [],
    captions: existsSync(captionPath) ? parseCaption(readFileSync(captionPath, 'utf8')) : [],
    reminders: existsSync(reviewPath) ? parseReview(readFileSync(reviewPath, 'utf8')).reminders : [],
    ...(coverCheck && { coverCheck }),
  };
}

/** 編輯台能改的：核准文案、首圖（stage），已發布到哪些平台（platform）。全部平台都發了就把 publish 標成 done */
export function updateEpisode(
  id: string,
  body: { stage?: string; value?: string; platform?: string; published?: boolean },
  today = new Date().toISOString().slice(0, 10),
): EpisodeDetail {
  if (!isEpisode(id)) throw new Error(`找不到影片 ${id}`);
  const path = join(EPISODES_DIR, id, 'episode.yaml');
  const ep = yamlFile(path);
  const stages = { ...((ep.stages ?? {}) as Record<string, string>) };
  const published = { ...((ep.published ?? {}) as Record<string, string>) };
  if (body.stage !== undefined) {
    if (!['caption', 'cover', 'publish'].includes(body.stage)) throw new Error(`編輯台只能改文案、縮圖、發布的狀態（${body.stage}）`);
    if (!['todo', 'doing', 'done'].includes(body.value ?? '')) throw new Error(`狀態只能是 todo、doing、done（${body.value}）`);
    stages[body.stage] = body.value!;
  }
  if (body.platform !== undefined) {
    if (!(PLATFORMS as readonly string[]).includes(body.platform)) throw new Error(`不認得的平台：${body.platform}`);
    if (body.published) published[body.platform] = today;
    else delete published[body.platform];
    const fmt = yamlFile(join(EPISODES_DIR, id, 'brief.yaml')).format;
    const all = requiredPlatforms(typeof fmt === 'string' ? fmt : undefined).every((pl) => published[pl]);
    if (all) stages.publish = 'done';
    else if (stages.publish === 'done' || Object.keys(published).length) stages.publish = 'doing';
  }
  const next: Record<string, unknown> = { ...ep, stages };
  if (Object.keys(published).length) next.published = published;
  else delete next.published;
  writeFileSync(path, stringify(next));
  return getEpisode(id);
}

/** 自動發布成功後記下來：published.<平台> = 日期、post_urls.<平台> = 貼文網址；全部平台都發了就把 publish 標成 done */
export function recordPublished(id: string, platform: Platform, url: string | undefined, today = new Date().toISOString().slice(0, 10)) {
  if (!isEpisode(id)) throw new Error(`找不到影片 ${id}`);
  const path = join(EPISODES_DIR, id, 'episode.yaml');
  const ep = yamlFile(path);
  const stages = { ...((ep.stages ?? {}) as Record<string, string>) };
  const published = { ...((ep.published ?? {}) as Record<string, string>), [platform]: today };
  const urls = { ...((ep.post_urls ?? {}) as Record<string, string>) };
  if (url) urls[platform] = url;
  const fmt = yamlFile(join(EPISODES_DIR, id, 'brief.yaml')).format;
  stages.publish = requiredPlatforms(typeof fmt === 'string' ? fmt : undefined).every((pl) => published[pl]) ? 'done' : 'doing';
  writeFileSync(path, stringify({ ...ep, stages, published, ...(Object.keys(urls).length && { post_urls: urls }) }));
}
