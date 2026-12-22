// 花字樣式、文字動畫、字幕強調方式的選擇器：每個選項直接畫出實際樣子（和輸出用同一個繪製元件）。
import { useEffect, useRef, useState } from 'react';
import { ANIM_IN, ANIM_LOOP, ANIM_NAMES, ANIM_OUT, type AnimSpec, animFrame } from '../../src/model/anim.ts';
import { textWidth } from '../../src/model/captions.ts';
import { EMPHASIS, EMPHASIS_NAMES, type Emphasis, styleExtent, type TextStyleSpec } from '../../src/model/textstyle.ts';
import { plainLength, StyledBlock } from '../../src/remotion/Styled.tsx';

const FONT = "'Studio Manrope', 'Studio Caption', 'Noto Sans TC', 'PingFang TC', sans-serif";

/** 專案可用的花字樣式（內建加上 style.yaml、風格包的） */
export function useTextStyles(project: string): Record<string, TextStyleSpec> | null {
  const [styles, setStyles] = useState<Record<string, TextStyleSpec> | null>(null);
  useEffect(() => {
    let alive = true;
    fetch(`/api/text-styles?project=${encodeURIComponent(project)}`)
      .then((r) => r.json())
      .then((s: Record<string, TextStyleSpec>) => alive && setStyles(s))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [project]);
  return styles;
}

/** 一格樣式預覽 */
function Swatch({ spec, size = 24, text = '花字' }: { spec?: TextStyleSpec; size?: number; text?: string }) {
  return (
    <div className="swatch-art" style={{ fontFamily: FONT, fontWeight: 900, fontSize: size }}>
      {spec ? <StyledBlock text={text} spec={{ ...spec, tilt: undefined }} size={size} lineHeight={1.1} /> : <span className="swatch-default">預設</span>}
    </div>
  );
}

/** 花字樣式：一格一格的預覽，點了就套用；第一格是「預設」（範本或 style.yaml 原本的樣子） */
export function StylePicker({
  project,
  value,
  onChange,
  sample,
}: {
  project: string;
  value?: string;
  onChange: (style: string | null) => void;
  /** 預覽用的字（例如【重點】讓強調色也看得到） */
  sample?: string;
}) {
  const styles = useTextStyles(project);
  if (!styles) return <p className="muted">載入花字樣式…</p>;
  return (
    <div className="style-grid">
      <button className={`swatch${!value ? ' on' : ''}`} onClick={() => value && onChange(null)} title="範本原本的樣子">
        <Swatch />
        <small>預設</small>
      </button>
      {Object.entries(styles).map(([id, spec]) => (
        <button key={id} className={`swatch${value === id ? ' on' : ''}`} onClick={() => value !== id && onChange(id)} title={`${spec.name}（${id}）`}>
          <Swatch spec={spec} text={sample} />
          <small>{spec.name}</small>
        </button>
      ))}
    </div>
  );
}

/** 動畫預覽：進場 → 停留 → 出場，一直重播 */
function AnimPreview({ anim, spec, text }: { anim: AnimSpec; spec?: TextStyleSpec; text: string }) {
  const [frame, setFrame] = useState(0);
  const start = useRef(performance.now());
  useEffect(() => {
    start.current = performance.now();
    let raf = 0;
    const tick = () => {
      // 30fps、每輪 75 格（2.5 秒）＋停 15 格
      setFrame(Math.floor(((performance.now() - start.current) / 1000) * 30) % 90);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [anim.in, anim.out, anim.loop]);
  const s0 = spec ?? { name: '', fill: '#FFFFFF', stroke: { color: '#000000', width: 0.12 }, highlight: '#FFD400' };
  // 字數多就縮小，整段放得進預覽框（約 100px 寬）
  const size = Math.min(30, Math.floor(100 / (textWidth(text.replace(/[【】]/g, '')) * 1.05 + styleExtent(s0).x)));
  const on = frame < 75;
  const f = animFrame(anim, Math.min(frame, 74), 75, 30);
  const s = s0;
  return (
    <div className="anim-preview" style={{ fontFamily: FONT, fontWeight: 900, fontSize: size }}>
      {on && (
        <div
          style={{
            transform: `translate(${f.tx * size}px, ${f.ty * size}px) rotate(${(s.tilt ?? 0) + f.rotate}deg) scale(${f.scale})`,
            opacity: f.opacity,
            filter: f.blur > 0.002 ? `blur(${f.blur * size}px)` : undefined,
          }}
        >
          <StyledBlock text={text} spec={s} size={size} lineHeight={1.1} reveal={f.reveal < 1 ? Math.floor(plainLength(text) * f.reveal + 0.999) : undefined} />
        </div>
      )}
    </div>
  );
}

/** 字卡動畫：進場、出場、循環三個下拉選單，加上即時預覽 */
export function AnimPicker({
  value,
  fallback,
  spec,
  text,
  onChange,
}: {
  value?: AnimSpec;
  /** 沒指定時用的（範本預設） */
  fallback: AnimSpec;
  spec?: TextStyleSpec;
  text: string;
  onChange: (anim: AnimSpec | null) => void;
}) {
  const cur = { ...fallback, ...value };
  const set = (k: keyof AnimSpec, v: string) => onChange({ ...value, [k]: v });
  const sample = [...(text.replace(/[【】]/g, '').split('\n')[0] ?? '')].slice(0, 6).join('') || '花字';
  return (
    <div className="anim-picker">
      <AnimPreview anim={cur} spec={spec} text={sample} />
      <div className="anim-selects">
        <label className="field">
          進場
          <select value={cur.in ?? 'none'} onChange={(e) => set('in', e.target.value)}>
            {ANIM_IN.map((k) => (
              <option key={k} value={k}>
                {ANIM_NAMES[k].replace('淡入／淡出', '淡入')}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          出場
          <select value={cur.out ?? 'fade'} onChange={(e) => set('out', e.target.value)}>
            {ANIM_OUT.map((k) => (
              <option key={k} value={k}>
                {ANIM_NAMES[k].replace('淡入／淡出', '淡出')}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          停留時
          <select value={cur.loop ?? 'none'} onChange={(e) => set('loop', e.target.value)}>
            {ANIM_LOOP.map((k) => (
              <option key={k} value={k}>
                {k === 'none' ? '不動' : ANIM_NAMES[k]}
              </option>
            ))}
          </select>
        </label>
        {value && (
          <button className="small link" onClick={() => onChange(null)}>
            還原範本預設
          </button>
        )}
      </div>
    </div>
  );
}

/** 字幕強調字的強調方式：每個選項畫一個小預覽 */
export function EmphasisPicker({ value, spec, onChange }: { value: Emphasis; spec?: TextStyleSpec; onChange: (v: Emphasis) => void }) {
  const hl = spec?.highlight ?? '#FFD400';
  const fill = spec && !/gradient|transparent/.test(spec.fill) ? spec.fill : '#FFFFFF';
  const demo: Record<Emphasis, React.CSSProperties> = {
    color: { color: hl },
    marker: { background: hl, color: spec?.highlightText ?? '#111', borderRadius: 3, padding: '0 3px' },
    underline: { color: fill, boxShadow: `inset 0 -5px 0 ${hl}` },
    pop: { color: hl, fontSize: '1.25em' },
    stroke: { color: fill, WebkitTextStroke: `1.5px ${hl}` },
  };
  return (
    <div className="emphasis-list">
      {EMPHASIS.map((k) => (
        <button key={k} className={value === k ? 'on' : ''} onClick={() => value !== k && onChange(k)}>
          <span className="emph-demo" style={{ fontFamily: FONT, fontWeight: 900 }}>
            講<span style={demo[k]}>重點</span>
          </span>
          <small>{EMPHASIS_NAMES[k]}</small>
        </button>
      ))}
    </div>
  );
}
