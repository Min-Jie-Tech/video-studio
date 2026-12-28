// 沒指定花字樣式時，各種文字原本的樣子（由 style.yaml 的顏色、描邊換算成花字樣式），以及字卡範本預設的動畫。
// 純 TypeScript：合成元件、版面估算、編輯台共用。
import type { AnimSpec } from '../model/anim.ts';
import type { TextStyleSpec } from '../model/textstyle.ts';
import type { CaptionLook, EffectLook, TextLook } from './props.ts';

/** 字卡範本預設的進出場動畫 */
export const TEMPLATE_ANIM: Record<keyof TextLook, AnimSpec> = {
  hook: { in: 'pop', out: 'fade' },
  title: { in: 'pop', out: 'fade' },
  label: { in: 'from_left', out: 'fade' },
  subtitle: { in: 'none', out: 'fade' },
  headline: { in: 'pop', out: 'fade' },
};

/** 字卡範本原本的樣子：hook、label 是底框字卡；title、subtitle、headline 是描邊大字 */
export function templateSpec(template: keyof TextLook, look: TextLook, caption: CaptionLook): TextStyleSpec {
  const t = look[template];
  const strokeEm = caption.strokeWidth / caption.size;
  if (template === 'hook' || template === 'label') {
    const bg = template === 'hook' ? look.hook.background : look.label.background;
    return {
      name: template,
      fill: t.color,
      box: { color: bg, radius: 0.28, padX: 0.42, padY: 0.18 },
      highlight: t.highlight,
      shadow: true,
      ...(template === 'hook' && { tilt: -2 }),
    };
  }
  const k = template === 'headline' ? 1.3 : template === 'subtitle' ? 0.7 : 1;
  return { name: template, fill: t.color, stroke: { color: caption.strokeColor, width: strokeEm * k }, highlight: t.highlight, shadow: template === 'headline' };
}

/** 開頭大字是字幕的幾倍：做的時候放 1.35 倍，實際量不能小於 1.3 倍（太長放不下會縮小，要分成兩行） */
export const HOOK_RATIO = { make: 1.35, min: 1.3 };

/** 字卡可以用的左右範圍（畫面比例）；fit 是字最寬可以多寬。合成和版面檢查用同一份 */
export function cardBand(template: keyof TextLook, look: Pick<CaptionLook, 'safeLeft' | 'safeRight' | 'safeEdge'>): { left: number; right: number; fit: number } {
  // 常駐標題：左右對稱置中（和字幕一樣）
  const wide = Math.max(look.safeLeft, look.safeRight);
  if (template === 'headline') return { left: wide, right: wide, fit: (1 - 2 * wide) * 0.96 };
  // 開頭大字在按鈕欄上面，左右都用到安全區的邊
  const edge = Math.max(look.safeLeft, look.safeEdge ?? look.safeRight);
  if (template === 'hook') return { left: edge, right: edge, fit: 1 - 2 * edge };
  return { left: look.safeLeft, right: look.safeRight, fit: (1 - look.safeLeft - look.safeRight) * (template === 'label' ? 0.7 : 0.9) };
}

/** 字幕原本的樣子（描邊依實際字級換算，和以前的像素寬度一致） */
export function captionSpec(look: CaptionLook, size: number): TextStyleSpec {
  return { name: 'caption', fill: look.color, stroke: { color: look.strokeColor, width: look.strokeWidth / size }, highlight: look.highlightColor };
}

/** 爆字原本的樣子 */
export function popSpec(look: EffectLook, size: number): TextStyleSpec {
  return { name: 'pop', fill: look.popColor, stroke: { color: look.popStrokeColor, width: look.popStrokeWidth / size }, highlight: look.popColor, shadow: true };
}
