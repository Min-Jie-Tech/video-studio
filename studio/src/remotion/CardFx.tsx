// 開頭大字、字卡、爆字的特效：整個畫面一張透明畫布，碎片才飛得出去。畫法在 capfx/card.ts。
import type React from 'react';
import { useLayoutEffect, useMemo, useRef } from 'react';
import { AbsoluteFill, useVideoConfig } from 'remotion';
import type { OwnFonts } from '../model/ownfont.ts';
import { type CardShot, drawShot } from './capfx/pose.ts';
import { lookFonts, ownSpecs, useFonts } from './fonts.ts';
import type { CaptionLook } from './props.ts';

export const CardFx: React.FC<CardShot & { look: CaptionLook; own?: OwnFonts | undefined }> = ({ look, own, ...shot }) => {
  const video = useVideoConfig();
  const { width, height } = video;
  const { blur } = shot;
  const ref = useRef<HTMLCanvasElement>(null);
  const fonts = useFonts(useMemo(() => [...lookFonts(look), ...ownSpecs(own)], [look, own]));
  // 每一格都是新的物件，內容變了才重畫
  const key = JSON.stringify(shot);
  useLayoutEffect(() => {
    const c = ref.current?.getContext('2d');
    if (!c) return;
    c.clearRect(0, 0, width, height);
    drawShot(c, shot, video);
    // eslint-disable-next-line
  }, [key, video, fonts]);
  return (
    <AbsoluteFill style={{ pointerEvents: 'none' }}>
      <canvas ref={ref} width={width} height={height} style={{ width: '100%', height: '100%', ...(blur > 0.5 && { filter: `blur(${blur.toFixed(1)}px)` }) }} />
    </AbsoluteFill>
  );
};
