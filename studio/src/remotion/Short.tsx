// 直式短影音的合成元件：影片層（依時間軸排列片段，或一支已剪好的影片）＋ 字幕層。
// 框式版型：背景（模糊放大或純色）＋ 畫面框；推近、轉場、全螢幕疊層都只在框裡，字幕、字卡、爆字用整個畫面。
import type React from 'react';
import { AbsoluteFill, Audio, Img, OffthreadVideo, Sequence, useCurrentFrame, useVideoConfig } from 'remotion';
import { objectPositionPct, xAt } from '../model/reframe.ts';
import { Captions } from './Captions.tsx';
import { BehindText, CaptionsFx } from './CaptionsFx.tsx';
import { CoverTitle } from './Cover.tsx';
import { Camera, Focus, Pops, Texture, TransitionOverlay } from './Effects.tsx';
import { LogoOutro, Outro, Watermark } from './Brand.tsx';
import { Ending, Held } from './Ending.tsx';
import { AudioLayers, dbToGain, VisualLayers } from './Layers.tsx';
import { lookFonts, ownSpecs, useFonts } from './fonts.ts';
import type { ShortProps, VideoSegment, VisualLayer } from './props.ts';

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

/** 只有聲音：和 Short 裡會出聲的東西一樣（主軌、留原音的插入影片、音軌），改用不必解碼畫面的 Audio */
const Sound: React.FC<ShortProps> = ({ video, visuals, audio, mainGainDb, speech, duck, outro }) => (
  <>
    {mainGainDb !== null && video.kind === 'baked' && (!outro || outro.from > 0) && (
      <Sequence durationInFrames={outro ? outro.from : Infinity}>
        <Audio src={video.src} volume={dbToGain(mainGainDb)} />
      </Sequence>
    )}
    {visuals.map((v) =>
      v.kind === 'video' && !v.image && v.gainDb !== undefined ? (
        <Sequence key={v.id} from={v.start} durationInFrames={v.end - v.start}>
          <Audio src={v.src} trimBefore={v.trimBefore} volume={dbToGain(v.gainDb)} />
        </Sequence>
      ) : null,
    )}
    <AudioLayers audio={audio} speech={speech} duck={duck} />
  </>
);

export const Short: React.FC<ShortProps> = (props) => (props.soundOnly ? <Sound {...props} /> : <Picture {...props} />);

const Picture: React.FC<ShortProps> = ({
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
  safeZone,
  titleFonts,
}) => {
  useFonts([...lookFonts(look), ...ownSpecs(captions?.own), ...ownSpecs(titleFonts)]);
  const style: React.CSSProperties = { width: '100%', height: '100%', objectFit: frame || fit === 'fill' ? 'cover' : 'contain' };
  // 主軌原音：null 代表靜音
  const main = mainGainDb === null ? { muted: true } : { volume: dbToGain(mainGainDb) };
  // 有結尾卡：內容（已剪好的影片）只放到結尾卡開始的地方
  const content = (node: React.ReactNode) => (!outro ? node : outro.from > 0 ? <Sequence durationInFrames={outro.from}>{node}</Sequence> : null);
  const footage = (st: React.CSSProperties, sound: { muted?: boolean; volume?: number }) =>
    video.kind === 'none' ? null : video.kind === 'still' ? (
      <Img src={video.src} style={st} />
    ) : video.kind === 'baked' ? (
      content(<OffthreadVideo src={video.src} style={st} {...sound} />)
    ) : (
      video.segments.map((s, i) => {
        const own = s.gainDb && sound.volume !== undefined ? { ...sound, volume: sound.volume * dbToGain(s.gainDb) } : sound;
        return (
        <Sequence key={`${i}-${s.from}`} from={s.from} durationInFrames={s.duration} premountFor={15}>
          {s.reframe ? (
            <ReframedVideo segment={s} style={st} main={own} />
          ) : (
            <OffthreadVideo src={s.src} trimBefore={s.trimBefore} playbackRate={s.playbackRate ?? 1} style={st} {...own} />
          )}
        </Sequence>
        );
      })
    );
  const fx = captions?.fx;
  const camera = (sound: { muted?: boolean; volume?: number }) => (
    <Camera framing={framing} punches={punches} anchorY={effectLook.anchorY} transitions={transitions} beatHits={beatHits}>
      <Focus spans={focus ?? []}>
        {footage(style, sound)}
        {fx?.behind.some((b) => b.mask) && <BehindText fx={fx} own={captions?.own} look={look} zone={safeZone} framing={framing} anchorY={effectLook.anchorY} />}
      </Focus>
    </Camera>
  );
  // 框式版型：全螢幕的影像、動畫（沒有指定位置的）放在框裡，其他（文字、子母畫面）用整個畫面
  const inFrame = (v: VisualLayer) => Boolean(frame) && v.kind !== 'text' && !v.box;
  const bg = frame ? (frame.background === 'blur' ? 'black' : frame.background === 'white' ? '#ffffff' : frame.background === 'black' ? 'black' : frame.background) : 'black';
  /** 影片畫面＋插入畫面（不含字） */
  const stage = (sound: { muted?: boolean; volume?: number }, layers: VisualLayer[]) => (
    <>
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
            {camera(sound)}
            <Texture grain={grain} vignette={vignette} />
            <VisualLayers layers={layers.filter(inFrame)} look={textLook} caption={look} own={titleFonts} />
            <TransitionOverlay transitions={transitions} beatHits={beatHits} color={flashColor} />
          </div>
        </>
      ) : (
        <>
          {camera(sound)}
          <Texture grain={grain} vignette={vignette} />
        </>
      )}
      <VisualLayers layers={layers.filter((v) => !inFrame(v))} look={textLook} caption={look} own={titleFonts} />
    </>
  );
  const ending = outro?.kind === 'act' ? outro.ending : undefined;
  // 片尾接過來時底下停住的那一格：不出聲、不帶字卡
  const last = ending && ending.act !== 'own' ? visuals.filter((v) => v.kind !== 'text' && v.start < outro!.from && v.end >= outro!.from).map((v) => ({ ...v, gainDb: undefined }) as VisualLayer) : [];
  return (
    <AbsoluteFill style={{ background: video.kind === 'none' ? 'transparent' : bg, overflow: 'hidden' }}>
      {stage(main, visuals)}
      {!frame && <TransitionOverlay transitions={transitions} beatHits={beatHits} color={flashColor} />}
      <AudioLayers audio={audio} speech={speech} duck={duck} />
      <Pops pops={pops} look={effectLook} caption={look} own={titleFonts} />
      {captions && (fx ? <CaptionsFx fx={fx} own={captions.own} look={look} zone={safeZone} watermark={watermark} probe={captions.probe} /> : <Captions track={captions} look={look} />)}
      {cover && <CoverTitle title={cover.title} subtitle={cover.subtitle} look={look} spec={cover.spec} shade={cover.shade} />}
      {watermark && content(<Watermark mark={watermark} />)}
      {ending && ending.act !== 'own' && video.kind !== 'none' && <Held from={outro!.from}>{stage({ muted: true }, last)}</Held>}
      {outro && (
        <Sequence from={outro.from} durationInFrames={outro.frames} name="品牌結尾卡">
          {ending ? <Ending ending={ending} look={look} probe={outro.probe} /> : outro.kind === 'logo' && outro.parts ? <LogoOutro outro={outro} look={look} /> : <Outro outro={outro} look={look} />}
        </Sequence>
      )}
    </AbsoluteFill>
  );
};
