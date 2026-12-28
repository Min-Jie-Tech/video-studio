// 編輯台呼叫 Studio 服務。寫入一律帶 x-studio 標頭，作者是 you。
import type { Project, Track, TrackItem } from '../../src/model/types.ts';
import type { SafeZone } from '../../src/model/safezone.ts';
import type { ShortProps } from '../../src/remotion/props.ts';
import type { EpisodeDetail, EpisodeSummary, Platform as PublishPlatform } from '../../src/server/episodes.ts';
import type { AutoPlatform } from '../../src/server/publish.ts';
import type { InsightsView, PostStats } from '../../src/model/insights.ts';
import type { FontsView, FontView } from '../../src/server/fonts.ts';
import type { FontPick } from '../../src/model/ownfont.ts';
import type { PublishPreview } from '../../src/server/publish-jobs.ts';

export type { FontsView };
export type { EpisodeDetail, EpisodeSummary, AutoPlatform, InsightsView, PostStats, PublishPlatform, PublishPreview };

export interface JobView {
  id: string;
  type: 'import' | 'transcribe' | 'render' | 'grade' | 'track' | 'analyze' | 'beats' | 'captions';
  project: string;
  label: string;
  status: 'queued' | 'running' | 'done' | 'error' | 'canceled';
  progress: number;
  message: string;
  result?: { summary?: string; url?: string; media?: string; cleanUrl?: string };
  error?: string;
  createdAt: string;
}

export interface UiWord {
  id: string;
  text: string;
  start: number;
  end: number;
  kept: boolean;
}
export interface UiSentence {
  id: string;
  words: UiWord[];
}
export interface UiTranscript {
  media: string;
  sentences: UiSentence[];
}

export interface ProjectInfo {
  id: string;
  name: string;
  version: number;
  updatedAt: string;
  media: number;
}

export interface LogEntry {
  version: number;
  at: string;
  by: 'you' | 'claude' | 'system';
  op: string;
  summary: string;
}

export interface UiTrackItem extends TrackItem {
  /** 解析後在時間軸上的位置（影格） */
  at: number;
  until: number;
  state: 'ok' | 'snapped' | 'missing';
  /** 音效的打點離開始幾格（拖曳時對齊播放頭用） */
  hit?: number;
}

export interface UiTrack extends Omit<Track, 'items'> {
  items: UiTrackItem[];
}

export interface UiTracks {
  main: { gainDb: number; muted: boolean };
  tracks: UiTrack[];
}

export interface LibraryAsset {
  id: string;
  rel: string;
  category: string;
  type: 'audio' | 'video' | 'image' | 'lottie' | 'lut';
  name: string;
  tags: string[];
  durationMs?: number;
  hitMs?: number;
  peakDb?: number;
  license?: { source: string; type: string; commercial: boolean; perpetual?: boolean; adsAllowed?: boolean; author?: string; url?: string };
  /** 音效的用途（品牌音效包） */
  sfx?: { roles: string[]; signature?: boolean; segment?: string; tonal?: boolean };
  note?: string;
}

export interface FsEntry {
  name: string;
  path: string;
  type: 'dir' | 'video' | 'audio';
  size?: number;
}

/** 品牌（/api/brand-kit） */
export interface BrandKitInfo {
  name: string;
  colors: Record<string, string>;
  logo: { light: string | null; dark: string | null; iconLight: string | null; iconDark: string | null };
  frameBackground: string;
  flash: string | null;
  latinFont: string | null;
  outro: { seconds: number; title: string; subtitle?: string; background: string; color: string; accent: string };
}

/** 這支片的固定片尾（/ending）：只有關鍵字、小字可以改 */
export interface EndingInfo {
  act: string;
  name: string;
  seconds: number;
  say?: string;
  ask?: string;
  sub?: string;
  line?: string;
  locked?: string;
  edits: ('keyword' | 'sub')[];
  on: boolean;
  cta: { keyword: string; sub: string; text: string };
  issues: string[];
  notes: string[];
}

/** 音樂剪輯器用的資料（/music-info） */
export interface MusicInfo {
  src: string;
  url: string;
  name: string;
  duration: number;
  bpm: number;
  confidence: number;
  beats: number[];
  downbeats: number[];
  peaks: number[];
  sections: import('../../src/model/music.ts').MusicSection[];
  current: { from: number; length: number; start: number; followEnd: boolean; fadeInMs: number; fadeOutMs: number; loop: boolean };
  musicEnd: number;
  video: { duration: number; remaining: number; outro: number };
  license: { source: string; type: string; commercial: boolean } | null;
  asset: string | null;
}

