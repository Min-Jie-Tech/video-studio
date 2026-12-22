// 框式版型：算出畫面框的位置和大小，以及字幕、標題、爆字要放的高度。純函式，預覽、輸出、測試共用。
import type { FrameLayout, Project } from './types.ts';

export const DEFAULT_FRAME: FrameLayout = { aspect: '4:3', width: 1, y: 0.45, background: 'blur' };
export const FRAME_ASPECTS = ['source', '16:9', '4:3', '1:1', '4:5'] as const;
const RATIO: Record<Exclude<FrameLayout['aspect'], 'source'>, number> = { '16:9': 16 / 9, '4:3': 4 / 3, '1:1': 1, '4:5': 4 / 5 };

export interface FrameBox {
  /** 像素（輸出尺寸），寬高是偶數 */
  x: number;
  y: number;
  w: number;
  h: number;
}

const even = (v: number) => Math.max(2, Math.round(v / 2) * 2);

/** 畫面框：寬度依設定，高度依比例；太高就縮小，位置不超出畫面 */
export function frameBox(layout: FrameLayout, srcAspect: number, width: number, height: number): FrameBox {
  const aspect = layout.aspect === 'source' ? srcAspect : RATIO[layout.aspect];
  let w = width * Math.min(1, Math.max(0.6, layout.width));
  let h = w / aspect;
  if (h > height * 0.9) {
    h = height * 0.9;
    w = h * aspect;
  }
  const W = even(w);
  const H = even(h);
  const y = Math.min(height - H, Math.max(0, Math.round(layout.y * height - H / 2)));
  return { x: Math.round((width - W) / 2), y, w: W, h: H };
}

/** 框式版型下各元素的預設高度（畫面比例）：字幕在框下方、標題在框上方空間的中間、爆字在框中央 */
export function frameGuides(box: FrameBox, height: number, zone: { top: number; bottom: number }): { captionY: number; titleY: number; popY: number } {
  const top = box.y / height;
  const bottom = (box.y + box.h) / height;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
  return {
    captionY: clamp(bottom + 0.065, zone.top + 0.05, 1 - zone.bottom - 0.03),
    titleY: clamp((zone.top + top) / 2, zone.top + 0.03, 0.5),
    popY: (top + bottom) / 2,
  };
}

/** 專案主軌第一支素材的寬高比（框式版型用 source 比例時） */
export function mainAspect(p: Project): number {
  const m = p.media[p.tracks.V1[0]?.media ?? ''] ?? Object.values(p.media)[0];
  return m && m.width && m.height ? m.width / m.height : 16 / 9;
}

/** 檢查並補齊版型設定（工具或編輯台給的部分欄位） */
export function normalizeLayout(raw: Record<string, unknown>, current?: FrameLayout): FrameLayout {
  const next: FrameLayout = { ...DEFAULT_FRAME, ...current };
  if (raw.aspect !== undefined) {
    if (!FRAME_ASPECTS.includes(raw.aspect as FrameLayout['aspect'])) throw new Error(`aspect 只能是 ${FRAME_ASPECTS.join('、')}`);
    next.aspect = raw.aspect as FrameLayout['aspect'];
  }
  const num = (k: string, lo: number, hi: number) => {
    const v = raw[k];
    if (v === undefined) return undefined;
    if (typeof v !== 'number' || v < lo || v > hi) throw new Error(`${k} 要在 ${lo} 到 ${hi} 之間`);
    return Math.round(v * 1000) / 1000;
  };
  next.width = num('width', 0.6, 1) ?? next.width;
  next.y = num('y', 0.2, 0.8) ?? next.y;
  const radius = num('radius', 0, 80);
  if (radius !== undefined) next.radius = radius || undefined;
  if (raw.background !== undefined) {
    const b = String(raw.background);
    if (!['blur', 'black', 'white', 'brand'].includes(b) && !/^#[0-9a-fA-F]{6}$/.test(b)) throw new Error('background 只能是 blur、black、white、brand（品牌色）或 #RRGGBB 色碼');
    next.background = b;
  }
  if (next.radius === undefined) delete next.radius;
  return next;
}
