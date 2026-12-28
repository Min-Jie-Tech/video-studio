// 審片檢查「字不能重疊」：同一格裡的每個字卡、每行字幕各畫成一個顏色（紅、綠、藍）疊在一起，
// 出現混色的地方就是真的疊到了。只畫字，不畫影片；用的是和輸出同一份合成元件，所以畫出來多大就檢查多大。
import type React from 'react';
import { AbsoluteFill, Freeze, useCurrentFrame } from 'remotion';
import type { CaptionProbe } from '../model/capfx.ts';
import type { ShortProps } from './props.ts';
import { Short } from './Short.tsx';
import { Still } from './Styled.tsx';

/** 畫面上的一樣字：字幕的一頁（或其中一行、單數／雙數字）、字卡、爆字、條列徽章、人後大字、logo */
export type ProbePart = { id: string } & CaptionProbe;
/** 一次檢查：第幾格、最多三樣 */
export type ProbeMoment = { frame: number; parts: ProbePart[] };
export type ProbeProps = { short: ShortProps; moments: ProbeMoment[] };

/** 只留下一樣字 */
function only(p: ShortProps, { id, row, ink }: ProbePart): ShortProps {
  const c = p.captions;
  const probe = { row, ink };
  return {
    ...p,
    video: { kind: 'none' },
    captions: c && {
      ...c,
      pages: c.pages.filter((x) => x.id === id),
      probe,
      // 整頁一起檢查時，留下人後大字的資料，字幕才知道那個字不用再畫一次
      ...(c.fx && {
        fx: {
          ...c.fx,
          pages: c.fx.pages.filter((x) => x.id === id),
          chips: c.fx.chips.filter((x) => x.id === id),
          behind: c.fx.behind.map((b) => (b.token.id === id || !b.mask ? b : { ...b, end: b.token.start })),
        },
      }),
    },
    visuals: p.visuals.filter((v) => v.kind === 'text' && v.id === id),
    pops: p.pops.filter((v) => v.id === id),
    audio: [],
    transitions: [],
    beatHits: [],
    grain: 0,
    vignette: 0,
    ...(p.outro?.ending && { outro: { ...p.outro, probe: id.startsWith('ending:') ? id.slice(7) : 'none' } }),
    // logo 不畫也要留著位置：條列徽章排在它下面，拿掉的話徽章會跳上去，誤報疊到
    ...(p.watermark && { watermark: { ...p.watermark, opacity: id === 'logo' ? 1 : 0 } }),
  } as ShortProps;
}

const PAINT = ['1 0 0', '0 1 0', '0 0 1'].map((x) => x.split(' '));

export const Probe: React.FC<ProbeProps> = ({ short, moments }) => {
  const m = moments[useCurrentFrame()];
  if (!m) return null;
  return (
    <AbsoluteFill style={{ background: 'black', isolation: 'isolate' }}>
      <svg width="0" height="0" style={{ position: 'absolute' }}>
        {/* 變成單色；透明度不到八成的（陰影、淡入淡出）不算 */}
        {PAINT.flatMap((k, i) =>
          // seen：黑色的描邊不算，只留白色（看得到的筆畫）
          (['probe', 'seen'] as const).map((kind) => (
            <filter key={`${kind}${i}`} id={`${kind}${i}`} x="0" y="0" width="100%" height="100%" colorInterpolationFilters="sRGB">
              <feColorMatrix type="matrix" values={`0 0 0 0 ${k[0]} 0 0 0 0 ${k[1]} 0 0 0 0 ${k[2]} ${kind === 'seen' ? '25 0 0 0' : '0 0 0 25'} -19.5`} />
            </filter>
          )),
        )}
      </svg>
      {m.parts.map((part, i) => (
        <AbsoluteFill key={i} style={{ filter: `url(#${part.ink === 'seen' ? 'seen' : 'probe'}${i})`, mixBlendMode: 'screen' }}>
          <Freeze frame={m.frame}>
            <Still.Provider value={true}>
              <Short {...only(short, part)} />
            </Still.Provider>
          </Freeze>
        </AbsoluteFill>
      ))}
    </AbsoluteFill>
  );
};
