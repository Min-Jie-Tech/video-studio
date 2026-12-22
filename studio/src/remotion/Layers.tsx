// 多軌道圖層：影像與文字項目（依軌道順序疊放）、音軌混音（淡入淡出、BGM 說話時自動壓低）。
import type React from 'react';
import { Lottie, type LottieAnimationData } from '@remotion/lottie';
import { Audio, Img, interpolate, OffthreadVideo, Sequence, useCurrentFrame, useVideoConfig } from 'remotion';
import { type AnimSpec, animFrame } from '../model/anim.ts';
import { textWidth } from '../model/captions.ts';
import { styleExtent, type TextStyleSpec } from '../model/textstyle.ts';
import { fontStack, type AudioLayer, type CaptionLook, type TextLook, type VisualLayer } from './props.ts';
import { plainLength, StyledBlock } from './Styled.tsx';
import { TEMPLATE_ANIM, templateSpec } from './styles.ts';

export const dbToGain = (db: number) => 10 ** (db / 20);

const MASK_RADIUS: Record<string, string> = { none: '0', rounded: '6%', circle: '50%' };

// ── 文字範本 ────────────────────────────────────────────────

/** 最長一行的字寬（不含【】） */
const widestLine = (text: string) => Math.max(...text.split('\n').map((l) => textWidth(l.replace(/[【】]/g, ''))));

const TextCard: React.FC<{
  id: string;
  text: string;
  template: keyof TextLook;
  duration: number;
  look: TextLook;
  caption: CaptionLook;
  pos?: { x: number; y: number };
  scale?: number;
  /** 自動排版移開後的中心高度 */
  autoY?: number;
  /** 花字樣式；沒有就用範本原本的樣子 */
  spec?: TextStyleSpec;
  anim?: AnimSpec;
}> = ({ id, text, template, duration, look, caption, pos, scale: sizeScale = 1, autoY, spec: given, anim }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = look[template];
  const spec = given ?? templateSpec(template, look, caption);
  // 常駐標題：左右對稱置中（和字幕一樣），其他範本在安全區內
  const headline = template === 'headline';
  const margin = Math.max(caption.safeLeft, caption.safeRight) * width;
  const left = headline ? margin : caption.safeLeft * width;
  const right = headline ? margin : caption.safeRight * width;
  const available = (width - left - right) * (template === 'label' ? 0.7 : headline ? 0.96 : 0.9);
  const want = t.size * sizeScale;
  // 太長就縮小：字寬加上底框留白、描邊
  const perPx = widestLine(text) * 1.05 + styleExtent(spec).x;
  const size = perPx * want > available ? Math.floor(available / perPx) : want;
  // 只指定部分動畫（例如只改循環）時，其他沿用範本預設
  const f = animFrame({ ...TEMPLATE_ANIM[template], ...anim }, frame, duration, fps);
  const transform = [
    `translate(${pos ? `calc(-50% + ${f.tx * size}px)` : `${f.tx * size}px`}, calc(-50% + ${f.ty * size}px))`,
    `rotate(${(spec.tilt ?? 0) + f.rotate}deg)`,
    `scale(${f.scale})`,
  ].join(' ');
  // 自訂位置：以中心點定位；否則用範本位置（安全區內置中，小標籤靠左）
  const row: React.CSSProperties = pos
    ? { position: 'absolute', left: pos.x * width, top: pos.y * height, display: 'flex' }
    : {
        position: 'absolute',
        left,
        right,
        top: (autoY ?? t.y) * height,
        display: 'flex',
        justifyContent: template === 'label' ? 'flex-start' : 'center',
      };
  return (
    // 編輯台用 data-item 找到畫面上的字卡（點選、拖曳）
    <div
      data-item={id}
      style={{
        ...row,
        transform,
        opacity: f.opacity,
        filter: f.blur > 0.002 ? `blur(${(f.blur * size).toFixed(1)}px)` : undefined,
        fontFamily: fontStack(caption),
        fontWeight: caption.fontWeight,
        fontSize: size,
        whiteSpace: 'pre',
        textAlign: 'center',
      }}
    >
      <StyledBlock
        text={text}
        spec={spec}
        size={size}
        lineHeight={headline ? 1.2 : 1.15}
        reveal={f.reveal < 1 ? Math.floor(plainLength(text) * f.reveal + 0.999) : undefined}
      />
    </div>
  );
};

// ── 影像與文字 ──────────────────────────────────────────────

