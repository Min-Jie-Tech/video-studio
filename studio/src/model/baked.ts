// 插入畫面裡本來就有的字（示意動畫的標籤、圖卡上的標題）：media_ai/ocr.py 讀出來的結果，換算到時間軸和輸出畫面。
// 排字幕時避開它，「字不能重疊」的檢查也看它。純函式。
import type { VisualLayer } from '../remotion/props.ts';

export type Box = [x: number, y: number, w: number, h: number];
export interface TextScan {
  width: number;
  height: number;
  /** 每秒讀幾張 */
  rate: number;
  frames: { t: number; lines: { text: string; box: number[]; confidence: number }[] }[];
}
/** 一段時間裡停在同一個地方的字（box 是輸出畫面的比例） */
export interface BakedText {
  /** 同一個標籤的每一段是同一個 id */
  id: string;
  text: string;
  start: number;
  end: number;
  box: Box;
}

/** 比這小的字（系統畫面的內文、小註解）不管：高度佔畫面的比例 */
const MIN_H = 0.018;
/** 中間漏讀幾張以內當成一直都在（淡入淡出、動一下就讀不到） */
const GAP = 2;

/** 圖案常被讀成 0000、。。。；要像字才算 */
export const looksLikeText = (text: string, confidence: number) =>
  (text.match(/\p{Script=Han}/gu) ?? []).length >= 2 ? confidence >= 0.3 : confidence >= 0.5 && (new Set(text.match(/[\p{L}\p{N}]/gu) ?? []).size >= 3);

const area = (b: Box) => b[2] * b[3];
/** 兩個框疊到的面積（各自往外放寬 pad） */
export const shared = (a: Box, b: Box, padX = 0, padY = 0) =>
  Math.max(0, Math.min(a[0] + a[2], b[0] + b[2]) - Math.max(a[0], b[0]) + padX) * Math.max(0, Math.min(a[1] + a[3], b[1] + b[3]) - Math.max(a[1], b[1]) + padY);

/** 網址裡的素材 id：預覽（media）、調色過（media-graded）、完整輸出（media-original）都要認得 */
export const mediaIdOf = (src: string): string | undefined => /\/media(?:-graded|-original)?\/[^/]+\/([^/?]+)/.exec(src)?.[1];

type Video = Extract<VisualLayer, { kind: 'video' }>;
/** 蓋滿整個畫面、看不到底下的插入畫面 */
export const coversAll = (v: VisualLayer): v is Video => v.kind === 'video' && !v.box && (v.opacity ?? 1) === 1 && (v.blend ?? 'normal') === 'normal';

export function bakedText(visuals: readonly VisualLayer[], scanOf: (media: string) => TextScan | null, o: { fps: number; width: number; height: number }): BakedText[] {
  const out: BakedText[] = [];
  visuals.forEach((v, order) => {
    if (v.kind !== 'video') return;
    const media = mediaIdOf(v.src);
    const scan = media ? scanOf(media) : null;
    if (!scan?.frames.length) return;
    // 素材鋪滿它的框（object-fit: cover），多的裁掉
    const at = { x: v.box?.x ?? 0, y: v.box?.y ?? 0, w: v.box?.w ?? 1, h: v.box?.h ?? 1 };
    const [bw, bh] = [at.w * o.width, at.h * o.height];
    const z = Math.max(bw / scan.width, bh / scan.height);
    const [mw, mh] = [scan.width * z, scan.height * z];
    const place = (b: readonly number[]): Box => {
      const px = (k: number, size: number, box: number) => Math.min(box, Math.max(0, k * size - (size - box) / 2));
      const [x0, x1] = [px(b[0]!, mw, bw), px(b[0]! + b[2]!, mw, bw)];
      const [y0, y1] = [px(b[1]!, mh, bh), px(b[1]! + b[3]!, mh, bh)];
      return [at.x + x0 / o.width, at.y + y0 / o.height, (x1 - x0) / o.width, (y1 - y0) / o.height];
    };
    // 把每一張讀到的字接成一條一條
    const tracks: { text: string; sure: number; hits: { i: number; box: Box }[] }[] = [];
    scan.frames.forEach((f, i) => {
      for (const l of f.lines) {
        const box = place(l.box);
        if (box[3] < MIN_H || box[2] <= 0 || !looksLikeText(l.text, l.confidence)) continue;
        const same = tracks.find((k) => { const last = k.hits.at(-1)!; return i > last.i && i - last.i <= GAP + 1 && shared(last.box, box) >= 0.4 * Math.min(area(last.box), area(box)); });
        if (!same) tracks.push({ text: l.text, sure: l.confidence, hits: [{ i, box }] });
        else {
          same.hits.push({ i, box });
          if (l.confidence > same.sure) [same.text, same.sure] = [l.text, l.confidence];
        }
      }
    });
    const step = o.fps / scan.rate;
    const above = visuals.slice(order + 1).filter(coversAll);
    tracks.forEach((k, n) => {
      k.hits.forEach((h, j) => {
        // 前後各多留一張：淡入淡出的時候讀不到，但已經看得到
        const from = j ? h.i - 0.5 : h.i - 1;
        const to = k.hits[j + 1] ? k.hits[j + 1]!.i - 0.5 : h.i + 1;
        const start = Math.max(v.start, Math.round(v.start + (v.image ? 0 : from * step - v.trimBefore)));
        const end = Math.min(v.end, v.image ? v.end : Math.round(v.start + to * step - v.trimBefore));
        if (end - start < 2 || above.some((q) => q.start <= start && q.end >= end)) return;
        const last = out.at(-1);
        const id = `${v.id}#${n}`;
        if (last?.id === id && last.end >= start - 1 && shared(last.box, h.box) >= 0.9 * Math.max(area(last.box), area(h.box))) last.end = end;
        else out.push({ id, text: k.text, start, end, box: h.box });
      });
    });
    for (const x of out) if (x.id.startsWith(`${v.id}#`)) x.text = tracks[Number(x.id.split('#')[1])]!.text;
  });
  return out;
}
