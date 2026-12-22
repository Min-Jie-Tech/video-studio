// 顏色對比（WCAG）：字和底色的亮度比。大字（字幕、字卡）3 以上可讀、4.5 以上清楚。純函式。

/** #RGB、#RRGGBB、rgb()/rgba()、linear-gradient(...)（取第一個顏色）→ [r, g, b, a]；看不懂回傳 null */
export function parseColor(input: string): [number, number, number, number] | null {
  const s = input.trim();
  const grad = /gradient\(/.test(s) ? /#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/.exec(s)?.[0] : s;
  if (!grad) return null;
  const hex = /^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.exec(grad);
  if (hex) {
    const h = hex[1]!.length === 3 ? [...hex[1]!].map((c) => c + c).join('') : hex[1]!;
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1];
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)$/.exec(grad);
  if (rgb) return [Number(rgb[1]), Number(rgb[2]), Number(rgb[3]), rgb[4] === undefined ? 1 : Number(rgb[4])];
  if (grad === 'white') return [255, 255, 255, 1];
  if (grad === 'black') return [0, 0, 0, 1];
  return null;
}

function luminance([r, g, b]: [number, number, number, number]): number {
  const f = (c: number) => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
}

/** 對比（1–21）；半透明的前景色先疊在背景上；看不懂的顏色回傳 null */
export function contrast(fg: string, bg: string): number | null {
  const a = parseColor(fg);
  const b = parseColor(bg);
  if (!a || !b) return null;
  const mixed: [number, number, number, number] = [0, 1, 2].map((i) => a[i]! * a[3] + b[i]! * (1 - a[3])) as [number, number, number, number];
  const [hi, lo] = [luminance(mixed), luminance(b)].sort((x, y) => y - x) as [number, number];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 10) / 10;
}

/** 只需要花字樣式裡和可讀性有關的欄位 */
interface Readable {
  fill: string;
  stroke?: { color: string; width: number };
  outer?: { color: string; width: number };
  box?: { color: string };
  highlight: string;
  highlightText?: string;
}

/** 大字的最低對比（WCAG 大字標準） */
export const MIN_CONTRAST = 3;

/**
 * 文字在這個背景上看不看得清楚：background 是 'video'（壓在影片上，顏色不固定）或背景色。
 * fills：要檢查的字色（一般字、【】強調字）。回傳問題說明，沒問題回傳 null。
 */
export function readability(spec: Readable, background: string, opts: { highlight?: boolean; marker?: boolean } = {}): string | null {
  const fills = [spec.fill, ...(opts.highlight && !opts.marker ? [spec.highlight] : [])].filter((f) => f !== 'transparent');
  const fmt = (v: number) => v.toFixed(1);
  if (opts.marker) {
    const c = contrast(spec.highlightText ?? '#111111', spec.highlight);
    if (c !== null && c < MIN_CONTRAST) return `螢光筆底和上面的字對比只有 ${fmt(c)}`;
  }
  if (spec.box) {
    for (const f of fills) {
      const c = contrast(f, spec.box.color);
      if (c !== null && c < MIN_CONTRAST) return `字和底框對比只有 ${fmt(c)}`;
    }
    return null;
  }
  const edge = spec.outer ?? spec.stroke;
  const outlined = Boolean(edge && edge.width >= 0.04);
  if (background === 'video') {
    if (!outlined) return '字直接壓在影片上、沒有描邊或底框，畫面亮或花的地方會看不清楚';
    for (const f of fills) {
      const c = contrast(f, spec.stroke?.color ?? edge!.color);
      if (c !== null && c < MIN_CONTRAST) return `字和描邊對比只有 ${fmt(c)}，壓在影片上會糊在一起`;
    }
    return null;
  }
  for (const f of fills) {
    const c = contrast(f, background);
    if (c === null || c >= MIN_CONTRAST) continue;
    // 有夠粗的描邊、而且描邊和背景、字和描邊都分得開：還是看得清楚
    const viaEdge = outlined && (contrast(edge!.color, background) ?? 0) >= MIN_CONTRAST && (contrast(f, spec.stroke?.color ?? edge!.color) ?? 0) >= MIN_CONTRAST;
    if (!viaEdge) return `字和背景（${background}）對比只有 ${fmt(c)}`;
  }
  return null;
}
