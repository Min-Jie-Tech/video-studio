// 文字動畫：進場、出場、停留時的循環動作。每一格算出透明度、位移、縮放、旋轉、模糊，以及打字機顯示到第幾個字。
// 純函式（不依賴 Remotion），合成元件和測試共用。位移用 em（跟著字級）。

export const ANIM_IN = ['pop', 'zoom', 'fade', 'blur', 'from_bottom', 'from_left', 'from_right', 'drop', 'typewriter', 'none'] as const;
export const ANIM_OUT = ['fade', 'shrink', 'slide_down', 'zoom_out', 'none'] as const;
export const ANIM_LOOP = ['none', 'breathe', 'wiggle', 'float'] as const;
export type AnimIn = (typeof ANIM_IN)[number];
export type AnimOut = (typeof ANIM_OUT)[number];
export type AnimLoop = (typeof ANIM_LOOP)[number];

export const ANIM_NAMES: Record<AnimIn | AnimOut | AnimLoop, string> = {
  pop: '彈入',
  zoom: '縮放衝擊',
  fade: '淡入／淡出',
  blur: '模糊淡入',
  from_bottom: '從下滑入',
  from_left: '從左滑入',
  from_right: '從右滑入',
  drop: '掉落彈跳',
  typewriter: '打字機',
  none: '無',
  shrink: '縮小消失',
  slide_down: '往下滑出',
  zoom_out: '放大消失',
  breathe: '呼吸',
  wiggle: '晃動',
  float: '上下飄',
};

export interface AnimSpec {
  in?: AnimIn;
  out?: AnimOut;
  loop?: AnimLoop;
}

/** 給 Claude 看的動畫描述 */
export function animText(a: AnimSpec): string {
  return [a.in && `進場${ANIM_NAMES[a.in]}`, a.out && `出場${ANIM_NAMES[a.out]}`, a.loop && a.loop !== 'none' && `循環${ANIM_NAMES[a.loop]}`].filter(Boolean).join('、');
}

export interface AnimFrame {
  opacity: number;
  /** 位移（em） */
  tx: number;
  ty: number;
  scale: number;
  /** 旋轉（度） */
  rotate: number;
  /** 模糊（em） */
  blur: number;
  /** 打字機：顯示前幾成的字（0–1） */
  reveal: number;
}

const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;
const easeInCubic = (t: number) => t ** 3;
/** 稍微超過再回來（彈性） */
const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * (t - 1) ** 3 + c1 * (t - 1) ** 2;
};
const easeOutBounce = (t: number) => {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) return n * t * t;
  if (t < 2 / d) return n * (t -= 1.5 / d) * t + 0.75;
  if (t < 2.5 / d) return n * (t -= 2.25 / d) * t + 0.9375;
  return n * (t -= 2.625 / d) * t + 0.984375;
};

/** 影片第 0 格就在的字，進場從這裡開始：已經快到定位，只剩最後一下 */
const OPENING_FROM = 0.6;

/**
 * 某一格（從項目開始算）的動畫狀態；duration 是項目總格數。
 * opening：影片第 0 格就在的字。第一格常被拿去當封面，進場不能從看不見開始（打字機例外，本來就是一個字一個字出來）
 */
export function animFrame(spec: AnimSpec, frame: number, duration: number, fps: number, opening = false): AnimFrame {
  const f: AnimFrame = { opacity: 1, tx: 0, ty: 0, scale: 1, rotate: 0, blur: 0, reveal: 1 };
  const inLen = Math.max(1, Math.round((spec.in === 'typewriter' ? 0.8 : spec.in === 'drop' ? 0.5 : 0.35) * fps));
  const outLen = Math.max(1, Math.round(0.25 * fps));
  const p = clamp01(frame / inLen);
  const tIn = opening && spec.in !== 'typewriter' ? OPENING_FROM + (1 - OPENING_FROM) * p : p;
  const tOut = clamp01((duration - frame) / outLen);

  switch (spec.in ?? 'none') {
    case 'pop':
      f.scale *= 0.6 + 0.4 * easeOutBack(tIn);
      f.opacity *= clamp01(tIn * 2.5);
      break;
    case 'zoom':
      f.scale *= 1.8 - 0.8 * easeOutCubic(tIn);
      f.opacity *= clamp01(tIn * 2);
      break;
    case 'fade':
      f.opacity *= tIn;
      break;
    case 'blur':
      f.blur += 0.25 * (1 - easeOutCubic(tIn));
      f.scale *= 1.06 - 0.06 * easeOutCubic(tIn);
      f.opacity *= tIn;
      break;
    case 'from_bottom':
      f.ty += 0.7 * (1 - easeOutCubic(tIn));
      f.opacity *= clamp01(tIn * 2);
      break;
    case 'from_left':
      f.tx -= 1.2 * (1 - easeOutCubic(tIn));
      f.opacity *= clamp01(tIn * 2);
      break;
    case 'from_right':
      f.tx += 1.2 * (1 - easeOutCubic(tIn));
      f.opacity *= clamp01(tIn * 2);
      break;
    case 'drop':
      f.ty -= 1.6 * (1 - easeOutBounce(tIn));
      f.opacity *= clamp01(tIn * 4);
      break;
    case 'typewriter':
      f.reveal = tIn;
      break;
    case 'none':
      break;
  }

  if (opening) {
    f.opacity = 1;
    f.blur = 0;
  }

  switch (spec.out ?? 'fade') {
    case 'fade':
      f.opacity *= tOut;
      break;
    case 'shrink':
      f.scale *= 0.55 + 0.45 * easeOutCubic(tOut);
      f.opacity *= tOut;
      break;
    case 'slide_down':
      f.ty += 0.7 * (1 - easeOutCubic(tOut));
      f.opacity *= tOut;
      break;
    case 'zoom_out':
      f.scale *= 1 + 0.6 * easeInCubic(1 - tOut);
      f.opacity *= tOut;
      break;
    case 'none':
      break;
  }

  // 停留時的循環動作（進場、出場時淡入淡出強度）
  const settle = Math.min(tIn, tOut);
  const t = frame / fps;
  switch (spec.loop ?? 'none') {
    case 'breathe':
      f.scale *= 1 + 0.035 * Math.sin((2 * Math.PI * t) / 1.6) * settle;
      break;
    case 'wiggle':
      f.rotate += 2.5 * Math.sin((2 * Math.PI * t) / 0.9) * settle;
      break;
    case 'float':
      f.ty += 0.08 * Math.sin((2 * Math.PI * t) / 2) * settle;
      break;
    case 'none':
      break;
  }
  return f;
}
