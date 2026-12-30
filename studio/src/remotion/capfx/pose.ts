// 開頭大字、字卡、爆字這一格多大、擺在哪裡、怎麼進出場。電腦的 React 元件（Layers.tsx、Effects.tsx）和手機的畫布用同一份，位置才會一樣。
import { interpolate, spring } from 'remotion';
import { type AnimFrame, animFrame, type AnimSpec } from '../../model/anim.ts';
import { ACTS, TRAIL, type WordFxAct } from '../../model/capfx.ts';
import { type OwnFonts, ownPad, ownStack } from '../../model/ownfont.ts';
import { blockSpan, fitSize } from '../../model/textmetrics.ts';
import type { TextStyleSpec } from '../../model/textstyle.ts';
import { type CaptionLook, type EffectLook, fontStack, type PopText, type ShortProps, type TextLook, type VisualLayer } from '../props.ts';
import { cardBand, popSpec, TEMPLATE_ANIM, templateSpec } from '../styles.ts';
import { type CardPose, type CardText, drawCard } from './card.ts';

export interface Size { width: number; height: number; fps: number }
/** 有特效的字這一格要畫的 */
export interface CardShot {
  card: CardText;
  act: WordFxAct;
  pose: CardPose;
  /** 模糊進出場（px） */
  blur: number;
  /** 出現之後第幾格、總共幾格 */
  frame: number;
  duration: number;
  keep?: number[][] | undefined;
}
type Card = Extract<VisualLayer, { kind: 'text' }>;

/** 特效自己有進場（砸下來、流進來）、自己會不見的，就不再疊原本的進出場 */
const fxAnim = (fx: WordFxAct, given: AnimSpec['in']): AnimSpec => ({
  ...((fx === 'impact' || fx === 'metal') ? { in: 'none' as const } : given === 'typewriter' ? { in: 'fade' as const } : {}),
  ...(ACTS[fx].fx.ends === 'gone' && { out: 'none' as const }),
});
/** 收掉之後再畫幾格：碎片、火星飛完 */
export const trailOf = (fx: WordFxAct | undefined) => (fx && ACTS[fx].fx.ends === 'gone' ? TRAIL : 0);

export interface CardPlace { f: AnimFrame; size: number; spec: TextStyleSpec; lineHeight: number; font: string; extra: number; left: number; right: number; shot?: CardShot }

/** 開頭大字、字卡。frame 是出現之後第幾格 */
export function cardPlace(l: Card, frame: number, { width, height, fps }: Size, look: TextLook, caption: CaptionLook, own: OwnFonts | undefined): CardPlace {
  const t = look[l.template], duration = l.end - l.start;
  const spec = l.styleSpec ?? templateSpec(l.template, look, caption);
  const band = cardBand(l.template, caption);
  const [left, right] = [band.left * width, band.right * width];
  // 太長就縮小：字寬加上底框留白、描邊
  const size = fitSize(t.size * (l.scale ?? 1), band.fit * width, () => blockSpan(l.text, spec, l.wide));
  // 只指定部分動畫（例如只改循環）時，其他沿用範本預設
  const f = animFrame({ ...TEMPLATE_ANIM[l.template], ...l.anim, ...(l.fx && fxAnim(l.fx, l.anim?.in)) }, frame, duration, fps, l.start === 0);
  const [font, extra] = [ownStack(own, 'main', fontStack(caption)), ownPad(own, 'main')];
  const lineHeight = l.template === 'headline' ? 1.2 : 1.15;
  const place = { f, size, spec, lineHeight, font, extra, left, right };
  if (!l.fx) return place;
  // 自訂位置以中心點定位；否則用範本位置（安全區內置中，小標籤靠左）
  const ox = l.pos ? l.pos.x * width : (left + width - right) / 2;
  const edge = !l.pos && l.template === 'label';
  return {
    ...place,
    shot: {
      card: { text: l.text, spec, size, lineHeight, font, weight: caption.fontWeight, extra },
      act: l.fx,
      pose: {
        x: edge ? left : ox, y: (l.pos ? l.pos.y : (l.y ?? t.y)) * height, ox, ...(edge && { left: true }),
        tilt: spec.tilt ?? 0, rotate: f.rotate, tx: f.tx * size, ty: f.ty * size, scale: f.scale, opacity: frame < duration ? f.opacity : 1,
      },
      blur: f.blur * size,
      frame,
      duration,
      keep: l.keep,
    },
  };
}

