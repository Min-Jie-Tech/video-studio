// 推近時不把臉推出畫面（DESIGN.md 14.18 之後、2026-12-30）。純函式，單位都是畫面比例 0–1。
// 自己拿手機錄的人常常靠一邊；固定往畫面正中間放大，臉就被往外推、切掉一塊，下巴也掉到字幕上。
// 做法：往臉那一邊放大，臉大致留在原地；放大到兩邊都放不下才少推一點。
import type { FocusSpan } from './focus.ts';

/** 臉離畫面邊緣至少留這麼多；原本就更靠邊的，不要比原本更出去 */
const EDGE = 0.02;
/** 拍人的鏡頭全部加起來最多放大幾倍：再大臉就佔滿畫面，下巴會壓到字幕，畫質也糊 */
export const PERSON_ZOOM_MAX = 1.25;
/** 推近後頭頂最多往上、下巴最多往下多少：標題在頭上面、字幕在下巴下面，都是照沒推近的臉排的 */
const GROW = 0.03;

export interface FaceBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

/** 這段時間講話的人的臉走過的範圍；後面小小的路人不算。[x, y, 寬, 高] */
export function faceExtent(faces: readonly (readonly number[])[]): FaceBox | null {
  const most = Math.max(0, ...faces.map((f) => f[2]! * f[3]!));
  const main = faces.filter((f) => f[2]! * f[3]! >= 0.3 * most);
  if (!main.length || !most) return null;
  return {
    left: Math.min(...main.map((f) => f[0]!)),
    right: Math.max(...main.map((f) => f[0]! + f[2]!)),
    top: Math.min(...main.map((f) => f[1]!)),
    bottom: Math.max(...main.map((f) => f[1]! + f[3]!)),
  };
}

const limits = (lo: number, hi: number) => ({ min: Math.min(EDGE, lo), max: Math.max(1 - EDGE, hi) });
const round = (v: number) => Math.round(v * 1000) / 1000;
const inside = (v: number) => Math.min(1, Math.max(0, v));

/** 這一軸最多放大幾倍，臉的兩邊都還在畫面裡 */
const roomFor = (lo: number, hi: number) => {
  const { min, max } = limits(lo, hi);
  return hi > lo ? Math.max(1, (max - min) / (hi - lo)) : Infinity;
};

/** 放大 scale 倍時，不動的那一點要在哪裡，臉才不會出畫面；want 放得下就不改 */
export function steadyPoint(lo: number, hi: number, scale: number, want: number): number {
  if (scale <= 1) return want;
  const { min, max } = limits(lo, hi);
  const most = (lo * scale - min) / (scale - 1);
  const least = (hi * scale - max) / (scale - 1);
  // 兩邊都放不下（使用者指定的倍率）：平均分
  if (least > most) return round(inside((least + most) / 2));
  return round(inside(Math.min(most, Math.max(least, want))));
}

/**
 * 跳剪推近：左右往臉那一邊放大（x 是不動的那一點，0.5 是正中間）。
 * 自動推近放不下時少推一點；手動指定的倍率照指定的。punch 是這段裡爆字再推近的幅度。
 */
export function faceFraming(scale: number, manual: boolean, face: FaceBox | null, punch = 0): { scale: number; x?: number } {
  if (!face) return { scale };
  const fit = manual ? scale : Math.max(1, Math.min(scale, Math.floor(roomFor(face.left, face.right) * 100) / 100));
  const x = steadyPoint(face.left, face.right, fit * (1 + punch), 0.5);
  return { scale: fit, ...(x !== 0.5 && { x }) };
}

/** 放大的中心是不是在拍臉：螢幕錄影推近按鈕、推近手上的東西不算 */
const onFace = (f: Pick<FocusSpan, 'x' | 'y' | 'push'>, b: FaceBox) => {
  const [w, h] = [(b.right - b.left) * 0.25, (b.bottom - b.top) * 0.25];
  return Boolean(f.push) || (f.x > b.left - w && f.x < b.right + w && f.y > b.top - h && f.y < b.bottom + h);
};

/**
 * 推近臉：倍率和位置收到臉不出畫面、頭頂不碰標題、下巴不掉到字幕上。camera 是同一段跳剪已經放大的倍率。
 * 對著別的地方（按鈕、產品）、或臉很小（螢幕錄影角落的視訊）的不動。
 */
export function faceFocus<T extends FocusSpan>(f: T, face: FaceBox | null, camera: number): T {
  if (!face || face.bottom - face.top < 0.12 || !onFace(f, face)) return f;
  const most = Math.min(f.zoom, PERSON_ZOOM_MAX / camera, roomFor(face.left, face.right), 1 + (2 * GROW) / (face.bottom - face.top));
  const zoom = Math.max(1, Math.floor(most * 100) / 100);
  if (zoom <= 1) return { ...f, zoom: 1 };
  // 慢慢推近：x、y 就是不動的那一點
  if (f.push) return { ...f, zoom, x: steadyPoint(face.left, face.right, zoom, f.x) };
  // 區域放大：x、y 是放大後畫面的中心
  const { min, max } = limits(face.left, face.right);
  const x = Math.min(face.left + (0.5 - min) / zoom, Math.max(face.right - (max - 0.5) / zoom, f.x));
  const y = Math.min(face.top + (0.5 - face.top + GROW) / zoom, Math.max(face.bottom - (face.bottom + GROW - 0.5) / zoom, f.y));
  return { ...f, zoom, x: round(inside(x)), y: round(inside(y)) };
}
