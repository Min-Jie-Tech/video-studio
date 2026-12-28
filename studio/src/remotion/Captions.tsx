// 字幕層：逐字彈跳（word_pop）、卡拉 OK（karaoke）、靜態（static）、大字幕（bold：整句一次彈出、字大、描邊加粗）。
// 可套花字樣式、換強調字的強調方式、每頁加進場動畫。
import type React from 'react';
import { useContext } from 'react';
import { interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { animFrame } from '../model/anim.ts';
import type { CaptionTrack, CaptionWord } from '../model/captions.ts';
import { ownPad, ownStack } from '../model/ownfont.ts';
import { advance, captionSpan, fitSize, growRoom, latinGap } from '../model/textmetrics.ts';
import type { Emphasis, TextStyleSpec } from '../model/textstyle.ts';
import { fontStack, type CaptionLook } from './props.ts';
import { ExtraSpace, InkOnly, Layered, StyledRun, TopLayer } from './Styled.tsx';
import { captionSpec } from './styles.ts';

/** 前後的字也是強調字：螢光筆底、底線接成一整條 */
type Join = { left: boolean; right: boolean };
const NO_JOIN: Join = { left: false, right: false };

/** 一個字：依強調方式畫強調字（變色、螢光筆底、底線、放大彈出、描邊變色） */
const WordText: React.FC<{ word: CaptionWord; spec: TextStyleSpec; size: number; emphasis: Emphasis; active?: boolean; text?: string; join?: Join }> = ({
  word,
  spec,
  size,
  emphasis,
  active,
  text = word.text,
  join = NO_JOIN,
}) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const hl = spec.highlight;
  const bare = useContext(InkOnly) !== undefined;
  // 卡拉 OK 正在講的字一律變色
  if (active) return <StyledRun text={text} spec={spec} size={size} fill={hl} />;
  if (!word.highlight) return <StyledRun text={text} spec={spec} size={size} />;
  switch (emphasis) {
    case 'marker': {
      const r = size * 0.12;
      return (
        <span
          style={{
            display: 'inline-block',
            background: bare ? undefined : hl,
            borderRadius: `${join.left ? 0 : r}px ${join.right ? 0 : r}px ${join.right ? 0 : r}px ${join.left ? 0 : r}px`,
            padding: `0 ${join.right ? 0 : size * 0.08}px 0 ${join.left ? 0 : size * 0.08}px`,
            margin: `0 ${join.right ? 0 : size * 0.04}px 0 ${join.left ? 0 : size * 0.04}px`,
            // 接在一起的字之間會有一條細縫，往右多畫一點蓋住
            boxShadow: join.right && !bare ? `${Math.ceil(size * 0.02)}px 0 0 ${hl}` : undefined,
          }}
        >
          <StyledRun text={text} spec={{ ...spec, fill: spec.highlightText ?? '#111111', stroke: undefined, outer: undefined, glow: undefined, depth: undefined }} size={size} />
        </span>
      );
    }
    case 'underline':
      // 粗底線：畫在字的下緣、疊在描邊上面，加一圈描邊色，亮背景上也看得到
      return (
        <span style={{ position: 'relative', display: 'inline-block' }}>
          <StyledRun text={text} spec={spec} size={size} />
          <span
            style={{
              display: bare ? 'none' : undefined,
              position: 'absolute',
              left: join.left ? 0 : -size * 0.04,
              right: join.right ? -2 : -size * 0.04,
              bottom: -size * 0.1,
              height: size * 0.15,
              background: hl,
              borderRadius: `${join.left ? 0 : size * 0.04}px ${join.right ? 0 : size * 0.04}px ${join.right ? 0 : size * 0.04}px ${join.left ? 0 : size * 0.04}px`,
              // 外框只畫在整條的外緣，接在一起的字之間不會出現分隔線
              border: `${Math.max(1, Math.round(size * 0.03))}px solid ${spec.stroke?.color ?? 'rgba(0,0,0,0.6)'}`,
              borderLeftWidth: join.left ? 0 : undefined,
              borderRightWidth: join.right ? 0 : undefined,
            }}
          />
        </span>
      );
    case 'stroke':
      return (
        <StyledRun
          text={text}
          spec={{ ...spec, stroke: { color: hl, width: spec.stroke?.width ?? 0.1 }, outer: { color: spec.stroke?.color ?? '#000000', width: (spec.stroke?.width ?? 0.1) + 0.05 } }}
          size={size}
        />
      );
    case 'pop': {
      // 講到這個字時放大彈一下，之後保持大一點
      const s = frame >= word.start ? spring({ frame: frame - word.start, fps, config: { damping: 9, stiffness: 240, mass: 0.5 } }) : 0;
      // 放大後左右各多出 12% 字寬，用 margin 讓出空間，不會壓到旁邊的字
      const grow = 0.12 * s * (text === word.text && word.w ? word.w : advance(text)) * size;
      return (
        <span style={{ display: 'inline-block', transform: `scale(${1 + 0.24 * s})`, transformOrigin: '50% 85%', margin: `0 ${grow}px` }}>
          <StyledRun text={text} spec={spec} size={size} fill={hl} />
        </span>
      );
    }
    default:
      return <StyledRun text={text} spec={spec} size={size} fill={hl} />;
  }
};

