// 直式短影音的合成元件：影片層（依時間軸排列片段，或一支已剪好的影片）＋ 字幕層。
// 框式版型：背景（模糊放大或純色）＋ 畫面框；推近、轉場、全螢幕疊層都只在框裡，字幕、字卡、爆字用整個畫面。
import type React from 'react';
import { useEffect, useState } from 'react';
import { AbsoluteFill, continueRender, delayRender, Img, OffthreadVideo, Sequence, staticFile, useCurrentFrame, useVideoConfig } from 'remotion';
import { objectPositionPct, xAt } from '../model/reframe.ts';
import { Captions } from './Captions.tsx';
import { CoverTitle } from './Cover.tsx';
import { Camera, Focus, Pops, Texture, TransitionOverlay } from './Effects.tsx';
import { LogoOutro, Outro, Watermark } from './Brand.tsx';
import { AudioLayers, dbToGain, VisualLayers } from './Layers.tsx';
import type { CaptionLook, ShortProps, VideoSegment, VisualLayer } from './props.ts';

const loadedFonts = new Set<string>();

/** 字型載入完成前先暫停算圖，避免第一格用到替代字型 */
function useCaptionFont(look: CaptionLook) {
  const src = look.fontSrc ?? staticFile('fonts/NotoSansTC-Black.ttf');
  const key = `${look.fontFamily}|${src}`;
  const [handle] = useState(() => (loadedFonts.has(key) ? null : delayRender(`載入字型 ${look.fontFamily}`)));
  useEffect(() => {
    if (handle === null) return;
    const face = new FontFace(look.fontFamily, `url(${src})`, { weight: String(look.fontWeight) });
    face
      .load()
      .then((f) => {
        document.fonts.add(f);
        loadedFonts.add(key);
      })
      .catch((err: unknown) => console.error('字型載入失敗', err))
      .finally(() => continueRender(handle));
  }, [handle, key, look.fontFamily, look.fontWeight, src]);
  useLatinFont(look);
}

/** 品牌的英文字型（只涵蓋拉丁字母、數字、標點，中文字會往後用字幕字型） */
function useLatinFont(look: CaptionLook) {
  const latin = look.latin;
  const src = latin ? (latin.src ?? staticFile(`fonts/${latin.file}`)) : '';
  const key = latin ? `${latin.family}|${src}` : '';
  const [handle] = useState(() => (!latin || loadedFonts.has(key) ? null : delayRender(`載入字型 ${latin.family}`)));
  useEffect(() => {
    if (handle === null || !latin) return;
    const face = new FontFace(latin.family, `url(${src})`, { weight: '200 800', unicodeRange: 'U+0000-024F, U+2000-206F, U+20A0-20CF, U+2100-214F' });
    face
      .load()
      .then((f) => {
        document.fonts.add(f);
        loadedFonts.add(key);
      })
      .catch((err: unknown) => console.error('字型載入失敗', err))
      .finally(() => continueRender(handle));
  }, [handle, key, latin, src]);
}

/** 自動轉直式：每一格依關鍵點算出要看來源的哪一段（object-position） */
const ReframedVideo: React.FC<{ segment: VideoSegment; style: React.CSSProperties; main: { muted?: boolean; volume?: number } }> = ({ segment, style, main }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const rate = segment.playbackRate ?? 1;
  const t = (segment.trimBefore + frame * rate) / fps;
  const pct = objectPositionPct(xAt(segment.reframe!.keys, t), segment.reframe!.visible);
  return (
    <OffthreadVideo src={segment.src} trimBefore={segment.trimBefore} playbackRate={rate} style={{ ...style, objectPosition: `${pct.toFixed(2)}% 50%` }} {...main} />
  );
};

