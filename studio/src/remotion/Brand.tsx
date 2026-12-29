// 品牌標記：角落 logo 浮水印、片尾的品牌結尾卡（logo、追蹤按鈕、一句話）。顏色、logo 都來自 style.yaml 的 brand_kit。
import type React from 'react';
import { AbsoluteFill, Img, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { type CaptionLook, fontStack, type ShortProps } from './props.ts';

/** 晚一點才出現的 logo 用幾格淡入 */
const WATERMARK_FADE = 8;

export const Watermark: React.FC<{ mark: NonNullable<ShortProps['watermark']> }> = ({ mark }) => {
  const { width, height } = useVideoConfig();
  const frame = useCurrentFrame(), { from } = mark;
  if (from !== undefined && frame < from) return null;
  return (
    <Img
      src={mark.src}
      style={{ position: 'absolute', left: mark.x * width, top: mark.y * height, width: mark.width * width, height: 'auto', opacity: mark.opacity * (from === undefined ? 1 : Math.min(1, (frame - from + 1) / WATERMARK_FADE)) }}
    />
  );
};

/** 結尾卡：底色、右上角放大的品牌圓圈和圓點、logo、追蹤按鈕；依序彈進來 */
export const Outro: React.FC<{ outro: NonNullable<ShortProps['outro']>; look: CaptionLook }> = ({ outro, look }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const enter = (delay: number) => spring({ frame: frame - delay, fps, config: { damping: 14, stiffness: 180, mass: 0.6 } });
  const bg = /gradient\(/.test(outro.background) ? { background: outro.background } : { backgroundColor: outro.background };
  const font: React.CSSProperties = { fontFamily: fontStack(look), fontWeight: look.fontWeight, whiteSpace: 'pre' };
  const fade = interpolate(frame, [0, 6], [0, 1], { extrapolateRight: 'clamp' });
  const unit = width / 1080;
  return (
    <AbsoluteFill style={{ ...bg, opacity: fade, overflow: 'hidden' }}>
      {/* 品牌圖形：大圓圈＋小圓點（OneClick 的 O 和點；別的品牌用 outro.shapes: false 關掉） */}
      {outro.shapes !== false && (
        <>
          <div
            style={{
              position: 'absolute',
              right: -0.18 * width,
              top: -0.08 * height,
              width: 0.8 * width,
              height: 0.8 * width,
              borderRadius: '50%',
              border: `${90 * unit}px solid rgba(255,255,255,0.65)`,
              transform: `scale(${0.85 + 0.15 * enter(0)})`,
            }}
          />
          <div
            style={{
              position: 'absolute',
              right: 0.14 * width,
              top: 0.1 * height,
              width: 0.13 * width,
              height: 0.13 * width,
              borderRadius: '50%',
              background: outro.dot ?? outro.accent,
              transform: `scale(${enter(4)})`,
            }}
          />
        </>
      )}
      <div style={{ position: 'absolute', left: 0.1 * width, right: 0.1 * width, top: 0.38 * height, display: 'flex', flexDirection: 'column', gap: 40 * unit }}>
        {outro.logo && <Img src={outro.logo} style={{ width: 0.62 * width, height: 'auto', opacity: enter(2), transform: `translateY(${(1 - enter(2)) * 30 * unit}px)` }} />}
        {outro.subtitle && (
          <div style={{ ...font, fontSize: 52 * unit, color: outro.color, opacity: 0.8 * enter(6), lineHeight: 1.3 }}>{outro.subtitle}</div>
        )}
        <div
          style={{
            ...font,
            alignSelf: 'flex-start',
            fontSize: 64 * unit,
            color: '#FFFFFF',
            background: outro.accent,
            borderRadius: 999,
            padding: `${22 * unit}px ${56 * unit}px`,
            transform: `scale(${0.6 + 0.4 * enter(9)})`,
            transformOrigin: 'left center',
            opacity: Math.min(1, enter(9) * 1.5),
          }}
        >
          {outro.title}
        </div>
      </div>
    </AbsoluteFill>
  );
};

/**
 * OneClick logo 動畫結尾（brand_kit.outro.style: logo）：
 * 1. 品牌色圓點從上面掉下來，落地時被「點一下」（壓扁、泛起漣漪）
 * 2. 漣漪長成 logo 的 O，圓點沿著弧線彈到 O 的右上角（logo 本來的位置）
 * 3. ONECLICK 八個字母一個個跳出來
 * 4. slogan（「，」後半句用主色）
 * 5. CTA 卡片升上來，游標點它一下；底下「追蹤」按鈕跳出來
 */
export const LogoOutro: React.FC<{ outro: NonNullable<ShortProps['outro']>; look: CaptionLook }> = ({ outro, look }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const parts = outro.parts!;
  // 橫式（教學片 1920×1080，2026-11-24 起）：兩欄，左邊 logo＋slogan、右邊 CTA 卡、LINE 卡、追蹤；尺寸以畫面高度 1080 為準。
  // 直式維持原本的版面（使用者核准過的樣子），一個像素都不動。
  const landscape = width > height;
  const unit = landscape ? height / 1080 : width / 1080;
  const sp = (delay: number, cfg = { damping: 12, stiffness: 170, mass: 0.7 }) => spring({ frame: frame - delay, fps, config: cfg });
  const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
  const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
  const font: React.CSSProperties = { fontFamily: fontStack(look), fontWeight: look.fontWeight, whiteSpace: 'pre' };
  const ink = outro.ink ?? outro.color;
  const dotColor = outro.dot ?? outro.accent;
  const bg = /gradient\(/.test(outro.background) ? { background: outro.background } : { backgroundColor: outro.background };

  // 版面（1080 寬時的像素）。2026-11-16 使用者：整體上移；slogan → 留言 CTA → LINE → 追蹤 之間同一個間距；加 LINE 官方帳號。
  // 由上往下：logo（寬 720）、slogan、留言 CTA 卡、LINE 卡（有設定才有）、追蹤按鈕。全部在五個平台的安全區內（上 285；右邊 120 是按讚欄）。
  const [lw, lh] = parts.size;
  const GAP = 64 * unit;
  const sloganH = 84 * unit;
  const cardH = 196 * unit;
  const lineH = 150 * unit;
  const followH = 96 * unit;
  let s: number, lx: number, ly: number, sloganTop: number, cardY: number, lineY: number, followY: number;
  // 卡片（留言 CTA、LINE）和追蹤按鈕的左右範圍；slogan 的左右範圍
  let cardL: number, cardW: number, colL: number, colW: number;
  if (!landscape) {
    s = (720 * unit) / lw;
    lx = (width - lw * s) / 2;
    ly = 380 * unit;
    sloganTop = ly + lh * s + 56 * unit;
    cardY = sloganTop + sloganH + GAP - 10 * unit; // slogan 的字在 84 高的框裡置中，下面多 10 空白，扣掉才看起來等距
    lineY = outro.cta ? cardY + cardH + GAP : cardY; // 沒有留言卡就往上遞補，不然會和追蹤按鈕疊在一起
    followY = outro.line ? lineY + lineH + GAP : cardY + cardH + GAP;
    // 五個平台的安全區：y 845 以下右邊 120 會被 TikTok、IG 的按讚欄蓋住
    cardL = 60 * unit;
    cardW = width - 180 * unit;
    colL = 0;
    colW = width;
  } else {
    // 左欄：logo（寬 760）＋slogan，垂直置中在左邊 0.29 寬的位置
    s = (760 * unit) / lw;
    lx = width * 0.29 - (lw * s) / 2;
    ly = (height - (lh * s + 56 * unit + sloganH)) / 2;
    sloganTop = ly + lh * s + 56 * unit;
    colL = lx;
    colW = lw * s;
    // 右欄：CTA 卡 → LINE 卡 → 追蹤，整組垂直置中在 0.72 寬的位置
    cardW = 820 * unit;
    cardL = width * 0.72 - cardW / 2;
    const stack = (outro.cta ? cardH + GAP : 0) + (outro.line ? lineH + GAP : 0) + followH;
    cardY = (height - stack) / 2;
    lineY = outro.cta ? cardY + cardH + GAP : cardY;
    followY = outro.line ? lineY + lineH + GAP : outro.cta ? cardY + cardH + GAP : cardY;
  }
  // 時間（格，30fps）：logo 0–40 → slogan 46/53 → 留言卡 54 → LINE 卡 62 → 游標 68、點留言卡 82 → 追蹤 92（停 1.4 秒以上，結尾 4.5 秒）
  const T = { card: 54, line: 62, cursor: 68, tap: 82, follow: 92 };
  const P = (x: number, y: number) => [lx + x * s, ly + y * s] as const;
  const o = parts.o;
  const [ocx, ocy] = P(o.x + o.w / 2, o.y + o.h / 2);
  const [dcx, dcy] = P(parts.dot.cx, parts.dot.cy);
  const dr = parts.dot.r * s;

  // 1. 圓點掉下來（0–11 格），落在 O 的中心；12–16 格被點一下（壓扁）
  const fall = clamp01(frame / 11);
  const fallY = lerp(-0.12 * height, ocy, fall * fall);
  const press = frame >= 11 && frame <= 17 ? Math.sin(((frame - 11) / 6) * Math.PI) : 0;
  // 2. 圓點從 O 中心沿弧線彈到右上角（15–27 格）
  const jump = sp(15, { damping: 11, stiffness: 150, mass: 0.6 });
  const jx = lerp(ocx, dcx, clamp01(jump));
  const jy = lerp(ocy, dcy, jump) - Math.sin(Math.PI * clamp01(jump)) * 140 * unit;
  const dotX = frame < 15 ? ocx : jx;
  const dotY = frame < 11 ? fallY : frame < 15 ? ocy : jy;
  const dotR = frame < 15 ? dr * 1.9 : lerp(dr * 1.9, dr, clamp01(jump));
  // O 從點擊的地方長出來
  const grow = sp(13);
  // 漣漪
  const ripple = (start: number, len: number, maxR: number, color: string, w: number) => {
    const k = (frame - start) / len;
    if (k < 0 || k > 1) return null;
    const r = (60 + k * maxR) * unit;
    return (
      <div
        style={{ position: 'absolute', left: ocx - r, top: ocy - r, width: 2 * r, height: 2 * r, borderRadius: '50%', border: `${w * (1 - k) * unit + 2}px solid ${color}`, opacity: 1 - k }}
      />
    );
  };
  // 背景的慢慢漂的圓環（和動態背景同一套元素）
  const drift = (frame / fps) * 0.35;
  // slogan：「，」前後兩半
  const slogan = outro.slogan ?? '';
  const cut = slogan.search(/[，,]/);
  const [s1, s2] = cut >= 0 ? [slogan.slice(0, cut + 1), slogan.slice(cut + 1)] : [slogan, ''];
  const cardIn = sp(T.card, { damping: 14, stiffness: 160, mass: 0.8 });
  const lineIn = sp(T.line, { damping: 14, stiffness: 160, mass: 0.8 });
  const tapAt = T.tap;
  const tap = frame >= tapAt && frame <= tapAt + 8 ? Math.sin(((frame - tapAt) / 8) * Math.PI) : 0;
  const cursorIn = clamp01((frame - T.cursor) / 12);
  const followAt = outro.cta ? T.follow : outro.line ? 82 : 64; // 等 LINE 卡停好才出現，不然卡片滑進來會掃過按鈕
  // 不淡入：結尾開始時內容已經結束，底下是黑的，淡入會先變灰
  return (
    <AbsoluteFill style={{ ...bg, overflow: 'hidden' }}>
      {/* 背景：漂動的 O 圓環和點陣 */}
      <AbsoluteFill style={{ backgroundImage: 'radial-gradient(circle, rgba(18,50,74,.08) 3px, transparent 3.5px)', backgroundSize: `${60 * unit}px ${60 * unit}px`, backgroundPosition: `${drift * 60}px ${-drift * 60}px` }} />
      {[
        [0.86, 0.08, 0.26, 70, 'rgba(191,229,236,.9)', 0],
        [0.08, 0.86, 0.3, 80, 'rgba(255,255,255,.7)', 2],
        [0.95, 0.66, 0.16, 44, 'rgba(255,255,255,.6)', 4],
      ].map(([x, y, r, bw, c, ph], i) => {
        const a = drift + (ph as number);
        const R = (r as number) * width;
        return (
          <div
            key={i}
            style={{
              position: 'absolute',
              left: (x as number) * width + Math.cos(a) * 30 * unit - R,
              top: (y as number) * height + Math.sin(a) * 22 * unit - R,
              width: 2 * R,
              height: 2 * R,
              borderRadius: '50%',
              border: `${(bw as number) * unit}px solid ${c}`,
            }}
          />
        );
      })}
      {ripple(12, 22, 520, dotColor, 16)}
      {ripple(15, 26, 760, outro.dot ? '#BFE5EC' : outro.accent, 10)}
      {/* O */}
      <Img
        src={o.src}
        style={{
          position: 'absolute',
          left: lx + o.x * s,
          top: ly + o.y * s,
          width: o.w * s,
          height: o.h * s,
          transform: `scale(${Math.max(0, grow)})`,
          transformOrigin: '50% 50%',
          opacity: frame < 13 ? 0 : 1,
        }}
      />
      {/* 圓點 */}
      <div
        style={{
          position: 'absolute',
          left: dotX - dotR,
          top: dotY - dotR,
          width: 2 * dotR,
          height: 2 * dotR,
          borderRadius: '50%',
          background: dotColor,
          transform: `scale(${1 + 0.25 * press}, ${1 - 0.3 * press})`,
          boxShadow: `0 ${10 * unit}px ${24 * unit}px rgba(0,124,138,.25)`,
        }}
      />
      {/* 字母一個個跳出來 */}
      {parts.letters.map((l, i) => {
        const k = sp(24 + i * 3, { damping: 10, stiffness: 220, mass: 0.5 });
        return (
          <Img
            key={i}
            src={l.src}
            style={{
              position: 'absolute',
              left: lx + l.x * s,
              top: ly + l.y * s,
              width: l.w * s,
              height: l.h * s,
              opacity: clamp01(k * 2),
              transform: `translateY(${(1 - k) * 60 * unit}px) scale(${0.5 + 0.5 * k})`,
              transformOrigin: '50% 100%',
            }}
          />
        );
      })}
      {/* slogan */}
      {slogan && (
        <div style={{ position: 'absolute', left: colL, width: colW, top: sloganTop, height: sloganH, lineHeight: `${sloganH}px`, textAlign: 'center', ...font, fontSize: 64 * unit, color: ink }}>
          <span style={{ display: 'inline-block', opacity: clamp01(sp(46) * 1.5), transform: `translateY(${(1 - sp(46)) * 30 * unit}px)` }}>{s1}</span>
          <span style={{ display: 'inline-block', color: outro.accent, opacity: clamp01(sp(53) * 1.5), transform: `scale(${0.7 + 0.3 * sp(53)})` }}>{s2}</span>
        </div>
      )}
      {/* CTA 卡片 */}
      {outro.cta && (
        <div
          style={{
            position: 'absolute',
            left: cardL,
            width: cardW,
            boxSizing: 'border-box', // 原本用 left＋right 定寬（含 padding），改成 width 後要算進 padding，直式才會一樣寬
            top: cardY + (1 - cardIn) * 0.3 * height,
            height: cardH,
            borderRadius: 40 * unit,
            background: '#FFFFFF',
            boxShadow: `0 ${24 * unit}px ${60 * unit}px rgba(18,50,74,.18)`,
            opacity: clamp01(cardIn * 2),
            transform: `scale(${1 - 0.04 * tap})`,
            display: 'flex',
            alignItems: 'center',
            gap: 34 * unit,
            padding: `0 ${44 * unit}px`,
          }}
        >
          {/* 留言泡泡 */}
          <svg width={108 * unit} height={99 * unit} viewBox="0 0 120 110" style={{ flex: 'none' }}>
            <path d="M14 8 H106 A10 10 0 0 1 116 18 V72 A10 10 0 0 1 106 82 H52 L28 104 V82 H14 A10 10 0 0 1 4 72 V18 A10 10 0 0 1 14 8 Z" fill={outro.accent} />
            <circle cx="36" cy="45" r="7" fill="#fff" />
            <circle cx="60" cy="45" r="7" fill="#fff" />
            <circle cx="84" cy="45" r="7" fill="#fff" />
          </svg>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 * unit }}>
            <div style={{ ...font, fontSize: 66 * unit, color: ink, lineHeight: 1.15 }}>
              {outro.cta.keyword && outro.cta.text.includes(outro.cta.keyword)
                ? outro.cta.text.split(outro.cta.keyword).flatMap((seg, j, arr) =>
                    j < arr.length - 1
                      ? [seg, <span key={j} style={{ color: outro.accent }}>{outro.cta!.keyword}</span>]
                      : [seg],
                  )
                : outro.cta.text}
            </div>
            {outro.cta.sub && <div style={{ ...font, fontWeight: 700, fontSize: 36 * unit, color: ink, opacity: 0.7 }}>{outro.cta.sub}</div>}
          </div>
          {/* 點一下的漣漪 */}
          {frame >= tapAt && frame <= tapAt + 16 && (
            <div
              style={{
                position: 'absolute',
                right: 150 * unit - ((frame - tapAt) / 16) * 90 * unit,
                top: cardH / 2 - ((frame - tapAt) / 16) * 90 * unit - 30 * unit,
                width: 60 * unit + ((frame - tapAt) / 16) * 180 * unit,
                height: 60 * unit + ((frame - tapAt) / 16) * 180 * unit,
                borderRadius: '50%',
                border: `${8 * unit}px solid ${outro.accent}`,
                opacity: 1 - (frame - tapAt) / 16,
              }}
            />
          )}
        </div>
      )}
      {/* LINE 官方帳號卡：和留言卡同寬、同樣式，接在下面 */}
      {outro.line && (
        <div
          style={{
            position: 'absolute',
            left: cardL,
            width: cardW,
            boxSizing: 'border-box', // 原本用 left＋right 定寬（含 padding），改成 width 後要算進 padding，直式才會一樣寬
            top: lineY + (1 - lineIn) * 0.3 * height,
            height: lineH,
            borderRadius: 36 * unit,
            background: '#FFFFFF',
            boxShadow: `0 ${20 * unit}px ${50 * unit}px rgba(18,50,74,.16)`,
            opacity: clamp01(lineIn * 2),
            display: 'flex',
            alignItems: 'center',
            gap: 34 * unit,
            padding: `0 ${44 * unit}px`,
          }}
        >
          {/* 加好友圖示（品牌色，不用 LINE 的商標） */}
          <svg width={108 * unit} height={96 * unit} viewBox="0 0 108 96" style={{ flex: 'none' }}>
            <rect x="6" y="0" width="96" height="96" rx="24" fill={ink} />
            <circle cx="46" cy="36" r="14" fill="#fff" />
            <path d="M20 78 C20 60 31 54 46 54 C61 54 72 60 72 78 Z" fill="#fff" />
            <rect x="77" y="20" width="7" height="25" rx="3.5" fill={dotColor} />
            <rect x="68" y="29" width="25" height="7" rx="3.5" fill={dotColor} />
          </svg>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 2 * unit }}>
            <div style={{ ...font, fontWeight: 700, fontSize: 36 * unit, color: ink, opacity: 0.7, lineHeight: 1.25 }}>{outro.line.label}</div>
            <div style={{ ...font, fontSize: 60 * unit, color: outro.accent, lineHeight: 1.1 }}>{outro.line.id}</div>
          </div>
        </div>
      )}
      {/* 游標：飛進來點 CTA */}
      {outro.cta && frame >= T.cursor && (
        <svg
          width={78 * unit}
          height={100 * unit}
          viewBox="0 0 34 44"
          style={{
            position: 'absolute',
            left: lerp(width * 1.05, cardL + cardW - 130 * unit, 1 - (1 - cursorIn) ** 3),
            top: lerp(height * 0.85, cardY + cardH / 2 - 10 * unit, 1 - (1 - cursorIn) ** 3) + tap * 10 * unit,
            filter: 'drop-shadow(0 4px 6px rgba(0,0,0,.3))',
          }}
        >
          <path d="M3 2 L3 36 L12 28 L18 42 L24 39 L18 26 L30 26 Z" fill="#fff" stroke="#0B1622" strokeWidth="2.5" strokeLinejoin="round" />
        </svg>
      )}
      {/* 追蹤按鈕 */}
      {outro.follow && (
        <div
          style={{
            position: 'absolute',
            left: landscape ? cardL : 0,
            width: landscape ? cardW : width,
            top: outro.cta || outro.line || landscape ? followY : 0.6 * height,
            display: 'flex',
            justifyContent: 'center',
          }}
        >
          <div
            style={{
              ...font,
              fontSize: 50 * unit,
              color: '#FFFFFF',
              background: outro.accent,
              borderRadius: 999,
              padding: `${16 * unit}px ${48 * unit}px ${20 * unit}px`,
              lineHeight: 1.2,
              transform: `scale(${(0.5 + 0.5 * sp(followAt)) * (1 + 0.04 * Math.sin(Math.max(0, frame - followAt - 10) / 4))})`,
              opacity: clamp01(sp(followAt) * 2),
            }}
          >
            ＋ {outro.follow}
          </div>
        </div>
      )}
    </AbsoluteFill>
  );
};