const Word: React.FC<{
  word: CaptionWord;
  next?: CaptionWord;
  style: CaptionTrack['style'];
  spec: TextStyleSpec;
  emphasis: Emphasis;
  size: number;
  reveal?: number;
  join: Join;
}> = ({ word, next, style, spec, emphasis, size, reveal, join }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();

  if (style === 'static' || style === 'bold') {
    // 打字機進場：只顯示前幾個字，其餘保留位置
    if (reveal !== undefined && reveal < [...word.text].length) {
      const chars = [...word.text];
      return (
        <span>
          {reveal > 0 && <WordText word={word} spec={spec} size={size} emphasis={emphasis} join={join} text={chars.slice(0, reveal).join('')} />}
          <span style={{ visibility: 'hidden' }}>
            <StyledRun text={chars.slice(Math.max(0, reveal)).join('')} spec={spec} size={size} />
          </span>
        </span>
      );
    }
    return <WordText word={word} spec={spec} size={size} emphasis={emphasis} join={join} />;
  }

  if (style === 'karaoke') {
    // 正在講的字：放大並變成強調色，直到下一個字開始
    const until = next ? next.start : word.end;
    const active = frame >= word.start && frame < until;
    const pop = spring({ frame: frame - word.start, fps, config: { damping: 14, stiffness: 260, mass: 0.5 } });
    // 最多放大到兩邊的字距用完為止，不會壓到旁邊的字；長的詞放大得少，所以再往上抬一點
    const room = growRoom(word.text, spec, word.w);
    const scale = active ? Math.min(room, interpolate(pop, [0, 1], [1, Math.min(1.12, room)])) : 1;
    const lift = active ? pop * size * 0.06 : 0;
    return (
      <span style={{ display: 'inline-block', transform: `translateY(${-lift}px) scale(${scale})` }}>
        <WordText word={word} spec={spec} size={size} emphasis={emphasis} join={join} active={active} />
      </span>
    );
  }

  // word_pop：講到這個字才彈出來，還沒講的字先保留位置（整行置中不會跳動）
  const local = frame - word.start + 1;
  if (local < 0) {
    return (
      <span style={{ visibility: 'hidden' }}>
        <WordText word={word} spec={spec} size={size} emphasis={emphasis} join={join} />
      </span>
    );
  }
  const s = spring({ frame: local, fps, config: { damping: 11, stiffness: 220, mass: 0.6 } });
  // 彈過頭時也不能大到壓到旁邊的字
  const scale = Math.min(interpolate(s, [0, 1], [0.55, 1]), growRoom(word.text, spec, word.w));
  const y = interpolate(s, [0, 1], [size * 0.28, 0]);
  const opacity = interpolate(local, [0, 2], [0, 1], { extrapolateRight: 'clamp' });
  return (
    <span style={{ display: 'inline-block', transform: `translateY(${y}px) scale(${scale})`, opacity, transformOrigin: '50% 80%' }}>
      <WordText word={word} spec={spec} size={size} emphasis={emphasis} join={join} />
    </span>
  );
};

