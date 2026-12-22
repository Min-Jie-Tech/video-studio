// 花字樣式：文字的填色、描邊、外描邊、光暈、立體陰影、底框。尺寸都用 em（跟著字級縮放）。
// 字幕、字卡、爆字共用；style.yaml 和風格包可以新增或覆寫（text_styles）。

export interface TextStyleSpec {
  name: string;
  /** 填色：色碼或 CSS 漸層（linear-gradient(...)）；transparent＝空心字 */
  fill: string;
  /** 描邊（em） */
  stroke?: { color: string; width: number };
  /** 外層第二道描邊（em，比 stroke 寬） */
  outer?: { color: string; width: number };
  /** 霓虹光暈顏色 */
  glow?: string;
  /** 立體陰影顏色（往右下疊幾層） */
  depth?: string;
  /** 底框（標籤、新聞框、對話框） */
  box?: { color: string; radius: number; padX: number; padY: number; tail?: boolean };
  /** 【】關鍵字顏色；字幕強調方式是螢光筆底時是底色 */
  highlight: string;
  /** 螢光筆底上的字色（沒有就用接近黑的深灰） */
  highlightText?: string;
  /** 傾斜（度） */
  tilt?: number;
  /** 加陰影（沒有底框：字的陰影；有底框：底框的陰影） */
  shadow?: boolean;
}

export const DEFAULT_TEXT_STYLES: Record<string, TextStyleSpec> = {
  classic: { name: '經典白字', fill: '#FFFFFF', stroke: { color: '#000000', width: 0.13 }, highlight: '#FFD400', shadow: true },
  yellow: { name: '黃字黑邊', fill: '#FFD400', stroke: { color: '#000000', width: 0.13 }, highlight: '#FFFFFF', shadow: true },
  gradient: { name: '金色漸層', fill: 'linear-gradient(180deg, #FFF6B0 0%, #FFC21A 55%, #FF8A00 100%)', stroke: { color: '#3A1A00', width: 0.12 }, highlight: '#FFFFFF', shadow: true },
  neon: { name: '霓虹', fill: '#FFFFFF', stroke: { color: '#FF2BD6', width: 0.045 }, glow: '#FF2BD6', highlight: '#7DF9FF' },
  depth: { name: '立體', fill: '#FFFFFF', stroke: { color: '#000000', width: 0.09 }, depth: '#E53935', highlight: '#FFD400' },
  double: { name: '雙層描邊', fill: '#FFFFFF', stroke: { color: '#000000', width: 0.09 }, outer: { color: '#FFD400', width: 0.2 }, highlight: '#FF3B30', shadow: true },
  tag: { name: '黃底標籤', fill: '#111111', box: { color: '#FFD400', radius: 0.22, padX: 0.38, padY: 0.12 }, highlight: '#D7261E', tilt: -2, shadow: true },
  news: { name: '紅底新聞', fill: '#FFFFFF', box: { color: '#D7261E', radius: 0.06, padX: 0.32, padY: 0.1 }, highlight: '#FFE600', shadow: true },
  bubble: { name: '對話框', fill: '#111111', box: { color: '#FFFFFF', radius: 0.55, padX: 0.5, padY: 0.18, tail: true }, highlight: '#E53935', shadow: true },
  hollow: { name: '空心字', fill: 'transparent', stroke: { color: '#FFFFFF', width: 0.05 }, highlight: '#FFD400' },
};

/** 字幕關鍵字（強調字）的強調方式 */
export const EMPHASIS = ['color', 'marker', 'underline', 'pop', 'stroke'] as const;
export type Emphasis = (typeof EMPHASIS)[number];
export const EMPHASIS_NAMES: Record<Emphasis, string> = {
  color: '變色',
  marker: '螢光筆底',
  underline: '底線',
  pop: '放大彈出',
  stroke: '描邊變色',
};

/** 樣式在字外面多佔的寬、高（em，左右或上下合計）：底框留白、描邊。排版估算大小用 */
export function styleExtent(spec: TextStyleSpec): { x: number; y: number } {
  const edge = Math.max(spec.outer?.width ?? 0, spec.stroke?.width ?? 0) + (spec.depth ? 0.12 : 0);
  if (spec.box) return { x: 2 * spec.box.padX, y: 2 * spec.box.padY + (spec.box.tail ? 0.25 : 0) };
  return { x: 2 * edge, y: 2 * edge };
}

/**
 * style.yaml 的 text_styles 疊在內建樣式上：內建的 ID 可以只寫想改的欄位（寫 null 拿掉，例如 stroke: null）；
 * 新的 ID 從白字、沒有描邊和陰影開始，寫什麼就是什麼。
 */
export function mergeTextStyles(custom: Record<string, Partial<TextStyleSpec>> | undefined): Record<string, TextStyleSpec> {
  const out: Record<string, TextStyleSpec> = { ...DEFAULT_TEXT_STYLES };
  for (const [id, spec] of Object.entries(custom ?? {})) {
    if (!/^[\w-]+$/.test(id) || !spec || typeof spec !== 'object') continue;
    const base: TextStyleSpec = out[id] ?? { name: id, fill: '#FFFFFF', highlight: '#FFD400' };
    const merged = { ...base, ...spec, name: spec.name ?? base.name } as Record<string, unknown>;
    for (const [k, v] of Object.entries(merged)) if (v === null) delete merged[k];
    out[id] = merged as unknown as TextStyleSpec;
  }
  return out;
}
