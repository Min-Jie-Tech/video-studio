// 多列時間軸：上方總覽列＋尺規，每條軌道一列（標頭有隱藏、靜音、獨奏、鎖定）；可以放大到逐格編輯。
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ACT_IDS, ACTS, cardNeeds, isWordFx } from '../../src/model/capfx.ts';
import { clipFrames } from '../../src/model/ops.ts';
import { type SnapKind, snapMove, type SnapPoint, snapResize } from '../../src/model/snap.ts';
import type { Project, TextTemplate, TrackRole } from '../../src/model/types.ts';
import type { ShortProps, VisualLayer } from '../../src/remotion/props.ts';
import { TEMPLATE_ANIM } from '../../src/remotion/styles.ts';
import type { UiTrack, UiTrackItem, UiTracks } from './api.ts';
import { actsOf, Slider } from './dock.tsx';
import { AnimPicker, StylePicker } from './textstyle.tsx';
import { Icon, Popover } from './ui.tsx';

const fmt = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
};

export const ROLE_OPTIONS: [TrackRole, string][] = [
  ['title', '標題字卡（文字）'],
  ['caption', '第二字幕（文字）'],
  ['broll', 'B-roll（影像）'],
  ['sticker', '貼圖（影像）'],
  ['bgm', 'BGM（音訊）'],
  ['sfx', '音效（音訊）'],
  ['voice', '配音（音訊）'],
];

type Block = { id: string; start: number; end: number; label: string; cls: string; selectable: boolean; hit?: number };

interface Row {
  key: string;
  label: string;
  kind: 'video' | 'text' | 'audio' | 'fx';
  blocks: Block[];
  track?: UiTrack;
  /** 內建虛擬軌：V1、T1、FX、A1 */
  builtin?: 'V1' | 'T1' | 'FX' | 'A1';
  missing?: number;
}

export interface TimelineActions {
  onSeek: (frame: number) => void;
  onSelect: (itemId: string | null) => void;
  onTrack: (patch: Record<string, unknown>) => void;
  onMain: (patch: { muted?: boolean; gainDb?: number }) => void;
  onCaptions: (enabled: boolean) => void;
  onAddTrack: (role: TrackRole) => void;
  /** 拖曳放下：新的開始影格（會改掛到最近的字） */
  onMoveItem: (itemId: string, frame: number) => void;
  /** 拖右邊緣：新的長度（影格） */
  onResizeItem: (itemId: string, frames: number) => void;
  /** 雙擊背景音樂：打開音樂剪輯器 */
  onEditMusic?: (itemId: string) => void;
}

interface Drag {
  id: string;
  mode: 'move' | 'resize';
  startX: number;
  dx: number;
  start: number;
  end: number;
  /** 音效打點離開始幾格：移動時讓打點對齊 */
  hit?: number;
  /** 按住 ⌥：不吸附 */
  free: boolean;
}

/** 拖到這麼近（像素）就吸附 */
const SNAP_PX = 10;
const SNAP_LABEL: Record<SnapKind, string> = { playhead: '播放頭', cut: '切點', beat: '拍點', item: '項目' };