export interface PackInfo {
  id: string;
  name: string;
  description?: string;
  era?: string;
  recipes: string[];
}

export interface RecipeInfo {
  /** 目前套用的風格包 id（沒有就是 null） */
  pack: string | null;
  packName: string | null;
  recipes: { id: string; description: string }[];
  /** 套用後素材被換過的提醒 */
  warnings: string[];
}

export type { SafeZone };

async function request<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: method === 'POST' ? { 'content-type': 'application/json', 'x-studio': 'desk' } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

const p = (id: string) => `/api/projects/${encodeURIComponent(id)}`;

export const api = {
  projects: () => request<ProjectInfo[]>('GET', '/api/projects'),
  createProject: (name: string) => request<Project>('POST', '/api/projects', { name }),
  project: (id: string) =>
    request<{ project: Project; history: { undo: number; redo: number }; jobs: JobView[] }>('GET', p(id)),
  transcript: (id: string) => request<UiTranscript[]>('GET', `${p(id)}/transcript`),
  shortProps: (id: string) => request<ShortProps>('GET', `${p(id)}/short-props`),
  /** 字有沒有重疊：真的把字畫出來比對，要十幾秒 */
  overlaps: (id: string) => request<{ elements: number; frames: number; overlaps: { at: number; message: string }[] }>('GET', `${p(id)}/overlaps`),
  tracks: (id: string) => request<UiTracks>('GET', `${p(id)}/tracks`),
  library: (q: string, category: string) =>
    request<LibraryAsset[]>('GET', `/api/library?q=${encodeURIComponent(q)}&category=${encodeURIComponent(category)}`),
  cover: (id: string, body: Record<string, unknown>) =>
    request<{ url: string; label: string }>('POST', `${p(id)}/cover`, { ...body, by: 'you' }),
  log: (id: string) => request<LogEntry[]>('GET', `${p(id)}/log`),
  brand: () => request<{ targetSeconds: [number, number]; maxSeconds: number; safeZone: SafeZone; platform?: 'all' | 'tiktok' | 'instagram' | 'facebook' | 'threads' | 'youtube' }>('GET', '/api/brand'),
  op: (id: string, op: string, args: Record<string, unknown>) =>
    request<{ version: number; changed: boolean; summary: string }>('POST', `${p(id)}/ops`, { op, args, by: 'you' }),
  undo: (id: string) => request<{ summary: string }>('POST', `${p(id)}/undo`, { by: 'you' }),
  redo: (id: string) => request<{ summary: string }>('POST', `${p(id)}/redo`, { by: 'you' }),
  importMedia: (id: string, path: string) => request<JobView>('POST', `${p(id)}/import`, { path, by: 'you' }),
  transcribe: (id: string, media?: string) => request<JobView>('POST', `${p(id)}/transcribe`, { media }),
  render: (id: string, quality: 'preview' | 'full', clean?: boolean, overrideLicense?: boolean) =>
    request<JobView>('POST', `${p(id)}/render`, { quality, clean, ...(overrideLicense && { overrideLicense: true }) }),
  tts: (id: string, text: string, at: string) => request<{ summary: string }>('POST', `${p(id)}/tts`, { text, at, by: 'you' }),
  sfxAuto: (id: string) => request<{ summary: string }>('POST', `${p(id)}/sfx-auto`, { by: 'you' }),
  selection: (id: string, sel: { words?: string; item?: string; clip?: string; playhead?: number }) =>
    request<{ ok: boolean }>('POST', `${p(id)}/selection`, sel),
  fs: (path?: string, accept?: 'video' | 'music') =>
    request<{ path: string; parent: string | null; home: string; entries: FsEntry[] }>(
      'GET',
      `/api/fs?${new URLSearchParams({ ...(path && { path }), ...(accept === 'music' && { accept }) })}`,
    ),
  importMusic: (id: string, path: string) =>
    request<{ summary: string; item: string; asset: string; version: number }>('POST', `${p(id)}/music`, { path, by: 'you' }),
  musicInfo: (id: string, item: string, length?: number) =>
    request<MusicInfo>('GET', `${p(id)}/music-info?item=${encodeURIComponent(item)}${length ? `&length=${length}` : ''}`),
  updateLicense: (asset: string, license: { source: string; type: string; commercial: boolean }) =>
    request<unknown>('POST', '/api/library/update', { id: asset, license }),
  // 自己的字型
  fonts: (id: string) => request<FontsView>('GET', `${p(id)}/fonts`),
  uploadFont: async (file: File, project: string, face?: number) => {
    const q = new URLSearchParams({ name: file.name, project, ...(face !== undefined && { face: String(face) }) });
    const res = await fetch(`/api/fonts/upload?${q}`, { method: 'POST', headers: { 'content-type': 'application/octet-stream', 'x-studio': 'desk' }, body: file });
    const data = (await res.json().catch(() => ({}))) as ({ font: FontView } | { choose: { face: number; name: string }[] }) & { error?: string };
    if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
    return data;
  },
  fontLicense: (font: string, ok: boolean) => request<{ summary: string }>('POST', `/api/fonts/${font}/license`, { ok, by: 'you' }),
  removeFont: (font: string) => request<{ summary: string }>('POST', `/api/fonts/${font}/remove`),
  useFonts: (id: string, fonts: { [R in keyof FontPick]: string | null } | null) => request<{ summary: string }>('POST', `${p(id)}/fonts`, { fonts, by: 'you' }),
  saveFonts: (id: string) => request<{ summary: string }>('POST', `${p(id)}/fonts/save`, { by: 'you' }),
  brandFonts: (id: string, fonts: { [R in keyof FontPick]: string | null }) => request<{ summary: string }>('POST', `${p(id)}/fonts/brand`, { fonts }),
  followBrandFonts: (id: string) => request<{ summary: string }>('POST', `${p(id)}/fonts/brand`, { follow: true }),
  packs: () => request<PackInfo[]>('GET', '/api/packs'),
  brandKit: (id?: string) => request<BrandKitInfo | null>('GET', `/api/brand-kit${id ? `?project=${encodeURIComponent(id)}` : ''}`),
  ending: (id: string) => request<EndingInfo | null>('GET', `${p(id)}/ending`),
  applyPack: (id: string, pack: string | null) => request<{ summary: string }>('POST', `${p(id)}/pack`, { pack, by: 'you' }),
  recipes: (id: string) => request<RecipeInfo>('GET', `${p(id)}/recipes`),
  applyRecipe: (id: string, recipe: string, word: string) =>
    request<{ summary: string }>('POST', `${p(id)}/recipe`, { recipe, word, by: 'you' }),
  exportFiles: (id: string, formats: ('fcpxml' | 'srt' | 'overlay')[]) => request<JobView>('POST', `${p(id)}/export`, { formats }),
  mediaThumb: (id: string, media: string) => `/thumb/${encodeURIComponent(id)}/${encodeURIComponent(media)}.jpg`,
  // 影片管理（episodes/ 的單集）
  episodes: () => request<EpisodeSummary[]>('GET', '/api/episodes'),
  episode: (id: string) => request<EpisodeDetail>('GET', `/api/episodes/${encodeURIComponent(id)}`),
  updateEpisode: (id: string, body: { stage?: 'caption' | 'cover' | 'publish'; value?: 'todo' | 'doing' | 'done'; platform?: PublishPlatform; published?: boolean }) =>
    request<EpisodeDetail>('POST', `/api/episodes/${encodeURIComponent(id)}`, body),
  // 自動發布（FB、IG、Threads）：預覽／進度、開始發布（使用者按了才發）
  publishPreview: (id: string) => request<PublishPreview>('GET', `/api/episodes/${encodeURIComponent(id)}/publish`),
  startPublish: (id: string, body: { platforms: AutoPlatform[]; draft?: boolean }) =>
    request<PublishPreview>('POST', `/api/episodes/${encodeURIComponent(id)}/publish`, body),
  // 成效（FB、IG）：看存好的、跟 Meta 要最新的
  insights: (id: string) => request<InsightsView>('GET', `/api/episodes/${encodeURIComponent(id)}/insights`),
  refreshInsights: (id: string) => request<InsightsView>('POST', `/api/episodes/${encodeURIComponent(id)}/insights`, {}),
  mediaUrl: (id: string, media: string) => `/media/${encodeURIComponent(id)}/${encodeURIComponent(media)}`,
};
