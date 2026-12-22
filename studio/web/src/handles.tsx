// 在預覽畫面上直接操作字卡：點字卡選取、拖曳移動（吸附中線與安全區邊緣，按住 ⌥ 不吸附）。
// 字卡由合成元件畫在 Player 裡（帶 data-item），這裡只負責量位置、畫選取框和參考線。
import { useEffect, useRef, useState } from 'react';
import { snapTextPos } from '../../src/model/snap.ts';
import type { SafeZone } from './api.ts';

export interface TextPos {
  x: number;
  y: number;
}

/** 吸附距離（畫面比例） */
const SNAP = 0.012;

export function TextHandles({
  screen,
  enabled,
  selected,
  zone,
  onSelect,
  onLive,
  onCommit,
}: {
  screen: React.RefObject<HTMLDivElement | null>;
  enabled: boolean;
  /** 目前選取的項目（只有文字項目在畫面上找得到） */
  selected: string | null;
  zone?: SafeZone;
  onSelect: (id: string) => void;
  /** 拖曳中：即時預覽的位置 */
  onLive: (id: string, pos: TextPos) => void;
  /** 放開：存檔 */
  onCommit: (id: string, pos: TextPos) => void;
}) {
  const [box, setBox] = useState<{ l: number; t: number; w: number; h: number } | null>(null);
  const [guides, setGuides] = useState<{ x?: number; y?: number }>({});
  const [dragging, setDragging] = useState(false);
  const cb = useRef({ onSelect, onLive, onCommit, zone });
  cb.current = { onSelect, onLive, onCommit, zone };

  // 量選取的字卡在畫面上的框；字卡有進場動畫、播放中會出現消失，所以每格量一次
  useEffect(() => {
    if (!enabled || !selected) {
      setBox(null);
      return;
    }
    let raf = 0;
    const tick = () => {
      const s = screen.current;
      const el = s?.querySelector(`[data-item="${selected}"]`);
      if (s && el) {
        const sr = s.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        const next = { l: r.left - sr.left, t: r.top - sr.top, w: r.width, h: r.height };
        setBox((b) => (b && Math.abs(b.l - next.l) < 0.5 && Math.abs(b.t - next.t) < 0.5 && Math.abs(b.w - next.w) < 0.5 && Math.abs(b.h - next.h) < 0.5 ? b : next));
      } else setBox(null);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [enabled, selected, screen]);

  // 按在字卡上：選取並開始拖曳（攔下來，不讓 Player 當成「點一下播放」）
  useEffect(() => {
    const s = screen.current;
    if (!s || !enabled) return;
    let suppressClick = false;
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const target = document
        .elementsFromPoint(e.clientX, e.clientY)
        .map((n) => n.closest<HTMLElement>('[data-item]'))
        .find((n): n is HTMLElement => Boolean(n && s.contains(n)));
      if (!target) return;
      e.preventDefault();
      e.stopPropagation();
      suppressClick = true;
      const id = target.dataset.item!;
      cb.current.onSelect(id);
      const sr = s.getBoundingClientRect();
      const r = target.getBoundingClientRect();
      const start = { x: (r.left + r.width / 2 - sr.left) / sr.width, y: (r.top + r.height / 2 - sr.top) / sr.height };
      const half = { w: r.width / 2 / sr.width, h: r.height / 2 / sr.height };
      let pos: TextPos | null = null;
      const move = (m: PointerEvent) => {
        if (!pos && Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 3) return;
        const raw = { x: start.x + (m.clientX - e.clientX) / sr.width, y: start.y + (m.clientY - e.clientY) / sr.height };
        const r2 = snapTextPos(raw.x, raw.y, half.w, half.h, m.altKey ? undefined : cb.current.zone, m.altKey ? -1 : SNAP);
        pos = { x: r2.x, y: r2.y };
        setDragging(true);
        setGuides({ x: r2.guideX, y: r2.guideY });
        cb.current.onLive(id, pos);
      };
      const up = () => {
        removeEventListener('pointermove', move);
        removeEventListener('pointerup', up);
        setDragging(false);
        setGuides({});
        if (pos) cb.current.onCommit(id, pos);
      };
      addEventListener('pointermove', move);
      addEventListener('pointerup', up);
    };
    const click = (e: MouseEvent) => {
      if (!suppressClick) return;
      suppressClick = false;
      e.preventDefault();
      e.stopPropagation();
    };
    s.addEventListener('pointerdown', down, true);
    s.addEventListener('click', click, true);
    return () => {
      s.removeEventListener('pointerdown', down, true);
      s.removeEventListener('click', click, true);
    };
  }, [enabled, screen]);

  if (!enabled) return null;
  return (
    <div className="text-handles">
      {guides.x !== undefined && <div className="guide v" style={{ left: `${guides.x * 100}%` }} />}
      {guides.y !== undefined && <div className="guide h" style={{ top: `${guides.y * 100}%` }} />}
      {box && (
        <div className={`text-box${dragging ? ' dragging' : ''}`} style={{ left: box.l - 4, top: box.t - 4, width: box.w + 8, height: box.h + 8 }}>
          {!dragging && <span className="text-box-tip">拖曳移動</span>}
        </div>
      )}
    </div>
  );
}

/**
 * 框選放大區域：在預覽畫面上拖一個框（或點一下＝以那裡為中心放大 2 倍）。
 * area 是畫面裡影片的範圍（框式版型時是畫面框），回傳的中心點和倍率都相對於這個範圍。
 */
export function RegionPicker({
  area,
  onPick,
  onCancel,
}: {
  /** 影片範圍（佔預覽畫面的比例） */
  area: { x: number; y: number; w: number; h: number };
  onPick: (r: { x: number; y: number; zoom: number }) => void;
  onCancel: () => void;
}) {
  const [drag, setDrag] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onCancel]);
  /** 滑鼠位置 → 影片範圍裡的比例（夾在 0–1） */
  const rel = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect();
    const clamp = (v: number) => Math.min(1, Math.max(0, v));
    return { x: clamp(((e.clientX - r.left) / r.width - area.x) / area.w), y: clamp(((e.clientY - r.top) / r.height - area.y) / area.h) };
  };
  const finish = () => {
    if (!drag) return;
    const w = Math.abs(drag.x1 - drag.x0);
    const h = Math.abs(drag.y1 - drag.y0);
    const cx = (drag.x0 + drag.x1) / 2;
    const cy = (drag.y0 + drag.y1) / 2;
    // 框太小當成點一下：放大 2 倍；否則放大到剛好裝下這個框
    const zoom = w < 0.04 && h < 0.04 ? 2 : Math.min(4, Math.max(1.1, 1 / Math.max(w, h)));
    setDrag(null);
    onPick({ x: Math.round(cx * 1000) / 1000, y: Math.round(cy * 1000) / 1000, zoom: Math.round(zoom * 100) / 100 });
  };
  const pct = (v: number) => `${v * 100}%`;
  const sel = drag && {
    left: area.x + Math.min(drag.x0, drag.x1) * area.w,
    top: area.y + Math.min(drag.y0, drag.y1) * area.h,
    width: Math.abs(drag.x1 - drag.x0) * area.w,
    height: Math.abs(drag.y1 - drag.y0) * area.h,
  };
  return (
    <div
      ref={box}
      className="region-picker"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        const p = rel(e);
        setDrag({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
      }}
      onPointerMove={(e) => drag && setDrag({ ...drag, x1: rel(e).x, y1: rel(e).y })}
      onPointerUp={finish}
    >
      <div className="region-area" style={{ left: pct(area.x), top: pct(area.y), width: pct(area.w), height: pct(area.h) }} />
      {sel && <div className="region-sel" style={{ left: pct(sel.left), top: pct(sel.top), width: pct(sel.width), height: pct(sel.height) }} />}
      <div className="region-tip">拖曳框出要放大的地方（點一下＝放大 2 倍）・Esc 取消</div>
    </div>
  );
}