export const Short: React.FC<ShortProps> = ({
  fit,
  video,
  captions,
  look,
  framing,
  punches,
  pops,
  effectLook,
  visuals,
  audio,
  mainGainDb,
  speech,
  duck,
  textLook,
  transitions,
  grain,
  vignette,
  cover,
  frame,
  focus,
  beatHits,
  flashColor,
  watermark,
  outro,
}) => {
  useCaptionFont(look);
  const style: React.CSSProperties = { width: '100%', height: '100%', objectFit: frame || fit === 'fill' ? 'cover' : 'contain' };
  // 主軌原音：null 代表靜音
  const main = mainGainDb === null ? { muted: true } : { volume: dbToGain(mainGainDb) };
  // 有結尾卡：內容（已剪好的影片）只放到結尾卡開始的地方
  const content = (node: React.ReactNode) => (outro ? <Sequence durationInFrames={outro.from}>{node}</Sequence> : node);
  const footage = (st: React.CSSProperties, sound: { muted?: boolean; volume?: number }) =>
    video.kind === 'none' ? null : video.kind === 'still' ? (
      <Img src={video.src} style={st} />
    ) : video.kind === 'baked' ? (
      content(<OffthreadVideo src={video.src} style={st} {...sound} />)
    ) : (
      video.segments.map((s, i) => (
        <Sequence key={`${i}-${s.from}`} from={s.from} durationInFrames={s.duration} premountFor={15}>
          {s.reframe ? (
            <ReframedVideo segment={s} style={st} main={sound} />
          ) : (
            <OffthreadVideo src={s.src} trimBefore={s.trimBefore} playbackRate={s.playbackRate ?? 1} style={st} {...sound} />
          )}
        </Sequence>
      ))
    );
  const camera = (
    <Camera framing={framing} punches={punches} anchorY={effectLook.anchorY} transitions={transitions} beatHits={beatHits}>
      <Focus spans={focus ?? []}>{footage(style, main)}</Focus>
    </Camera>
  );
  // 框式版型：全螢幕的影像、動畫（沒有指定位置的）放在框裡，其他（文字、子母畫面）用整個畫面
  const inFrame = (v: VisualLayer) => Boolean(frame) && v.kind !== 'text' && !v.box;
  const bg = frame ? (frame.background === 'blur' ? 'black' : frame.background === 'white' ? '#ffffff' : frame.background === 'black' ? 'black' : frame.background) : 'black';
  return (
    <AbsoluteFill style={{ background: video.kind === 'none' ? 'transparent' : bg, overflow: 'hidden' }}>
      {frame ? (
        <>
          {frame.background === 'blur' && video.kind !== 'none' && (
            <AbsoluteFill style={{ filter: 'blur(40px) brightness(0.8) saturate(1.3)', transform: 'scale(1.3)' }}>
              {footage({ width: '100%', height: '100%', objectFit: 'cover' }, { muted: true })}
            </AbsoluteFill>
          )}
          <div
            style={{
              position: 'absolute',
              left: frame.x,
              top: frame.y,
              width: frame.w,
              height: frame.h,
              overflow: 'hidden',
              borderRadius: frame.radius,
              boxShadow: frame.background === 'blur' ? '0 20px 60px rgba(0,0,0,0.45)' : undefined,
            }}
          >
            {camera}
            <Texture grain={grain} vignette={vignette} />
            <VisualLayers layers={visuals.filter(inFrame)} look={textLook} caption={look} />
            <TransitionOverlay transitions={transitions} beatHits={beatHits} color={flashColor} />
          </div>
        </>
      ) : (
        <>
          {camera}
          <Texture grain={grain} vignette={vignette} />
        </>
      )}
      <VisualLayers layers={visuals.filter((v) => !inFrame(v))} look={textLook} caption={look} />
      {!frame && <TransitionOverlay transitions={transitions} beatHits={beatHits} color={flashColor} />}
      <AudioLayers audio={audio} speech={speech} duck={duck} />
      <Pops pops={pops} look={effectLook} caption={look} />
      {captions && <Captions track={captions} look={look} />}
      {cover && <CoverTitle title={cover.title} subtitle={cover.subtitle} look={look} spec={cover.spec} shade={cover.shade} />}
      {watermark && content(<Watermark mark={watermark} />)}
      {outro && (
        <Sequence from={outro.from} durationInFrames={outro.frames} name="品牌結尾卡">
          {outro.kind === 'logo' && outro.parts ? <LogoOutro outro={outro} look={look} /> : <Outro outro={outro} look={look} />}
        </Sequence>
      )}
    </AbsoluteFill>
  );
};
