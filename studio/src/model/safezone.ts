// 安全區：平台介面在一般貼文（不是廣告）會擋住的地方。形狀是「上方一條、下方一條、左右邊緣，加上右側按鈕欄」：
// 按讚、留言、分享那一排按鈕只從畫面中間往下，不是整條右邊都不能放。
// 數字是第三方量測的約略值（平台沒有公布一般貼文的數字，介面也會改版），1080×1920 畫面的比例。
// 來源：postplanify.com「Social Media Safe Zones 2026」；TikTok 按鈕欄起點參考 TikTok In-Feed 安全區範本（y 840 起）。
// Threads：動態牆把 9:16 影片裁成中間 4:5 預覽（上下各切約 285 像素；第三方資料，Meta 沒有公布，2026-11-15 加入）。

export type Platform = 'all' | 'tiktok' | 'instagram' | 'facebook' | 'threads' | 'youtube';

export interface SafeZone {
  /** 上方、下方被介面擋住的高度（畫面比例） */
  top: number;
  bottom: number;
  /** 左右邊緣留白（畫面比例） */
  left: number;
  right: number;
  /** 右側按鈕欄：從 from（高度比例）往下、寬 width（寬度比例） */
  column?: { from: number; width: number };
}

export const PLATFORMS: [Platform, string][] = [
  ['all', '全部平台'],
  ['instagram', 'IG Reels'],
  ['facebook', 'FB Reels'],
  ['threads', 'Threads'],
  ['tiktok', 'TikTok'],
  ['youtube', 'YouTube Shorts'],
];

const px = (v: number, of: number) => Math.round((v / of) * 1000) / 1000;

export const PLATFORM_ZONES: Record<Exclude<Platform, 'all'>, SafeZone> = {
  // 上：頭像、追蹤；下：帳號、說明文字、音樂；右：按讚、留言、分享、收藏
  tiktok: { top: px(108, 1920), bottom: px(320, 1920), left: px(60, 1080), right: px(40, 1080), column: { from: 0.44, width: px(120, 1080) } },
  // 上：頭像、追蹤、選單；下：說明文字、音樂；右：按讚、留言、分享
  instagram: { top: px(210, 1920), bottom: px(310, 1920), left: px(40, 1080), right: px(40, 1080), column: { from: 0.5, width: px(84, 1080) } },
  // 上：返回、搜尋；下：名稱、說明文字；右：按鈕比 IG 少
  facebook: { top: px(100, 1920), bottom: px(300, 1920), left: px(40, 1080), right: px(40, 1080), column: { from: 0.5, width: px(60, 1080) } },
  // 動態牆裁成中間 4:5（1080×1350），上下各切 285；全螢幕時按鈕在右下、說明在下面，都在這個範圍內
  threads: { top: px(285, 1920), bottom: px(285, 1920), left: px(40, 1080), right: px(40, 1080) },
  // 上：少量按鈕；下：頻道名稱、訂閱、說明；右：按讚、留言、分享、Remix
  youtube: { top: px(120, 1920), bottom: px(300, 1920), left: px(40, 1080), right: px(40, 1080), column: { from: 0.5, width: px(96, 1080) } },
};

/** 幾個平台的聯集：每一邊取最寬的，按鈕欄取最早開始、最寬的 */
export function unionZone(zones: readonly SafeZone[]): SafeZone {
  const cols = zones.map((z) => z.column).filter((c): c is NonNullable<SafeZone['column']> => Boolean(c));
  return {
    top: Math.max(...zones.map((z) => z.top)),
    bottom: Math.max(...zones.map((z) => z.bottom)),
    left: Math.max(...zones.map((z) => z.left)),
    right: Math.max(...zones.map((z) => z.right)),
    ...(cols.length && { column: { from: Math.min(...cols.map((c) => c.from)), width: Math.max(...cols.map((c) => c.width)) } }),
  };
}

/** 專案要用的安全區：自訂的（style.yaml 的 safe_zone）優先，否則依平台 */
export function zoneFor(platform: Platform, custom?: SafeZone): SafeZone {
  if (custom) return custom;
  return platform === 'all' ? unionZone(Object.values(PLATFORM_ZONES)) : PLATFORM_ZONES[platform];
}

/** 某個矩形（中心 x、y，寬 w、高 h，畫面比例）被哪些介面擋到；沒有擋到回傳空陣列 */
export function blockedBy(zone: SafeZone, r: { x: number; y: number; w: number; h: number }): ('top' | 'bottom' | 'buttons' | 'edge')[] {
  const top = r.y - r.h / 2;
  const bottom = r.y + r.h / 2;
  const left = r.x - r.w / 2;
  const right = r.x + r.w / 2;
  const out: ('top' | 'bottom' | 'buttons' | 'edge')[] = [];
  const eps = 0.002;
  if (top < zone.top - eps) out.push('top');
  if (bottom > 1 - zone.bottom + eps) out.push('bottom');
  if (zone.column && right > 1 - zone.column.width + eps && bottom > zone.column.from + eps) out.push('buttons');
  else if (left < zone.left - eps || right > 1 - zone.right + eps) out.push('edge');
  return out;
}

export const BLOCKED_NAME: Record<'top' | 'bottom' | 'buttons' | 'edge', string> = {
  top: '上方會被頭像、追蹤按鈕擋住',
  bottom: '下方會被帳號名稱、說明文字擋住',
  buttons: '右下會被按讚、留言、分享按鈕擋住',
  edge: '太靠近畫面邊緣',
};
