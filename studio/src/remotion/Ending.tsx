// 品牌片尾：整個畫面一張透明畫布，每一格由 ending/engine.ts 重畫；一開始 0.3 秒底下還是最後一格畫面（Short.tsx 的 Held）。
import type React from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AbsoluteFill, continueRender, delayRender, Freeze, getRemotionEnvironment, useCurrentFrame, useVideoConfig } from 'remotion';
import type { EndingPart } from '../model/ending.ts';
import { createEnding, ENTER } from './ending/engine.ts';
import { fontsReady, lookFonts, useFonts } from './fonts.ts';
import type { CaptionLook, EndingProps } from './props.ts';

const images = new Map<string, HTMLImageElement>();

/** 圖都載好才回傳；載不到的就沒有那一張（品檢會擋） */
function useImages(srcs: readonly string[]): Map<string, HTMLImageElement> | null {
  const key = srcs.join('\n');
  const [ready, setReady] = useState(() => srcs.every((s) => images.has(s)));
  useEffect(() => {
    const todo = srcs.filter((s) => !images.has(s));
    if (!todo.length) return setReady(true);
    setReady(false);
    const wait = delayRender('載入片尾的圖');
    let live = true;
    void Promise.all(
      todo.map(
        (src) =>
          new Promise<void>((done) => {
            const i = new Image();
            i.onload = () => {
              images.set(src, i);
              done();
            };
            i.onerror = () => {
              console.error('片尾的圖載入失敗', src);
              done();
            };
            i.src = src;
          }),
      ),
    ).then(() => {
      if (live) setReady(true);
      continueRender(wait);
    });
    return () => {
      live = false;
      continueRender(wait);
    };
    // eslint-disable-next-line
  }, [key]);
  return ready ? images : null;
}

export const Ending: React.FC<{ ending: EndingProps; look: CaptionLook; probe?: EndingPart | undefined }> = ({ ending: e, look, probe }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const ref = useRef<HTMLCanvasElement>(null);
  const specs = useMemo(() => [...lookFonts(look), ...(e.fonts ?? [])], [look, e.fonts]);
  const fonts = useFonts(specs);
  const pics = useImages([e.logo?.dark, e.logo?.light, e.person?.src].filter((x): x is string => Boolean(x)));
  const [wait] = useState(() => delayRender('準備片尾'));
  const draw = useMemo(() => {
    if (!pics) return null;
    const [dark, light, person] = [e.logo?.dark, e.logo?.light, e.person?.src].map((x) => (x ? pics.get(x) : undefined));
    return createEnding({
      width,
      height,
      act: e.act,
      font: e.font,
      colors: e.colors,
      at: e.at,
      family: look.fontFamily,
      ...(look.latin && { latin: look.latin.family }),
      ...(e.say && { say: e.say }),
      ...(e.ask && { ask: e.ask }),
      ...(e.lead && { lead: e.lead }),
      ...(e.code && { code: e.code }),
      ...(dark && light && { logo: { dark, light } }),
      ...(person && e.person && { person: { img: person, box: e.person.box, cut: e.person.cut } }),
    });
  }, [pics, e, look, width, height]);
  useLayoutEffect(() => {
    const ctx = ref.current?.getContext('2d');
    if (!ctx || !draw || !fontsReady(specs)) return;
    ctx.clearRect(0, 0, width, height);
    draw(ctx, frame / fps, probe);
    continueRender(wait);
  }, [draw, frame, fps, width, height, probe, fonts, specs, wait]);
  return (
    <AbsoluteFill>
      <canvas ref={ref} width={width} height={height} style={{ width: '100%', height: '100%' }} />
    </AbsoluteFill>
  );
};

/** 片尾一開始，底下停在最後一格畫面，品牌才是「接過來」而不是黑一下。編輯台提早載入，才不會閃 */
export const Held: React.FC<{ from: number; children: React.ReactNode }> = ({ from, children }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const early = getRemotionEnvironment().isRendering ? 0 : fps;
  if (frame < from - early || frame > from + Math.ceil(ENTER * fps) + 1) return null;
  return (
    <AbsoluteFill style={{ opacity: frame < from ? 0 : 1 }}>
      <Freeze frame={Math.max(0, from - 1)}>{children}</Freeze>
    </AbsoluteFill>
  );
};