function rowsOf(project: Project, props: ShortProps | null, tracks: UiTracks | null): Row[] {
  const layers = tracks?.tracks ?? [];
  const toBlocks = (t: UiTrack): Block[] =>
    t.items
      .filter((i) => i.state !== 'missing')
      .map((i) => ({
        id: i.id,
        start: i.at,
        end: i.until,
        label: i.text ?? (i.src ?? '').replace(/^lib:/, '').split('/').pop() ?? '',
        cls: `item kind-${t.kind}${t.role ? ` role-${t.role}` : ''}${i.state === 'snapped' ? ' snapped' : ''}`,
        selectable: true,
        hit: i.hit,
      }));
  const layerRow = (t: UiTrack): Row => ({
    key: t.id,
    label: `${t.id} ${t.name}`,
    kind: t.kind,
    blocks: toBlocks(t),
    track: t,
    missing: t.items.filter((i) => i.state === 'missing').length,
  });
  // 由上到下：文字軌（上層在上）→ 字幕 → 特效 → 影像軌 → 主軌 → 主軌原音 → 其他音軌
  const text = layers.filter((t) => t.kind === 'text').toReversed().map(layerRow);
  const video = layers.filter((t) => t.kind === 'video').toReversed().map(layerRow);
  const audio = layers.filter((t) => t.kind === 'audio').map(layerRow);
  let start = 0;
  const v1: Block[] = project.tracks.V1.map((c) => {
    const b = {
      id: c.id,
      start,
      end: start + clipFrames(c),
      label: `${c.locked ? '🔒' : ''}${c.zoom ? '⤢' : ''}${c.speed ? `${c.speed}×` : ''}${c.id}`,
      cls: `item main by-${c.by}`,
      selectable: true,
    };
    start = b.end;
    return b;
  });
  const acts = actsOf(props?.captions?.fx);
  const captions: Block[] = (props?.captions?.pages ?? []).map((pg) => ({
    id: pg.id,
    start: pg.start,
    end: pg.end,
    label: [...new Set(pg.words.flatMap((w) => acts.get(w.id) ?? []))].map((a) => `［${ACTS[a].name}］`).join('') + pg.words.map((w) => w.text).join(''),
    cls: 'item caption-page',
    selectable: false,
  }));
  const pops: Block[] = [
    ...(props?.focus ?? []).map((f) => ({ id: f.id, start: f.start, end: f.end, label: `🔍 ${f.zoom}×`, cls: 'item focus', selectable: false })),
    ...(props?.pops ?? []).map((pg) => ({ id: pg.id, start: pg.start, end: pg.end, label: pg.text, cls: 'item pop', selectable: false })),
  ];
  return [
    ...text,
    { key: 'T1', label: 'T1 自動字幕', kind: 'text', blocks: captions, builtin: 'T1' },
    { key: 'FX', label: 'FX 爆字・放大', kind: 'fx', blocks: pops, builtin: 'FX' },
    ...video,
    { key: 'V1', label: 'V1 主軌', kind: 'video', blocks: v1, builtin: 'V1' },
    { key: 'A1', label: 'A1 原音', kind: 'audio', blocks: v1.length ? [{ id: 'a1', start: 0, end: start, label: '', cls: 'item main-audio', selectable: false }] : [], builtin: 'A1' },
    ...audio,
  ];
}

function Toggle({ on, label, title, onClick }: { on: boolean; label: string; title: string; onClick: () => void }) {
  return (
    <button className={`tg${on ? ' on' : ''}`} title={title} onClick={onClick}>
      {label}
    </button>
  );
}

