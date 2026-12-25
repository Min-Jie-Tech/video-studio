import type { CaptionStyle, Project, Settings } from './types.ts';

/** 直式短影音的預設：節奏比橫式長片更緊 */
export const DEFAULT_SETTINGS: Settings = { padHeadMs: 60, padTailMs: 90, maxGapMs: 250, cutFadeMs: 10, fit: 'fill' };

/** 平台長度上限（秒），用來提醒，不會擋輸出 */
export const PLATFORM_LIMITS = [
  { name: 'TikTok 建議', seconds: 60 },
  { name: 'Shorts / Reels', seconds: 180 },
] as const;

/** 專案 ID 用在資料夾名稱和網址：保留中英文、數字、- 和 _ */
export function slugify(name: string): string {
  const slug = name
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^\p{L}\p{N}_-]/gu, '')
    .slice(0, 60);
  return slug || `project-${Date.now()}`;
}

export function createProject(
  id: string,
  name: string,
  opts: {
    fps?: number;
    width?: number;
    height?: number;
    settings?: Partial<Settings>;
    captionStyle?: CaptionStyle;
    jumpZoom?: boolean;
  } = {},
): Project {
  const now = new Date().toISOString();
  return {
    id,
    name,
    version: 1,
    createdAt: now,
    updatedAt: now,
    fps: opts.fps ?? 30,
    width: opts.width ?? 1080,
    height: opts.height ?? 1920,
    media: {},
    tracks: { V1: [] },
    settings: { ...DEFAULT_SETTINGS, ...opts.settings },
    captions: { enabled: true, style: opts.captionStyle ?? 'word_pop', phrasing: true, edits: {} },
    effects: { jumpZoom: opts.jumpZoom ?? true, pops: [] },
    counters: { clip: 0, media: 0, word: 0, sentence: 0 },
  };
}