export interface PopPlace { size: number; spec: TextStyleSpec; font: string; extra: number; side: number; top: number; rotate: number; shake: number; scale: number; opacity: number; shot?: CardShot }

/** 爆字。frame 是出現之後第幾格 */
export function popPlace(pop: PopText, frame: number, { width, height, fps }: Size, look: EffectLook, caption: CaptionLook, own: OwnFonts | undefined): PopPlace {
  const { fx } = pop, duration = pop.end - pop.start;
  // 特效自己會不見的，不用再縮小淡出；砸下來、流進來的，不用再彈進來
  const left = trailOf(fx) ? 999 : duration - frame;
  const enters = fx === 'impact' || fx === 'metal';
  const s = enters ? 1 : spring({ frame, fps, config: { damping: 8, stiffness: 170, mass: 0.7 } });
  const scale = interpolate(s, [0, 1], [0.3, 1]) * interpolate(left, [0, 5], [0.85, 1], { extrapolateRight: 'clamp' });
  const opacity = Math.min(
    enters ? 1 : interpolate(frame, [0, 2], [0, 1], { extrapolateRight: 'clamp' }),
    interpolate(left, [0, 5], [0, 1], { extrapolateRight: 'clamp' }),
  );
  const rotate = interpolate(s, [0, 1], [-14, -4]);
  const shake = frame < 8 && !enters ? Math.sin(frame * 2.6) * 10 * (1 - frame / 8) : 0;
  // 太長就縮小，保持在安全區內（左右對稱置中）
  const side = Math.max(caption.safeLeft, caption.safeRight) * width;
  const size = fitSize(look.popSize, (width - side * 2) * 0.92, (px) => blockSpan(pop.text, pop.styleSpec ?? popSpec(look, px), pop.wide));
  const spec = pop.styleSpec ?? popSpec(look, size);
  const [font, extra] = [ownStack(own, 'main', fontStack(caption)), ownPad(own, 'main')];
  const top = (pop.y ?? look.popY) * height;
  return {
    size, spec, font, extra, side, top, rotate, shake, scale, opacity,
    ...(fx && {
      shot: {
        card: { text: pop.text, spec, size, lineHeight: 1.1, font, weight: caption.fontWeight, extra },
        act: fx,
        pose: { x: width / 2, y: top, ox: width / 2, tilt: -4, rotate: rotate + 4, tx: shake, ty: 0, scale, opacity },
        blur: 0,
        frame,
        duration,
        keep: pop.keep,
      },
    }),
  };
}

/** 這一格要畫哪幾個爆字：同時只有一個；上一個收掉之後碎片再飛幾格，畫在後面 */
export function popsAt(pops: readonly PopText[], frame: number): PopText[] {
  const pop = pops.filter((p) => frame >= p.start && frame < p.end).at(-1);
  const gone = pops.filter((p) => p !== pop && frame >= p.end && frame < p.end + trailOf(p.fx)).at(-1);
  return [...(gone ? [gone] : []), ...(pop ? [pop] : [])];
}

/** 這一格有特效的大字、字卡、爆字，照疊放的順序（手機的畫布用；電腦由 React 元件一個一個畫） */
export function shotsAt(p: Pick<ShortProps, 'visuals' | 'pops' | 'textLook' | 'effectLook' | 'look' | 'titleFonts' | 'width' | 'height' | 'fps'>, frame: number): CardShot[] {
  const cards = p.visuals.flatMap((v) => (v.kind === 'text' && v.fx && frame >= v.start && frame < v.end + trailOf(v.fx) ? [cardPlace(v, frame - v.start, p, p.textLook, p.look, p.titleFonts).shot!] : []));
  return [...cards, ...popsAt(p.pops, frame).flatMap((x) => (x.fx ? [popPlace(x, frame - x.start, p, p.effectLook, p.look, p.titleFonts).shot!] : []))];
}

/** 畫這一格（模糊另外處理：電腦用 CSS、手機用畫布補丁） */
export function drawShot(c: CanvasRenderingContext2D, s: CardShot, { width, height, fps }: Size) {
  drawCard(c, s.card, s.act, s.pose, s.frame / fps, s.duration / fps, fps, (s.keep ?? []).map(([x, y, w, h, face]) => [x! * width, y! * height, w! * width, h! * height, face ?? 0]));
}
