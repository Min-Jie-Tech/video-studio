// 多軌道圖層：影像與文字項目（依軌道順序疊放）、音軌混音（淡入淡出、BGM 說話時自動壓低）。
import type React from 'react';
import { useContext } from 'react';
import { Lottie, type LottieAnimationData } from '@remotion/lottie';
import { Audio, Img, interpolate, OffthreadVideo, Sequence, useCurrentFrame, useVideoConfig } from 'remotion';
import { ACTS, cardTurn } from '../model/capfx.ts';
import type { OwnFonts } from '../model/ownfont.ts';
import type { AudioLayer, CaptionLook, TextLook, VisualLayer } from './props.ts';
import { CardFx } from './CardFx.tsx';
import { ExtraSpace, plainLength, StyledBlock, Still } from './Styled.tsx';
import { cardPlace, trailOf } from './capfx/pose.ts';

export const dbToGain = (db: number) => 10 ** (db / 20);

const MASK_RADIUS: Record<string, string> = { none: '0', rounded: '6%', circle: '50%' };

/** 照片：放著不動看起來像當機，慢慢放大一點點 */
const Photo: React.FC<{ src: string; drift: number; frames: number; contain: boolean }> = ({ src, drift, frames, contain }) => {
  const scale = 1 + drift * Math.min(1, useCurrentFrame() / Math.max(1, frames - 1));
  return <Img src={src} style={{ position: 'relative', width: '100%', height: '100%', objectFit: contain ? 'contain' : 'cover', ...(drift && { transform: `scale(${scale})` }) }} />;
};
/** 橫的素材放進直式：後面墊自己的模糊放大 */
const Backdrop: React.FC<{ src: string; image: boolean; trimBefore: number }> = ({ src, image, trimBefore }) => {
  const style: React.CSSProperties = { position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(40px) brightness(0.6)', transform: 'scale(1.15)' };
  return image ? <Img src={src} style={style} /> : <OffthreadVideo src={src} trimBefore={trimBefore} muted style={style} />;
};

// ── 文字範本 ────────────────────────────────────────────────


const TextCard: React.FC<{ layer: Extract<VisualLayer, { kind: 'text' }>; look: TextLook; caption: CaptionLook; own?: OwnFonts | undefined }> = ({ layer: l, look, caption, own }) => {
  const frame = useCurrentFrame();
  const still = useContext(Still);
  const video = useVideoConfig();
  const { fps, width, height } = video;
  const { pos, text, fx } = l;
  const duration = l.end - l.start;
  const { f, size, spec, lineHeight, font, extra, left, right, shot } = cardPlace(l, frame, video, look, caption, own);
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
        top: (l.y ?? look[l.template].y) * height,
        display: 'flex',
        justifyContent: l.template === 'label' ? 'flex-start' : 'center',
      };
  // 疊字檢查：有特效的畫停住的樣子；已經碎掉、燒掉的就沒有了
  if (still && fx && ACTS[fx].fx.ends === 'gone' && frame / fps >= cardTurn(fx, text, duration / fps).at) return null;
  const card = (
    // 編輯台用 data-item 找到畫面上的字卡（點選、拖曳）
    <div
      data-item={l.id}
      style={{
        ...row,
        transform,
        opacity: f.opacity,
        filter: f.blur > 0.002 ? `blur(${(f.blur * size).toFixed(1)}px)` : undefined,
        fontFamily: font,
        fontWeight: caption.fontWeight,
        fontSize: size,
        whiteSpace: 'pre',
        textAlign: 'center',
      }}
    >
      <ExtraSpace.Provider value={extra}>
        <StyledBlock
          text={text}
          spec={spec}
          size={size}
          lineHeight={lineHeight}
          reveal={f.reveal < 1 ? Math.floor(plainLength(text) * f.reveal + 0.999) : undefined}
        />
      </ExtraSpace.Provider>
    </div>
  );
  if (!shot || still) return card;
  return (
    <>
      {/* 字由畫布畫；這裡只留位置給編輯台點選、拖曳 */}
      {frame < duration && <div style={{ opacity: 0 }}>{card}</div>}
      <CardFx {...shot} look={caption} own={own} />
    </>
  );
};

// ── 影像與文字 ──────────────────────────────────────────────

export const VisualLayers: React.FC<{ layers: VisualLayer[]; look: TextLook; caption: CaptionLook; own?: OwnFonts | undefined }> = ({ layers, look, caption, own }) => (
  <>
    {layers.map((l) => {
      const duration = l.end - l.start;
      if (l.kind === 'text') {
        return (
          // 碎片、火星在字收掉之後再飛幾格
          <Sequence key={l.id} from={l.start} durationInFrames={duration + trailOf(l.fx)} name={`文字 ${l.id}`}>
            <TextCard layer={l} look={look} caption={caption} own={own} />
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
            {l.backdrop && <Backdrop src={l.src} image={l.image} trimBefore={l.trimBefore} />}
            {l.image ? (
              <Photo src={l.src} drift={l.drift ?? 0} frames={duration} contain={Boolean(l.backdrop)} />
            ) : (
              <OffthreadVideo
                src={l.src}
                trimBefore={l.trimBefore}
                muted={l.gainDb === undefined}
                volume={l.gainDb === undefined ? 0 : dbToGain(l.gainDb)}
                style={l.backdrop ? { ...media, position: 'relative', objectFit: 'contain' } : media}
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