/** 時間碼 m:ss:ff（ff＝這一秒裡的第幾格） */
export function timecode(frame: number, fps: number): string {
  const f = Math.max(0, Math.round(frame));
  const sec = Math.floor(f / fps);
  return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}:${String(f % fps).padStart(2, '0')}`;
}

/** 軌道標頭寬度（捲動時固定在左邊） */
const HEAD_W = 150;
/** 最大放大：一格畫面 20 像素 */
const MAX_PX_PER_FRAME = 20;

/** 尺規刻度：主刻度間距至少 70 像素，次刻度對齊整格 */
function rulerSteps(pps: number, fps: number): { major: number; minor: number | null } {
  const steps = [1, 2, 5, 10].map((f) => f / fps).concat([0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300]);
  const major = steps.find((s) => s * pps >= 70) ?? 300;
  let minor: number | null = null;
  for (const div of [10, 5, 4, 2]) {
    const m = major / div;
    const frames = m * fps;
    if (frames >= 1 && Math.abs(frames - Math.round(frames)) < 1e-6 && m * pps >= 7) {
      minor = m;
      break;
    }
  }
  return { major, minor };
}

export interface TimelineApi {
  zoomIn(): void;
  zoomOut(): void;
  fit(): void;
}

export function MultiTimeline({
  project,
  props,
  tracks,
  playhead,
  selected,
  actions,
  api,
  extra,
}: {
  project: Project;
  props: ShortProps | null;
  tracks: UiTracks | null;
  playhead: number | null;
  selected: string | null;
  actions: TimelineActions;
  /** 讓外面（快捷鍵）可以放大縮小 */
  api?: React.MutableRefObject<TimelineApi | null>;
  /** 工具列最右邊的額外按鈕（例如隱藏時間軸） */
  extra?: ReactNode;
}) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const justDragged = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const [viewW, setViewW] = useState(900);
  const [scrollLeft, setScrollLeft] = useState(0);
  /** 每秒幾像素；null＝符合寬度 */
  const [zoom, setZoom] = useState<number | null>(null);
  const anchor = useRef<{ sec: number; x: number } | null>(null);
  const scrubbing = useRef(false);

  const fps = project.fps;
  const rows = rowsOf(project, props, tracks);
  const totalFrames = Math.max(1, props?.durationInFrames ?? 0);
  const totalSec = totalFrames / fps;
  const visW = Math.max(120, viewW - HEAD_W);
  const fitPps = (visW - 24) / totalSec;
  const maxPps = Math.max(fitPps, fps * MAX_PX_PER_FRAME);
  const clampPps = (v: number) => Math.min(maxPps, Math.max(fitPps, v));
  const pps = clampPps(zoom ?? fitPps);
  const fitted = pps <= fitPps * 1.001;
  const contentW = fitted ? visW : totalSec * pps + 60;
  const xOf = (frame: number) => (frame / fps) * pps;
  const frameAt = (px: number) => Math.min(totalFrames - 1, Math.max(0, Math.round((px / pps) * fps)));
  const captionsOn = props?.captions !== null && props?.captions !== undefined;
  const main = tracks?.main ?? { gainDb: 0, muted: false };

  // 量可見寬度
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setViewW(el.clientWidth));
    ro.observe(el);
    setViewW(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  /** 放大縮小，並讓 anchorX（可見區域內的位置）底下的時間點保持不動 */
  const zoomTo = (next: number, anchorX?: number) => {
    const el = scroller.current;
    if (!el) return;
    const ph = playhead !== null ? xOf(playhead) - el.scrollLeft : null;
    const ax = anchorX ?? (ph !== null && ph >= 0 && ph <= visW ? ph : visW / 2);
    anchor.current = { sec: (el.scrollLeft + ax) / pps, x: ax };
    const v = clampPps(next);
    setZoom(v <= fitPps * 1.001 ? null : v);
  };
  const zoomRef = useRef(zoomTo);
  zoomRef.current = zoomTo;
  const ppsRef = useRef(pps);
  ppsRef.current = pps;

  useLayoutEffect(() => {
    const a = anchor.current;
    const el = scroller.current;
    if (!a || !el) return;
    anchor.current = null;
    el.scrollLeft = Math.max(0, a.sec * pps - a.x);
  }, [pps]);

  if (api) {
    api.current = {
      zoomIn: () => zoomTo(pps * 1.5),
      zoomOut: () => zoomTo(pps / 1.5),
      fit: () => setZoom(null),
    };
  }

  // ⌘／Ctrl＋滾輪、觸控板雙指縮放：以游標位置為中心放大縮小
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      zoomRef.current(ppsRef.current * Math.exp(-e.deltaY * 0.01), Math.max(0, e.clientX - rect.left - HEAD_W));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  // 播放頭跑出可見範圍時跟著捲動（自己拖尺規時不跳）
  useEffect(() => {
    const el = scroller.current;
    if (!el || playhead === null || drag || scrubbing.current) return;
    const px = (playhead / fps) * ppsRef.current;
    const w = el.clientWidth - HEAD_W;
    if (px < el.scrollLeft || px > el.scrollLeft + w - 24) el.scrollLeft = Math.max(0, px - w * 0.1);
  }, [playhead]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 在尺規或總覽列上拖：即時移動播放頭 */
  const scrub = (toFrame: (e: React.PointerEvent<HTMLDivElement>) => number) => ({
    onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      scrubbing.current = true;
      actions.onSeek(toFrame(e));
    },
    onPointerMove: (e: React.PointerEvent<HTMLDivElement>) => scrubbing.current && actions.onSeek(toFrame(e)),
    onPointerUp: () => {
      scrubbing.current = false;
    },
  });

  /** 吸附點：播放頭、主軌切點（含開頭結尾）、背景音樂的拍點、其他項目的頭尾 */
  const snapPoints = (exclude: string): SnapPoint[] => {
    const pts: SnapPoint[] = playhead !== null ? [{ frame: Math.round(playhead), kind: 'playhead' }] : [];
    pts.push({ frame: 0, kind: 'cut' });
    for (const b of props?.beats ?? []) pts.push({ frame: b.frame, kind: 'beat' });
    for (const b of rows.find((r) => r.builtin === 'V1')?.blocks ?? []) pts.push({ frame: b.end, kind: 'cut' });
    for (const r of rows) {
      if (!r.track) continue;
      for (const b of r.blocks) if (b.id !== exclude) pts.push({ frame: b.start, kind: 'item' }, { frame: b.end, kind: 'item' });
    }
    return pts;
  };
  /** 拖曳中的位置（已吸附）；放開時用同一個算法，所以看到的就是放下的位置 */
  const placeDrag = (d: Drag) => {
    const df = (d.dx / pps) * fps;
    const pts = d.free ? [] : snapPoints(d.id);
    const threshold = SNAP_PX / (pps / fps);
    if (d.mode === 'move') {
      const r = snapMove(d.start + df, d.end - d.start, pts, threshold, d.hit);
      return { start: r.start, end: r.start + (d.end - d.start), point: r.point };
    }
    const r = snapResize(d.start, d.end + df, pts, threshold);
    return { start: d.start, end: r.end, point: r.point };
  };
  const dragPos = drag && Math.abs(drag.dx) >= 4 ? placeDrag(drag) : null;

  // 尺規：只畫看得到的範圍
  const { major, minor } = rulerSteps(pps, fps);
  const fromSec = Math.max(0, (scrollLeft - 100) / pps);
  const toSec = Math.min(totalSec, (scrollLeft + visW + 100) / pps);
  const ticks: { sec: number; major: boolean }[] = [];
  const step = minor ?? major;
  for (let i = Math.floor(fromSec / step); i * step <= toSec + 1e-9; i++) {
    const sec = i * step;
    const isMajor = Math.abs(sec / major - Math.round(sec / major)) < 1e-6;
    ticks.push({ sec, major: isMajor });
  }
  const beats = props?.beats ?? [];
  const beatPx = beats.length > 1 ? ((beats.at(-1)!.frame - beats[0]!.frame) / (beats.length - 1) / fps) * pps : 0;
  const beatMarks = beats.filter((b) => b.frame / fps >= fromSec && b.frame / fps <= toSec && (beatPx >= 5 || b.pos === 0));
  const tickLabel = (sec: number) => {
    const f = Math.round(sec * fps);
    if (major >= 1 || f % fps === 0) {
      const s = Math.round(sec);
      return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    }
    return `${f % fps}f`;
  };

  // 總覽列：整支影片、目前看得到的範圍、播放頭
  const v1 = rows.find((r) => r.builtin === 'V1');
  const pct = (frame: number) => `${(frame / totalFrames) * 100}%`;
  const winL = fitted ? 0 : scrollLeft / pps / totalSec;
  const winW = fitted ? 1 : Math.min(1, visW / pps / totalSec);
  const zoomLog = (v: number) => Math.log(v);
  const sliderMax = 1000;
  const toSlider = (v: number) => (fitPps >= maxPps ? 0 : Math.round(((zoomLog(v) - zoomLog(fitPps)) / (zoomLog(maxPps) - zoomLog(fitPps))) * sliderMax));
  const fromSlider = (n: number) => Math.exp(zoomLog(fitPps) + (n / sliderMax) * (zoomLog(maxPps) - zoomLog(fitPps)));

  return (
    <div className="tl">
      <div className="tl-bar">
        <span className="tl-time" title="播放頭位置／總長度（分:秒:格）">
          <strong>{timecode(playhead ?? 0, fps)}</strong>
          <small>／{timecode(totalFrames, fps)}</small>
        </span>
        <div
          className="tl-overview"
          title="整支影片：框起來的是目前看得到的範圍，點或拖可以移動播放頭"
          {...scrub((e) => {
            const r = e.currentTarget.getBoundingClientRect();
            return frameAt((((e.clientX - r.left) / r.width) * totalSec * pps));
          })}
        >
          {v1?.blocks.map((b) => (
            <span key={b.id} className={`ov-clip ${b.cls}`} style={{ left: pct(b.start), width: pct(b.end - b.start) }} />
          ))}
          {!fitted && <span className="ov-window" style={{ left: `${winL * 100}%`, width: `${winW * 100}%` }} />}
          {playhead !== null && <span className="ov-playhead" style={{ left: pct(playhead) }} />}
        </div>
        <div className="tl-zoom" role="group" aria-label="時間軸縮放">
          <button className="icon-btn" onClick={() => zoomTo(pps / 1.5)} disabled={fitted} title="縮小（-）" aria-label="縮小">
            <Icon name="zoomOut" size={16} />
          </button>
          <input
            type="range"
            min={0}
            max={sliderMax}
            value={toSlider(pps)}
            onChange={(e) => zoomTo(fromSlider(Number(e.target.value)))}
            title="時間軸縮放（⌘＋滾輪、觸控板雙指也可以）"
            aria-label="時間軸縮放"
          />
          <button className="icon-btn" onClick={() => zoomTo(pps * 1.5)} disabled={pps >= maxPps} title="放大（+）" aria-label="放大">
            <Icon name="zoomIn" size={16} />
          </button>
          <button className="icon-btn" onClick={() => setZoom(null)} disabled={fitted} title="整支影片符合寬度（0）" aria-label="符合寬度">
            <Icon name="fit" size={16} />
          </button>
        </div>
        <Popover
          align="right"
          buttonClass="small"
          title="新增軌道"
          button={
            <>
              <Icon name="plus" size={14} />
              <span className="hide-narrow">軌道</span>
            </>
          }
        >
          {(close) => (
            <div className="menu">
              <div className="menu-label">新增軌道</div>
              {ROLE_OPTIONS.map(([v, label]) => (
                <button
                  key={v}
                  className="menu-item"
                  onClick={() => {
                    close();
                    actions.onAddTrack(v);
                  }}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </Popover>
        {extra}
      </div>

      <div className="tl-scroll" ref={scroller} onScroll={(e) => setScrollLeft(e.currentTarget.scrollLeft)}>
        <div className="tl-canvas" style={{ width: HEAD_W + contentW }}>
          {/* 尺規：點或拖曳移動播放頭 */}
          <div className="tl-ruler-row">
            <div className="tl-corner">{fitted ? '整支' : `${Math.round((pps / fitPps) * 100)}%`}</div>
            <div
              className="tl-ruler"
              style={{ width: contentW }}
              {...scrub((e) => frameAt(e.clientX - e.currentTarget.getBoundingClientRect().left))}
            >
              {ticks.map((t) => (
                <span key={t.sec} className={`tick${t.major ? ' major' : ''}`} style={{ left: t.sec * pps }}>
                  {t.major && <span className="tick-label">{tickLabel(t.sec)}</span>}
                </span>
              ))}
              {/* 背景音樂的拍點：重拍長一點；拍子太密（縮得很小）時只畫重拍 */}
              {beatMarks.map((b) => (
                <span key={b.frame} className={`beat-mark${b.pos === 0 ? ' down' : ''}`} style={{ left: xOf(b.frame) }} />
              ))}
              {playhead !== null && <span className="tl-playhead-knob" style={{ left: xOf(playhead) }} />}
            </div>
          </div>

          {rows.map((r) => (
            <div key={r.key} className={`mt-row kind-${r.kind}${r.builtin === 'V1' ? ' main-row' : ''}`} style={{ gridTemplateColumns: `${HEAD_W}px ${contentW}px` }}>
              <div className="mt-head" title={r.label}>
                <span className="mt-name">{r.label}</span>
                {r.missing ? (
                  <span className="warn" title="錨定的內容已被剪掉的項目">
                    ⚠{r.missing}
                  </span>
                ) : null}
                <span className="mt-tools">
                  {r.builtin === 'T1' && <Toggle on={!captionsOn} label="👁" title="隱藏字幕" onClick={() => actions.onCaptions(!captionsOn)} />}
                  {r.builtin === 'A1' && <Toggle on={main.muted} label="M" title="靜音" onClick={() => actions.onMain({ muted: !main.muted })} />}
                  {r.track && r.track.kind !== 'audio' && (
                    <Toggle on={Boolean(r.track.hidden)} label="👁" title="隱藏" onClick={() => actions.onTrack({ track: r.track!.id, hidden: !r.track!.hidden })} />
                  )}
                  {r.track?.kind === 'audio' && (
                    <>
                      <Toggle on={Boolean(r.track.muted)} label="M" title="靜音" onClick={() => actions.onTrack({ track: r.track!.id, muted: !r.track!.muted })} />
                      <Toggle on={Boolean(r.track.solo)} label="S" title="獨奏" onClick={() => actions.onTrack({ track: r.track!.id, solo: !r.track!.solo })} />
                    </>
                  )}
                  {r.track && (
                    <Toggle on={Boolean(r.track.locked)} label="🔒" title="鎖定（Claude 不能改）" onClick={() => actions.onTrack({ track: r.track!.id, locked: !r.track!.locked })} />
                  )}
                </span>
              </div>
              <div
                className={`mt-body${r.track?.hidden || r.track?.muted || (r.builtin === 'T1' && !captionsOn) || (r.builtin === 'A1' && main.muted) ? ' off' : ''}`}
                onClick={(e) => {
                  actions.onSeek(frameAt(e.clientX - e.currentTarget.getBoundingClientRect().left));
                  actions.onSelect(null);
                }}
              >
                {r.blocks.map((b) => {
                  // 拖曳中：顯示吸附後的新位置
                  const d = drag?.id === b.id ? drag : null;
                  const start = d && dragPos ? dragPos.start : b.start;
                  const end = d && dragPos ? dragPos.end : b.end;
                  const draggable = Boolean(r.track && !r.track.locked && b.selectable);
                  return (
                    <div
                      key={b.id}
                      className={`${b.cls}${selected === b.id ? ' selected' : ''}${draggable ? ' draggable' : ''}${d ? ' dragging' : ''}`}
                      style={{ left: xOf(start), width: Math.max(3, xOf(end - start)) }}
                      title={`${b.id}｜${b.label}｜${timecode(b.start, fps)}–${timecode(b.end, fps)}${draggable ? '｜拖曳移動、拖右邊緣改長度；靠近播放頭、切點、拍點會自動吸附（按住 ⌥ 不吸附）' : ''}${r.track?.role === 'bgm' ? '｜雙擊剪輯音樂（選段落、長度）' : ''}`}
                      onPointerDown={(e) => {
                        if (!draggable) return;
                        e.stopPropagation();
                        const rect = e.currentTarget.getBoundingClientRect();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        setDrag({ id: b.id, mode: e.clientX > rect.right - 8 ? 'resize' : 'move', startX: e.clientX, dx: 0, start: b.start, end: b.end, hit: b.hit, free: e.altKey });
                      }}
                      onPointerMove={(e) => d && setDrag({ ...d, dx: e.clientX - d.startX, free: e.altKey })}
                      onPointerUp={(e) => {
                        if (!d) return;
                        setDrag(null);
                        const final = { ...d, dx: e.clientX - d.startX, free: e.altKey };
                        if (Math.abs(final.dx) < 4) return;
                        justDragged.current = true;
                        const pos = placeDrag(final);
                        if (d.mode === 'move') {
                          if (pos.start !== b.start) actions.onMoveItem(b.id, pos.start);
                        } else if (pos.end !== b.end) actions.onResizeItem(b.id, pos.end - pos.start);
                      }}
                      onClick={(e) => {
                        if (!b.selectable) return;
                        e.stopPropagation();
                        if (justDragged.current) {
                          justDragged.current = false;
                          return;
                        }
                        actions.onSelect(b.id);
                        actions.onSeek(b.start);
                      }}
                      onDoubleClick={r.track?.role === 'bgm' && actions.onEditMusic ? () => actions.onEditMusic!(b.id) : undefined}
                    >
                      {b.hit !== undefined && <i className="hit-mark" style={{ left: xOf(b.hit) }} title="音效打點" />}
                      {b.label}
                    </div>
                  );
                })}
              </div>
            </div>
          ))}

          {/* 播放頭：貫穿所有軌道（把手在尺規上，拖尺規就能移動） */}
          {playhead !== null && <div className={`tl-playhead${dragPos?.point?.kind === 'playhead' ? ' snapped' : ''}`} style={{ left: HEAD_W + xOf(playhead) }} />}
          {/* 拖曳中：吸附參考線＋目前位置 */}
          {dragPos?.point && dragPos.point.kind !== 'playhead' && <div className="tl-snap" style={{ left: HEAD_W + xOf(dragPos.point.frame) }} />}
          {dragPos && (
            <div className="tl-drag-tip" style={{ left: HEAD_W + xOf(drag?.mode === 'resize' ? dragPos.end : dragPos.start) }}>
              {timecode(drag?.mode === 'resize' ? dragPos.end : dragPos.start, fps)}
              {dragPos.point && `・吸附${SNAP_LABEL[dragPos.point.kind]}`}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

// ── 屬性面板 ────────────────────────────────────────────────

const POS_PRESETS: [string, number][] = [
  ['上方', 0.16],
  ['中上', 0.3],
  ['正中', 0.5],
  ['下方', 0.74],
];

/** 字卡在畫面上的位置與大小：快速位置、水平／垂直微調、大小；也可以直接在預覽上拖 */
function TextPlacement({ item, templateY, onPatch }: { item: UiTrackItem; templateY?: number; onPatch: (fields: Record<string, unknown>) => void }) {
  const x = item.pos?.x ?? 0.5;
  const y = item.pos?.y ?? templateY ?? 0.3;
  const pct = (v: number) => `${Math.round(v * 100)}%`;
  return (
    <div className="placement">
      <div className="field-row">
        <span className="muted">畫面位置{item.pos ? '' : '（範本預設）'}</span>
        {item.pos && (
          <button className="small" onClick={() => onPatch({ pos: null })}>
            回到範本位置
          </button>
        )}
      </div>
      <div className="pos-presets">
        {POS_PRESETS.map(([label, py]) => (
          <button key={label} className={`small${item.pos && Math.abs(item.pos.y - py) < 0.005 && Math.abs(item.pos.x - 0.5) < 0.005 ? ' on' : ''}`} onClick={() => onPatch({ pos: { x: 0.5, y: py } })}>
            {label}
          </button>
        ))}
      </div>
      <Slider label="水平" value={x} min={0.05} max={0.95} format={pct} onCommit={(v) => onPatch({ pos: { x: v, y } })} />
      <Slider label="垂直" value={y} min={0.05} max={0.95} format={pct} onCommit={(v) => onPatch({ pos: { x, y: v } })} />
      <Slider label="大小" value={item.scale ?? 1} min={0.5} max={2} step={0.05} format={pct} onCommit={(v) => onPatch({ scale: v })} />
      <p className="muted">也可以在預覽畫面上點字卡直接拖曳；靠近中線、安全區邊緣會吸附（按住 ⌥ 不吸附）。</p>
    </div>
  );
}

const BOX_PRESETS: [string, { x: number; y: number; w: number; h: number } | null][] = [
  ['全螢幕', null],
  ['右上子母畫面', { x: 0.5, y: 0.1, w: 0.42, h: 0.24 }],
  ['左上子母畫面', { x: 0.06, y: 0.1, w: 0.42, h: 0.24 }],
  ['上半部', { x: 0, y: 0, w: 1, h: 0.5 }],
  ['下半部', { x: 0, y: 0.5, w: 1, h: 0.5 }],
];

const TEMPLATES: [TextTemplate, string][] = [
  ['headline', '常駐標題（大字、可兩行）'],
  ['hook', 'Hook 字卡'],
  ['title', '標題'],
  ['label', '小標籤'],
  ['subtitle', '第二字幕'],
];

export function ItemInspector({
  project,
  item,
  track,
  fps,
  anchorTarget,
  templateY,
  visual,
  siblings,
  onPatch,
  onRemove,
  onEditMusic,
}: {
  project: string;
  item: UiTrackItem;
  track: UiTrack;
  fps: number;
  /** 合成資料裡的這個文字項目（解析後的花字樣式、動畫） */
  visual?: Extract<VisualLayer, { kind: 'text' }>;
  /** 文字範本預設的高度（沒有自訂位置時顯示用） */
  templateY?: number;
  /** 「改掛到播放位置」要掛的字 */
  anchorTarget?: string;
  /** 同種類的其他軌道（可以把項目移過去） */
  siblings: { id: string; name: string }[];
  onPatch: (fields: Record<string, unknown>) => void;
  onRemove: () => void;
  /** 背景音樂：打開音樂剪輯器 */
  onEditMusic?: () => void;
}) {
  const [text, setText] = useState(item.text ?? '');
  useEffect(() => setText(item.text ?? ''), [item.id, item.text]);
  const seconds = (item.until - item.at) / fps;
  const boxName = BOX_PRESETS.find(([, b]) => JSON.stringify(b) === JSON.stringify(item.box ?? null))?.[0] ?? '自訂';
  const anchor =
    item.start.type === 'word' ? item.start.word : item.start.type === 'clip' ? item.start.clip : item.start.type === 'time' ? `${fmt(item.start.frame / fps)}（絕對）` : item.start.type === 'start' ? '開頭' : '結尾';
  return (
    <section className="panel inspector">
      <h3>
        {item.id}｜{track.name}
      </h3>
      <p className="muted">
        {fmt(item.at / fps)}–{fmt(item.until / fps)}（{seconds.toFixed(1)} 秒）｜掛在 {anchor}
        {item.state === 'snapped' && <span className="warn">｜字被剪掉，已貼齊下一個字</span>}
        {item.state === 'missing' && <span className="warn">｜錨定的內容已被剪掉，不會出現</span>}
      </p>
      {track.kind === 'text' && (
        <>
          <textarea
            className="item-text"
            rows={Math.min(4, Math.max(2, text.split('\n').length))}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim() && onPatch({ text: text.trim() })}
            onBlur={() => text.trim() && text !== item.text && onPatch({ text: text.trim() })}
          />
          <p className="muted">Enter 換行；用【】包起來的字會變色，例如：3 個【剪輯】技巧</p>
          <select value={item.template ?? 'title'} onChange={(e) => onPatch({ template: e.target.value })}>
            {TEMPLATES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
          <div className="row wrap">
            {item.end?.type === 'end' ? (
              <button className="small" onClick={() => onPatch({ end: null })}>
                改回一般長度
              </button>
            ) : (
              <button className="small" onClick={() => onPatch({ end: 'end' })} title="常駐標題通常整支都在">
                延長到整支影片
              </button>
            )}
          </div>
          <TextPlacement item={item} templateY={templateY} onPatch={onPatch} />
          <div className="field-row muted">花字</div>
          <StylePicker project={project} value={item.style} sample={(item.text ?? '').includes('【') ? '花【字】' : undefined} onChange={(style) => onPatch({ style })} />
          <div className="field-row muted">動畫</div>
          <AnimPicker
            value={item.anim}
            fallback={item.anim ? TEMPLATE_ANIM[item.template ?? 'title'] : (visual?.anim ?? TEMPLATE_ANIM[item.template ?? 'title'])}
            spec={visual?.styleSpec}
            text={item.text ?? ''}
            onChange={(anim) => onPatch({ anim })}
          />
          <div className="field-row muted">字的特效（和字幕的合起來，一支片最多 3 次）</div>
          <div className="chips acts">
            <button className={item.fx ? '' : 'on'} onClick={() => onPatch({ fx: null })}>
              沒有
            </button>
            {ACT_IDS.filter(isWordFx).map((a) => (
              <button key={a} className={item.fx === a ? 'on' : ''} title={ACTS[a].hint} onClick={() => onPatch({ fx: a })}>
                {ACTS[a].name}
              </button>
            ))}
          </div>
          {item.fx && seconds < cardNeeds(item.fx) && <p className="warn">只停 {seconds.toFixed(1)} 秒，{ACTS[item.fx].name}來不及演：至少停 {cardNeeds(item.fx)} 秒</p>}
        </>
      )}
      {track.kind === 'video' && (
        <>
          <label className="field">
            位置
            <select
              value={boxName}
              onChange={(e) => onPatch({ box: BOX_PRESETS.find(([n]) => n === e.target.value)?.[1] ?? null })}
            >
              {BOX_PRESETS.map(([n]) => (
                <option key={n}>{n}</option>
              ))}
              {boxName === '自訂' && <option>自訂</option>}
            </select>
          </label>
          <label className="field">
            遮罩
            <select value={item.mask ?? 'none'} onChange={(e) => onPatch({ mask: e.target.value })}>
              <option value="none">無</option>
              <option value="rounded">圓角</option>
              <option value="circle">圓形</option>
            </select>
          </label>
          <label className="field">
            透明度 {Math.round((item.opacity ?? 1) * 100)}%
            <input type="range" min={0.1} max={1} step={0.05} defaultValue={item.opacity ?? 1} onPointerUp={(e) => onPatch({ opacity: Number((e.target as HTMLInputElement).value) })} />
          </label>
        </>
      )}
      {track.kind === 'audio' && (
        <>
          {onEditMusic && (
            <button className="primary full" onClick={onEditMusic} title="選要用音樂的哪一段、用多長、淡入淡出（也可以在時間軸雙擊音樂）">
              <Icon name="music" size={14} /> 剪輯音樂（選段落、長度）
            </button>
          )}
          <label className="field">
            音量 {item.gainDb ?? 0} dB
            <input type="range" min={-30} max={6} step={1} defaultValue={item.gainDb ?? 0} onPointerUp={(e) => onPatch({ gainDb: Number((e.target as HTMLInputElement).value) })} />
          </label>
          <label className="field">
            淡入（毫秒）
            <input type="number" min={0} step={100} defaultValue={item.fadeInMs ?? 0} onBlur={(e) => onPatch({ fadeInMs: Number(e.target.value) })} />
          </label>
          <label className="field">
            淡出（毫秒）
            <input type="number" min={0} step={100} defaultValue={item.fadeOutMs ?? 0} onBlur={(e) => onPatch({ fadeOutMs: Number(e.target.value) })} />
          </label>
          <label className="check">
            <input type="checkbox" checked={Boolean(item.loop)} onChange={(e) => onPatch({ loop: e.target.checked })} />
            循環播放
          </label>
        </>
      )}
      {!item.end && !item.loop && (
        <label className="field">
          長度（秒）
          <input type="number" min={0.1} step={0.1} defaultValue={seconds.toFixed(1)} onBlur={(e) => onPatch({ durationMs: Math.round(Number(e.target.value) * 1000) })} />
        </label>
      )}
      {siblings.length > 0 && (
        <label className="field">
          軌道
          <select value={track.id} onChange={(e) => onPatch({ track: e.target.value })}>
            <option value={track.id}>
              {track.id} {track.name}
            </option>
            {siblings.map((t) => (
              <option key={t.id} value={t.id}>
                {t.id} {t.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="row wrap">
        <button disabled={!anchorTarget} onClick={() => onPatch({ at: anchorTarget })} title="改掛到播放頭所在的字">
          掛到播放位置
        </button>
        <button onClick={() => onPatch({ locked: !item.locked })}>{item.locked ? '解鎖' : '鎖定'}</button>
        <button className="danger" onClick={onRemove}>
          刪除
        </button>
      </div>
    </section>
  );
}
