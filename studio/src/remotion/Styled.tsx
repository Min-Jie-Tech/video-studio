// 花字繪製：一段文字依樣式畫出填色（可漸層、空心）、描邊、外描邊、光暈、立體陰影；多行文字可加底框（標籤、新聞框、對話框）。
// 字幕（逐字）、字卡、爆字都用這裡，同一個樣式在哪裡看起來都一樣。
import type React from 'react';
import type { TextStyleSpec } from '../model/textstyle.ts';
import { splitHighlight } from './Cover.tsx';

const GRADIENT = /gradient\(/;

/** 一段文字（不換行）。fill／stroke 給了就蓋過樣式的填色、描邊色（強調字用） */
export const StyledRun: React.FC<{
  text: string;
  spec: TextStyleSpec;
  /** 字級（像素），描邊等 em 尺寸換算用 */
  size: number;
  fill?: string;
  strokeColor?: string;
}> = ({ text, spec, size, fill = spec.fill, strokeColor }) => {
  const px = (em: number) => Math.max(0.5, em * size);
  const stroke = spec.stroke && { ...spec.stroke, color: strokeColor ?? spec.stroke.color };
  const hollow = fill === 'transparent';
  const filters: string[] = [];
  if (spec.depth) {
    // 立體：同一個方向疊幾層陰影，每層都在前一層的結果上再往右下推一點
    const step = px(0.02);
    for (let i = 0; i < 6; i++) filters.push(`drop-shadow(${step}px ${step}px 0 ${spec.depth})`);
  }
  if (spec.glow) filters.push(`drop-shadow(0 0 ${px(0.08)}px ${spec.glow})`, `drop-shadow(0 0 ${px(0.22)}px ${spec.glow})`);
  const layer: React.CSSProperties = { position: 'absolute', inset: 0 };
  const front: React.CSSProperties = hollow
    ? { position: 'relative', color: 'transparent', WebkitTextStroke: stroke ? `${px(stroke.width)}px ${stroke.color}` : undefined }
    : GRADIENT.test(fill)
      ? { position: 'relative', color: 'transparent', backgroundImage: fill, WebkitBackgroundClip: 'text', backgroundClip: 'text' }
      : { position: 'relative', color: fill };
  return (
    <span style={{ position: 'relative', display: 'inline-block', filter: filters.length ? filters.join(' ') : undefined }}>
      {spec.outer && (
        <span aria-hidden style={{ ...layer, color: spec.outer.color, WebkitTextStroke: `${px(spec.outer.width) * 2}px ${spec.outer.color}` }}>
          {text}
        </span>
      )}
      {/* 描邊放在後面一層、文字疊在上面，描邊才不會吃進字裡 */}
      {stroke && !hollow && (
        <span aria-hidden style={{ ...layer, color: stroke.color, WebkitTextStroke: `${px(stroke.width) * 2}px ${stroke.color}` }}>
          {text}
        </span>
      )}
      <span style={front}>{text}</span>
    </span>
  );
};

/** 字數（不含【】），打字機效果用 */
export const plainLength = (text: string) => [...text.replace(/[【】\n]/g, '')].length;

/**
 * 多行文字（\n 換行），【】包起來的字用強調色；有底框的樣式包一層底框。
 * reveal：打字機效果，只顯示前幾個字（其餘保留位置，文字不會一直移動）。
 */
export const StyledBlock: React.FC<{
  text: string;
  spec: TextStyleSpec;
  size: number;
  lineHeight?: number;
  /** 顯示前幾個字（不含【】）；undefined＝全部 */
  reveal?: number;
  align?: 'center' | 'flex-start';
}> = ({ text, spec, size, lineHeight = 1.15, reveal, align = 'center' }) => {
  let left = reveal ?? Infinity;
  const lines = text.split('\n').map((line, i) => (
    <div key={i} style={{ whiteSpace: 'pre', display: 'flex', justifyContent: 'center' }}>
      {splitHighlight(line).map((part, j) => {
        const chars = [...part.text];
        const shown = chars.slice(0, Math.max(0, left)).join('');
        const hidden = chars.slice(Math.max(0, left)).join('');
        left -= chars.length;
        const fill = part.hl ? spec.highlight : undefined;
        return (
          <span key={j}>
            {shown && <StyledRun text={shown} spec={spec} size={size} fill={fill} />}
            {hidden && (
              <span style={{ visibility: 'hidden' }}>
                <StyledRun text={hidden} spec={spec} size={size} fill={fill} />
              </span>
            )}
          </span>
        );
      })}
    </div>
  ));
  const shadow = spec.shadow && !spec.box ? `drop-shadow(0 ${size * 0.08}px ${size * 0.1}px rgba(0,0,0,0.55))` : undefined;
  const body = (
    <div style={{ position: 'relative', display: 'flex', flexDirection: 'column', alignItems: align, lineHeight, filter: shadow }}>
      {lines}
    </div>
  );
  if (!spec.box) return body;
  const b = spec.box;
  return (
    <div
      style={{
        position: 'relative',
        background: b.color,
        borderRadius: size * b.radius,
        padding: `${size * b.padY}px ${size * b.padX}px`,
        boxShadow: spec.shadow ? `0 ${size * 0.12}px ${size * 0.36}px rgba(0,0,0,0.35)` : undefined,
        marginBottom: b.tail ? size * 0.25 : undefined,
      }}
    >
      {b.tail && (
        // 對話框的尾巴：左下方一個轉 45° 的小方塊（放在文字前面，不會蓋到字）
        <div
          style={{
            position: 'absolute',
            left: '22%',
            bottom: -size * 0.18,
            width: size * 0.42,
            height: size * 0.42,
            background: b.color,
            transform: 'rotate(45deg)',
            borderRadius: size * 0.06,
          }}
        />
      )}
      {body}
    </div>
  );
};
