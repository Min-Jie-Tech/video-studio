// 畫面特效：鏡頭（跳剪交替推近、爆字推近、切點轉場）、閃白黑場、底片顆粒與暗角、爆字大字。
import { beatEnvelope } from '../model/beats.ts';
import { type FocusSpan, focusAt } from '../model/focus.ts';
import type React from 'react';
import { AbsoluteFill, Easing, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { textWidth } from '../model/captions.ts';
import { styleExtent } from '../model/textstyle.ts';
import { fontStack, type CaptionLook, type EffectLook, type FramingSpan, type PopText, type Punch, type ShortProps } from './props.ts';
import { StyledBlock } from './Styled.tsx';
import { popSpec } from './styles.ts';

/** 推近曲線：4 格快速推進、最後 8 格慢慢拉回 */
function punchAt(frame: number, p: Punch): number {
  if (frame < p.start || frame >= p.end) return 0;
  const rise = interpolate(frame - p.start, [0, 4], [0, 1], { extrapolateRight: 'clamp', easing: Easing.out(Easing.cubic) });
  const fall = interpolate(p.end - frame, [0, 8], [0, 1], { extrapolateRight: 'clamp', easing: Easing.inOut(Easing.cubic) });
  return p.amount * Math.min(rise, fall);
}

type Trans = ShortProps['transitions'][number];

/** 轉場強度：切點那一格最強（1），前後各 frames/2 格內漸弱到 0 */
function transitionStrength(frame: number, t: Trans): { k: number; before: boolean } | null {
  const half = t.frames / 2;
  const d = frame - t.at;
  if (d < -half || d >= half) return null;
  return { k: 1 - Math.abs(d + 0.5) / half, before: d < 0 };
}

/** 影片層外面包一層鏡頭：跳剪處瞬間換縮放（藏住跳接）、爆字時推近、切點轉場（推近模糊、甩鏡、震動） */
type BeatHit = NonNullable<ShortProps['beatHits']>[number];

export const Camera: React.FC<{
  framing: FramingSpan[];
  punches: Punch[];
  anchorY: number;
  transitions: Trans[];
  /** 卡點：拍點上推近彈一下、震動 */
  beatHits?: BeatHit[];
  children: React.ReactNode;
}> = ({ framing, punches, anchorY, transitions, beatHits = [], children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const base = framing.find((f) => frame >= f.from && frame < f.from + f.duration)?.scale ?? 1;
  const punch = punches.reduce((m, p) => Math.max(m, punchAt(frame, p)), 0);
  let scale = base * (1 + punch);
  let x = 0;
  let y = 0;
  let blur = 0;
  for (const h of beatHits) {
    if (h.kind === 'flash' || frame < h.frame || frame > h.frame + fps * 0.4) continue;
    const k = beatEnvelope(frame, h.frame, fps) * h.amount;
    if (h.kind === 'pulse') scale *= 1 + k;
    else {
      // 震動：左右上下晃，同時放大一點避免露出黑邊
      x += Math.sin(frame * 9.1) * 2.2 * k;
      y += Math.cos(frame * 7.7) * 1.4 * k;
      scale *= 1 + 0.045 * k;
    }
  }
  for (const t of transitions) {
    const s = transitionStrength(frame, t);
    if (!s) continue;
    const k = Math.max(0, s.k);
    if (t.type === 'zoom') {
      scale *= 1 + 0.35 * k;
      blur = Math.max(blur, 14 * k);
    } else if (t.type === 'whip') {
      // 切點前往左甩出，切點後從右邊甩進來；同時放大，避免露出黑邊
      x = (s.before ? -1 : 1) * 26 * k;
      scale *= 1 + 0.55 * k;
      blur = Math.max(blur, 28 * k);
    } else if (t.type === 'shake') {
      x = Math.sin(frame * 7.3) * 3.5 * k;
      y = Math.cos(frame * 5.1) * 2.2 * k;
    }
  }
  return (
    <AbsoluteFill
      style={{
        transform: `translate(${x}%, ${y}%) scale(${scale})`,
        transformOrigin: `50% ${anchorY * 100}%`,
        filter: blur > 0.3 ? `blur(${blur.toFixed(1)}px)` : undefined,
      }}
    >
      {children}
    </AbsoluteFill>
  );
};

/** 閃白、黑場：蓋在畫面上（字幕之下） */
export const TransitionOverlay: React.FC<{ transitions: Trans[]; beatHits?: BeatHit[]; color?: string }> = ({ transitions, beatHits = [], color = 'white' }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  let white = 0;
  let black = 0;
  // 卡點閃白：打在拍上那一格最亮，很快退掉
  for (const h of beatHits) {
    if (h.kind === 'flash' && frame >= h.frame && frame <= h.frame + fps * 0.4) white = Math.max(white, (beatEnvelope(frame, h.frame, fps) * h.amount) / 0.9);
  }
  for (const t of transitions) {
    const s = transitionStrength(frame, t);
    if (!s) continue;
    if (t.type === 'flash') white = Math.max(white, Math.max(0, s.k) ** 1.5);
    if (t.type === 'fade') black = Math.max(black, Math.max(0, s.k));
  }
  if (!white && !black) return null;
  return (
    <>
      {black > 0 && <AbsoluteFill style={{ backgroundColor: 'black', opacity: black }} />}
      {white > 0 && <AbsoluteFill style={{ backgroundColor: color, opacity: white * 0.9 }} />}
    </>
  );
};

/** 底片顆粒（每格換一組雜訊）與暗角 */
export const Texture: React.FC<{ grain: number; vignette: number }> = ({ grain, vignette }) => {
  const frame = useCurrentFrame();
  return (
    <>
      {grain > 0 && (
        <AbsoluteFill style={{ mixBlendMode: 'overlay', opacity: 0.18 + grain * 0.4 }}>
          <svg width="100%" height="100%" xmlns="http://www.w3.org/2000/svg">
            <filter id={`grain-${frame % 24}`}>
              <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves={2} seed={frame % 24} stitchTiles="stitch" />
              <feColorMatrix type="saturate" values="0" />
            </filter>
            <rect width="100%" height="100%" filter={`url(#grain-${frame % 24})`} />
          </svg>
        </AbsoluteFill>
      )}
      {vignette > 0 && (
        <AbsoluteFill style={{ background: `radial-gradient(ellipse at 50% 45%, rgba(0,0,0,0) 50%, rgba(0,0,0,${(0.85 * vignette).toFixed(2)}) 100%)` }} />
      )}
    </>
  );
};

/** 區域放大：推近到指定區域再拉回。結構固定（不放大時也包著），影片不會因為切換而重新載入 */
export const Focus: React.FC<{ spans: FocusSpan[]; children: React.ReactNode }> = ({ spans, children }) => {
  const frame = useCurrentFrame();
  const f = focusAt(frame, spans);
  return (
    <AbsoluteFill style={{ transform: f.scale === 1 ? undefined : `translate(${f.tx * 100}%, ${f.ty * 100}%) scale(${f.scale})`, transformOrigin: '50% 50%' }}>
      {children}
    </AbsoluteFill>
  );
};

/** 爆字：從小彈到大、帶一點旋轉和震動，結束前縮小淡出 */
export const Pops: React.FC<{ pops: PopText[]; look: EffectLook; caption: CaptionLook }> = ({ pops, look, caption }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const pop = pops.filter((p) => frame >= p.start && frame < p.end).at(-1);
  if (!pop) return null;

  const local = frame - pop.start;
  const left = pop.end - frame;
  const s = spring({ frame: local, fps, config: { damping: 8, stiffness: 170, mass: 0.7 } });
  const scale = interpolate(s, [0, 1], [0.3, 1]) * interpolate(left, [0, 5], [0.85, 1], { extrapolateRight: 'clamp' });
  const opacity = Math.min(
    interpolate(local, [0, 2], [0, 1], { extrapolateRight: 'clamp' }),
    interpolate(left, [0, 5], [0, 1], { extrapolateRight: 'clamp' }),
  );
  const rotate = interpolate(s, [0, 1], [-14, -4]);
  const shake = local < 8 ? Math.sin(local * 2.6) * 10 * (1 - local / 8) : 0;

  // 太長就縮小，保持在安全區內（左右對稱置中）
  const l = Math.max(caption.safeLeft, caption.safeRight) * width;
  const r = l;
  const available = (width - l - r) * 0.92;
  const perPx = textWidth(pop.text.replace(/[【】]/g, '')) * 1.05 + (pop.styleSpec ? styleExtent(pop.styleSpec).x : 0);
  const size = perPx * look.popSize > available ? Math.floor(available / perPx) : look.popSize;
  const spec = pop.styleSpec ?? popSpec(look, size);

  return (
    <div
      style={{
        position: 'absolute',
        left: l,
        right: r,
        top: (pop.y ?? look.popY) * height,
        transform: `translate(${shake}px, -50%) rotate(${rotate}deg) scale(${scale})`,
        opacity,
        display: 'flex',
        justifyContent: 'center',
        fontFamily: fontStack(caption),
        fontWeight: caption.fontWeight,
        fontSize: size,
        whiteSpace: 'pre',
      }}
    >
      <StyledBlock text={pop.text} spec={spec} size={size} lineHeight={1.1} />
    </div>
  );
};
