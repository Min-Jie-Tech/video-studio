// 字幕「隨內容變化」：整個畫面一張透明畫布，每一格由 capfx/engine.ts 重畫。
import type React from 'react';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { AbsoluteFill, continueRender, delayRender, useCurrentFrame, useVideoConfig } from 'remotion';
import type { CaptionProbe } from '../model/capfx.ts';
import type { FxTrack } from '../model/captions.ts';
import type { OwnFonts } from '../model/ownfont.ts';
import { drawBehind, drawCaptions, type FxScene } from './capfx/engine.ts';
import { lookFonts, ownSpecs, useFonts } from './fonts.ts';
import type { CaptionLook, FramingSpan, ShortProps } from './props.ts';

const FULL = { width: '100%', height: '100%' } as const;

function useScene(fx: FxTrack, own: OwnFonts | undefined, look: CaptionLook, zone: ShortProps['safeZone'], mark: ShortProps['watermark']): FxScene {
  const { width, height } = useVideoConfig();
  return useMemo(() => {
    const margin = Math.max(look.safeLeft, look.safeRight);
    const top = (zone?.top ?? 0.15) * height;
    // 角落 logo 在左上時，條列徽章放它下面
    const logo = mark && mark.x < 0.5 ? (mark.y * height + mark.width * width * 0.9) : 0;
    return {
      width,
      height,
      tone: fx.tone,
      colors: fx.colors,
      size: fx.size,
      y: look.positionY * height,
      maxWidth: (1 - 2 * margin) * width,
      ...(fx.maxHeight && { maxHeight: fx.maxHeight }),
      ...(fx.cursor === false && { cursor: false }),
      safe: { top, bottom: (1 - (zone?.bottom ?? 0.17)) * height, left: Math.max(look.safeLeft, 0.05) * width },
      chipTop: Math.max(top + 12, logo + 12),
      family: look.fontFamily,
      ...(look.latin && { latin: look.latin.family }),
      ...(own && { own }),
    };
  }, [fx, own, look, zone, mark, width, height]);
}

export const CaptionsFx: React.FC<{ fx: FxTrack; own?: OwnFonts | undefined; look: CaptionLook; zone: ShortProps['safeZone']; watermark: ShortProps['watermark']; probe?: CaptionProbe | undefined }> = ({ fx, own, look, zone, watermark, probe }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const ref = useRef<HTMLCanvasElement>(null);
  const fonts = useFonts(useMemo(() => [...lookFonts(look), ...fx.fonts, ...ownSpecs(own)], [look, fx.fonts, own]));
  const scene = useScene(fx, own, look, zone, watermark);
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);
    drawCaptions(ctx, probe ? { ...scene, probe } : scene, fx, frame, fps);
  }, [frame, fps, fx, scene, width, height, fonts, probe]);
  return (
    <AbsoluteFill>
      <canvas ref={ref} width={width} height={height} style={FULL} />
    </AbsoluteFill>
  );
};

/** 人後大字：放在鏡頭裡、影片上面；遮罩一格一張 PNG */
export const BehindText: React.FC<{ fx: FxTrack; own?: OwnFonts | undefined; look: CaptionLook; zone: ShortProps['safeZone']; framing: readonly FramingSpan[]; anchorY: number }> = ({ fx, own, look, zone, framing, anchorY }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const ref = useRef<HTMLCanvasElement>(null);
  const fonts = useFonts(useMemo(() => [...lookFonts(look), ...fx.fonts, ...ownSpecs(own)], [look, fx.fonts, own]));
  const scene = useScene(fx, own, look, zone, undefined);
  const hit = fx.behind.find((b) => b.mask && frame >= b.token.start && frame < b.end);
  const shot = framing.find((f) => frame >= f.from && frame < f.from + f.duration);
  const [zoom, anchorX] = [shot?.scale ?? 1, shot?.x ?? 0.5];
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx || !hit?.mask) return;
    const i = Math.min(hit.mask.count, Math.max(1, frame - hit.mask.first + 1));
    const wait = delayRender('載入去背遮罩');
    const img = new Image();
    let live = true;
    img.onload = () => {
      if (live) {
        ctx.clearRect(0, 0, width, height);
        drawBehind(ctx, scene, hit, img, frame, fps, zoom, anchorX, anchorY);
      }
      continueRender(wait);
    };
    img.onerror = () => continueRender(wait);
    img.src = `${hit.mask.base}/${String(i).padStart(5, '0')}.png`;
    return () => {
      live = false;
      continueRender(wait);
    };
  }, [hit, frame, fps, scene, width, height, zoom, anchorX, anchorY, fonts]);
  if (!hit) return null;
  return (
    <AbsoluteFill>
      <canvas ref={ref} width={width} height={height} style={FULL} />
    </AbsoluteFill>
  );
};