export const Captions: React.FC<{ track: CaptionTrack; look: CaptionLook }> = ({ track, look: base }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const page = track.pages.find((p) => frame >= p.start && frame < p.end);
  if (!page) return null;
  const bold = track.style === 'bold';
  // 大字幕：字放大、描邊加粗
  const look: CaptionLook = bold ? { ...base, strokeWidth: base.strokeWidth * 1.3 } : base;
  const want = base.size * (track.scale ?? 1) * (bold ? 1.35 : 1);

  // 左右對稱置中：邊界取安全區左右較寬的一邊；字太多時自動縮小，確保整行留在安全區內
  const margin = Math.max(look.safeLeft, look.safeRight) * width;
  const box = track.styleSpec?.box ?? (track.box ? { color: look.boxColor, radius: 0.3, padX: 0.38, padY: 0.12 } : undefined);
  const available = (width - margin * 2) * (box ? 0.86 : 0.94);
  const size = fitSize(want, available, (px) => captionSpan(page.words, track.styleSpec ? { ...track.styleSpec, box: undefined } : captionSpec(look, px), track.emphasis ?? 'color'));
  // 花字樣式；沒有就用 style.yaml 的字幕顏色、描邊（依實際字級換算，和以前一樣粗）
  const spec: TextStyleSpec = track.styleSpec ? { ...track.styleSpec, box: undefined } : captionSpec(look, size);
  const emphasis = track.emphasis ?? 'color';

  // 每頁進場：指定了動畫就用；沒指定時大字幕整頁彈出，其他直接出現
  let transform = 'translateY(-50%)';
  let opacity = 1;
  let blur = 0;
  let reveal: number | undefined;
  if (track.anim && track.anim !== 'none') {
    const f = animFrame({ in: track.anim, out: 'none' }, frame - page.start, page.end - page.start, fps);
    transform = `translate(${f.tx * size}px, calc(-50% + ${f.ty * size}px)) rotate(${f.rotate}deg) scale(${f.scale})`;
    opacity = f.opacity;
    blur = f.blur * size;
    if (f.reveal < 1) reveal = Math.ceil(page.words.reduce((n, w) => n + [...w.text].length, 0) * f.reveal);
  } else if (bold) {
    const pop = spring({ frame: frame - page.start, fps, config: { damping: 12, stiffness: 240, mass: 0.55 } });
    transform = `translateY(-50%) scale(${interpolate(pop, [0, 1], [0.82, 1])})`;
  }
  // 陰影：預設樣子和有開陰影的花字才加（亮色背景上的深色字加陰影會髒）
  const shadow = track.probe?.ink === undefined && (!track.styleSpec || track.styleSpec.shadow) ? `drop-shadow(0 ${bold ? 8 : 6}px ${bold ? 10 : 8}px rgba(0,0,0,${bold ? 0.6 : 0.45}))` : '';

  // 審片檢查：只看單數或雙數的詞、只看字（不含描邊、陰影、底框）
  const ink = track.probe?.ink;
  const body = (
    <div
      style={{
        position: 'absolute',
        left: margin,
        right: margin,
        top: (page.y ?? look.positionY) * height,
        transform,
        opacity,
        display: 'flex',
        justifyContent: 'center',
        fontFamily: ownStack(track.own, 'main', fontStack(look)),
        fontWeight: look.fontWeight,
        fontSize: size,
        lineHeight: 1.25,
        filter: (blur > 0.3 ? `blur(${blur.toFixed(1)}px) ${shadow}` : shadow) || undefined,
        whiteSpace: 'pre',
      }}
    >
      <div style={{ position: 'relative', ...(box && ink === undefined && { background: box.color, borderRadius: size * box.radius }) }}>
        <Layered row={{ display: 'flex', justifyContent: 'center', alignItems: 'baseline', flexWrap: 'wrap', ...(box && { padding: `${size * box.padY}px ${size * box.padX}px` }) }}>
          {page.words.map((w, i) => {
          const prev = page.words[i - 1];
          const gap = latinGap(prev?.text, w.text);
          const nx = page.words[i + 1];
          const nextGap = nx && latinGap(w.text, nx.text);
          const join = { left: Boolean(w.highlight && prev?.highlight && !gap), right: Boolean(w.highlight && nx?.highlight && !nextGap) };
          const before = page.words.slice(0, i).reduce((n, x) => n + [...x.text].length, 0);
          const role = w.highlight ? 'key' : 'main';
          const word = (
            <span key={w.id} style={{ ...(track.own?.key && w.highlight && { fontFamily: ownStack(track.own, 'key', fontStack(look)) }), marginLeft: gap ? `${gap}em` : 0, ...(typeof ink === 'number' && i % 2 !== ink && { visibility: 'hidden' }) }}>
              <Word
                word={w}
                next={page.words[i + 1]}
                style={track.style}
                spec={spec}
                emphasis={emphasis}
                size={size}
                join={join}
                reveal={reveal === undefined ? undefined : Math.max(0, reveal - before)}
              />
            </span>
          );
          return track.own ? (
            <ExtraSpace.Provider key={w.id} value={ownPad(track.own, role)}>
              {word}
            </ExtraSpace.Provider>
          ) : word;
          })}
        </Layered>
      </div>
    </div>
  );
  return ink === undefined ? body : (
    <TopLayer.Provider value={ink !== 'seen'}>
      <InkOnly.Provider value={ink}>{body}</InkOnly.Provider>
    </TopLayer.Provider>
  );
};
