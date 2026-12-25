// 封面標題：下方漸層壓暗，大字標題（【】包起來的字用強調色），可加副標。
import type React from 'react';
import { useVideoConfig } from 'remotion';
import { advance, lineSpan } from '../model/textmetrics.ts';
import type { TextStyleSpec } from '../model/textstyle.ts';
import { fontStack, type CaptionLook } from './props.ts';
import { Layered, StyledRun } from './Styled.tsx';

/** #RRGGBB → rgba()；沒給就是黑色 */
const rgba = (hex: string | undefined, a: number) => {
  const m = /^#([0-9a-fA-F]{6})$/.exec(hex ?? '');
  const n = m ? parseInt(m[1]!, 16) : 0;
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

/** 「3 步驟【自動剪片】」→ [{ text: '3 步驟', hl: false }, { text: '自動剪片', hl: true }] */
export function splitHighlight(title: string): { text: string; hl: boolean }[] {
  const parts: { text: string; hl: boolean }[] = [];
  const re = /【([^】]*)】/g;
  let last = 0;
  for (let m = re.exec(title); m; m = re.exec(title)) {
    if (m.index > last) parts.push({ text: title.slice(last, m.index), hl: false });
    if (m[1]) parts.push({ text: m[1], hl: true });
    last = m.index + m[0].length;
  }
  if (last < title.length) parts.push({ text: title.slice(last), hl: false });
  return parts;
}

/**
 * spec：品牌花字（有的話標題用它的填色、描邊、【】強調色）；shade：下方壓暗的顏色（品牌深色），沒有就是黑色
 */
export const CoverTitle: React.FC<{ title: string; subtitle?: string; look: CaptionLook; spec?: TextStyleSpec; shade?: string }> = ({ title, subtitle, look, spec, shade }) => {
  const { width, height } = useVideoConfig();
  const left = look.safeLeft * width;
  const right = look.safeRight * width;
  const available = (width - left - right) * 0.92;
  // 標題最多兩行：超過一行寬度就在中間斷開
  const plain = title.replace(/[【】]/g, '');
  const base = 132;
  // 標題的樣子：品牌花字（描邊加粗一點），沒有就用字幕的顏色和描邊
  const main: TextStyleSpec = spec
    ? { ...spec, box: undefined, stroke: spec.stroke && { ...spec.stroke, width: spec.stroke.width * 1.2 } }
    : { name: 'cover', fill: '#FFFFFF', stroke: { color: look.strokeColor, width: (look.strokeWidth * 1.6) / base }, highlight: look.highlightColor };
  const oneLine = lineSpan(plain, main) * base <= available;
  const lines = oneLine ? [title] : splitLines(title);
  // 【】的底色左右各多 0.14
  const widest = Math.max(...lines.map((l) => lineSpan(l.replace(/[【】]/g, ''), main) + (spec ? 0.28 * (l.match(/【/g)?.length ?? 0) : 0)));
  const size = Math.min(base, Math.floor(available / widest));
  const font: React.CSSProperties = {
    fontFamily: fontStack(look),
    fontWeight: look.fontWeight,
    lineHeight: 1.12,
    whiteSpace: 'pre',
  };
  return (
    <>
      <div style={{ position: 'absolute', inset: 0, background: `linear-gradient(to bottom, ${rgba(shade, 0)} 40%, ${rgba(shade, 0.78)} 78%)` }} />
      <div style={{ position: 'absolute', left, right, top: height * 0.56, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: size * 0.12 }}>
        {subtitle && (
          <div style={{ ...font, fontSize: size * 0.42, color: '#fff', opacity: 0.92 }}>
            <StyledRun text={subtitle} spec={{ name: 'cover-sub', fill: '#FFFFFF', stroke: { color: main.stroke?.color ?? look.strokeColor, width: (look.strokeWidth * 0.6) / (size * 0.42) }, highlight: look.highlightColor }} size={size * 0.42} />
          </div>
        )}
        {lines.map((line, i) => (
          <div key={i} style={{ ...font, position: 'relative', fontSize: size, transform: 'rotate(-2deg)' }}>
            <Layered row={{ display: 'flex', justifyContent: 'center' }}>
            {splitHighlight(line).map((part, j) =>
              spec ? (
                part.hl ? (
                  // 品牌封面的【】強調字：螢光筆底（和字幕的強調方式一樣），淺色強調色當字色會和白字分不出來
                  <span
                    key={j}
                    style={{ display: 'inline-block', background: spec.highlight, color: spec.highlightText ?? spec.stroke?.color ?? '#111111', borderRadius: size * 0.12, padding: `0 ${size * 0.1}px`, margin: `0 ${size * 0.04}px`, letterSpacing: '0.03em' }}
                  >
                    {part.text}
                  </span>
                ) : (
                  <StyledRun key={j} text={part.text} spec={main} size={size} />
                )
              ) : (
                <StyledRun key={j} text={part.text} spec={main} size={size} fill={part.hl ? look.highlightColor : undefined} />
              ),
            )}
            </Layered>
          </div>
        ))}
      </div>
    </>
  );
};

/** 兩行：在最接近一半長度的地方斷開，不拆開【】 */
function splitLines(title: string): string[] {
  const chars = [...title];
  const half = chars.filter((c) => c !== '【' && c !== '】').length / 2;
  let best = -1;
  let bestDiff = Infinity;
  let count = 0;
  let inside = false;
  chars.forEach((c, i) => {
    if (c === '【') inside = true;
    if (c === '】') inside = false;
    if (c !== '【' && c !== '】') count++;
    if (!inside && i < chars.length - 1 && Math.abs(count - half) < bestDiff) {
      bestDiff = Math.abs(count - half);
      best = i;
    }
  });
  return best < 0 ? [title] : [chars.slice(0, best + 1).join('').trim(), chars.slice(best + 1).join('').trim()];
}
