/** 影片（/oneclick-video 單集）的階段、發布平台：服務端和編輯台共用（純資料，不讀檔） */

/** 和 kit/episode.py 的 STAGES 同一份順序 */
export const STAGES = ['brief', 'script', 'voice', 'footage', 'pain', 'compose', 'studio', 'qa', 'review', 'caption', 'cover', 'publish'] as const;
export const STAGE_NAMES: Record<string, string> = {
  brief: '選題卡',
  script: '腳本',
  voice: '配音',
  footage: '錄真實畫面',
  pain: '痛點動畫',
  compose: '畫面合成',
  studio: 'studio 組片',
  qa: '自動品檢',
  review: '審片 Agent',
  caption: '文案',
  cover: '縮圖',
  publish: '發布',
};
export const PLATFORMS = ['instagram', 'facebook', 'threads', 'tiktok', 'youtube'] as const;
export type Platform = (typeof PLATFORMS)[number];
export const PLATFORM_NAMES: Record<Platform, string> = { instagram: 'IG', facebook: 'FB', threads: 'Threads', tiktok: 'TikTok', youtube: 'YouTube' };

/** 橫式教學片（tutorial）和它的完整版（tutorial_full：一個系列幾集接成一支）都只發 YouTube */
export function isTutorial(format?: string): boolean {
  return format === 'tutorial' || format === 'tutorial_full';
}
/** 這種片要發完哪些平台才算「已發布」：橫式教學片只發 YouTube；直式短片是 IG、FB、Threads、TikTok（YouTube Shorts 選擇性） */
export function requiredPlatforms(format?: string): Platform[] {
  return isTutorial(format) ? ['youtube'] : ['instagram', 'facebook', 'threads', 'tiktok'];
}
/** 影片頁要列出來勾的平台 */
export function shownPlatforms(format?: string): Platform[] {
  return isTutorial(format) ? ['youtube'] : [...PLATFORMS];
}