export const VisualLayers: React.FC<{ layers: VisualLayer[]; look: TextLook; caption: CaptionLook }> = ({ layers, look, caption }) => (
  <>
    {layers.map((l) => {
      const duration = l.end - l.start;
      if (l.kind === 'text') {
        return (
          <Sequence key={l.id} from={l.start} durationInFrames={duration} name={`文字 ${l.id}`}>
            <TextCard
              id={l.id}
              text={l.text}
              template={l.template}
              duration={duration}
              look={look}
              caption={caption}
              pos={l.pos}
              scale={l.scale}
              autoY={l.y}
              spec={l.styleSpec}
              anim={l.anim}
            />
          </Sequence>
        );
      }
      if (l.kind === 'lottie') {
        const b = l.box ?? { x: 0.3, y: 0.3, w: 0.4, h: 0.225 };
        return (
          <Sequence key={l.id} from={l.start} durationInFrames={duration} name={`Lottie ${l.id}`}>
            <div style={{ position: 'absolute', left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%`, opacity: l.opacity ?? 1 }}>
              <Lottie animationData={l.animation as unknown as LottieAnimationData} loop={l.loop} style={{ width: '100%', height: '100%' }} />
            </div>
          </Sequence>
        );
      }
      const box = l.box ?? { x: 0, y: 0, w: 1, h: 1 };
      const media: React.CSSProperties = { width: '100%', height: '100%', objectFit: 'cover' };
      return (
        <Sequence key={l.id} from={l.start} durationInFrames={duration} name={`影像 ${l.id}`} premountFor={15}>
          <div
            style={{
              position: 'absolute',
              left: `${box.x * 100}%`,
              top: `${box.y * 100}%`,
              width: `${box.w * 100}%`,
              height: `${box.h * 100}%`,
              borderRadius: MASK_RADIUS[l.mask ?? 'none'],
              overflow: 'hidden',
              opacity: l.opacity ?? 1,
              mixBlendMode: l.blend && l.blend !== 'normal' ? l.blend : undefined,
              boxShadow: l.box && (!l.blend || l.blend === 'normal') ? '0 12px 40px rgba(0,0,0,0.45)' : undefined,
            }}
          >
            {l.image ? (
              <Img src={l.src} style={media} />
            ) : (
              <OffthreadVideo
                src={l.src}
                trimBefore={l.trimBefore}
                muted={l.gainDb === undefined}
                volume={l.gainDb === undefined ? 0 : dbToGain(l.gainDb)}
                style={media}
              />
            )}
          </div>
        </Sequence>
      );
    })}
  </>
);

// ── 音軌 ────────────────────────────────────────────────────

/** 說話區間附近的壓低程度：說話中 1，前後 ramp 格內漸變到 0 */
export function duckEnvelope(frame: number, speech: readonly [number, number][], ramp: number): number {
  let best = 0;
  for (const [a, b] of speech) {
    if (frame >= a && frame < b) return 1;
    const d = frame < a ? a - frame : frame - b + 1;
    if (d < ramp) best = Math.max(best, 1 - d / ramp);
  }
  return best;
}

export function audioGainAt(layer: AudioLayer, frame: number, speech: readonly [number, number][], duck: { db: number; rampFrames: number }) {
  const fadeIn = layer.fadeIn ? interpolate(frame - layer.start, [0, layer.fadeIn], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 1;
  const fadeOut = layer.fadeOut ? interpolate(layer.end - frame, [0, layer.fadeOut], [0, 1], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' }) : 1;
  const ducked = layer.duck ? duck.db * duckEnvelope(frame, speech, duck.rampFrames) : 0;
  return dbToGain(layer.gainDb + ducked) * fadeIn * fadeOut;
}

export const AudioLayers: React.FC<{
  audio: AudioLayer[];
  speech: [number, number][];
  duck: { db: number; rampFrames: number };
}> = ({ audio, speech, duck }) => (
  <>
    {audio.flatMap((l) => {
      // 循環：依素材長度排成多段接起來，每段都知道自己在時間軸上的位置
      const len = l.loop && l.length ? Math.max(1, l.length - l.trimBefore) : l.end - l.start;
      const parts: { from: number; duration: number }[] = [];
      for (let from = l.start; from < l.end; from += len) parts.push({ from, duration: Math.min(len, l.end - from) });
      return parts.map((part, i) => (
        <Sequence key={`${l.id}-${i}`} from={part.from} durationInFrames={part.duration} name={`音訊 ${l.id}`}>
          <Audio src={l.src} trimBefore={l.trimBefore} volume={(f) => audioGainAt(l, part.from + f, speech, duck)} />
        </Sequence>
      ));
    })}
  </>
);
