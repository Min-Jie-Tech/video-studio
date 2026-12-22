// 音樂剪輯器：一首長的歌要用哪一段、用多長。上面是整首的波形，下面是選取段落的放大波形；
// 拖曳選取框移動段落、拖兩邊改長度（吸附小節第一拍，按住 ⌥ 不吸附），點波形＝從那裡開始；可以試聽、設淡入淡出。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { MusicSection } from '../../src/model/music.ts';
import { api, type MusicInfo } from './api.ts';
import { Slider, Switch } from './dock.tsx';
import { Icon, Modal } from './ui.tsx';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** 秒 → m:ss.s */
export const mss = (sec: number) => {
  const s = Math.max(0, sec);
  return `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;
};

interface Sel {
  from: number;
  length: number;
}

type DragMode = 'move' | 'start' | 'end';

/** 一條波形：view 是看得到的時間範圍（秒） */
function Wave({
  info,
  view,
  sel,
  fade,
  playhead,
  height,
  detail,
  canResize,
  onChange,
  onCommit,
}: {
  info: MusicInfo;
  view: [number, number];
  sel: Sel;
  fade: { inMs: number; outMs: number };
  playhead: number | null;
  height: number;
  detail?: boolean;
  /** false：長度固定（跟著影片），拖邊緣也是整段移動 */
  canResize: boolean;
  onChange: (sel: Sel) => void;
  onCommit?: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  const [hover, setHover] = useState<DragMode | null>(null);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  const [v0, v1] = view;
  const xOf = (t: number) => ((t - v0) / (v1 - v0)) * width;
  const tOf = (x: number) => v0 + (x / width) * (v1 - v0);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const dpr = window.devicePixelRatio || 1;
    c.width = Math.round(width * dpr);
    c.height = Math.round(height * dpr);
    const g = c.getContext('2d')!;
    g.scale(dpr, dpr);
    g.clearRect(0, 0, width, height);
    const mid = height / 2;
    const per = info.peaks.length / info.duration;
    const s0 = sel.from;
    const s1 = sel.from + sel.length;
    // 小節線（放大圖再畫每一拍）
    g.lineWidth = 1;
    if (detail) {
      g.strokeStyle = 'rgba(255,255,255,0.06)';
      for (const b of info.beats) if (b >= v0 && b <= v1) g.strokeRect(Math.round(xOf(b)) + 0.5, 0, 0, height);
    }
    g.strokeStyle = detail ? 'rgba(62,207,142,0.35)' : 'rgba(255,255,255,0.08)';
    for (const d of info.downbeats) if (d >= v0 && d <= v1) g.strokeRect(Math.round(xOf(d)) + 0.5, 0, 0, height);
    // 波形：每一欄取這段時間的最大振幅
    for (let x = 0; x < width; x++) {
      const a = Math.floor(tOf(x) * per);
      const b = Math.max(a + 1, Math.floor(tOf(x + 1) * per));
      let m = 0;
      for (let i = Math.max(0, a); i < Math.min(info.peaks.length, b); i++) m = Math.max(m, info.peaks[i]!);
      const t = tOf(x + 0.5);
      const inside = t >= s0 && t <= s1;
      g.fillStyle = inside ? '#ffd400' : '#4b5160';
      const h = Math.max(1, m * (height - 6));
      g.fillRect(x, mid - h / 2, 1, h);
    }
    // 選取框：外面壓暗、淡入淡出的斜線、兩邊把手
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(0, 0, Math.max(0, xOf(s0)), height);
    g.fillRect(xOf(s1), 0, Math.max(0, width - xOf(s1)), height);
    g.fillStyle = 'rgba(18,19,22,0.55)';
    const fi = fade.inMs / 1000;
    const fo = fade.outMs / 1000;
    if (fi > 0) {
      g.beginPath();
      g.moveTo(xOf(s0), 0);
      g.lineTo(xOf(s0 + fi), 0);
      g.lineTo(xOf(s0), height);
      g.closePath();
      g.fill();
    }
    if (fo > 0) {
      g.beginPath();
      g.moveTo(xOf(s1), 0);
      g.lineTo(xOf(s1 - fo), 0);
      g.lineTo(xOf(s1), height);
      g.closePath();
      g.fill();
    }
    g.strokeStyle = '#ffd400';
    g.lineWidth = 2;
    g.strokeRect(xOf(s0), 1, xOf(s1) - xOf(s0), height - 2);
    g.fillStyle = '#ffd400';
    g.fillRect(xOf(s0) - 3, mid - 12, 6, 24);
    g.fillRect(xOf(s1) - 3, mid - 12, 6, 24);
    // 建議段落的起點（整首圖上的小三角形）
    if (!detail) {
      g.fillStyle = '#3ecf8e';
      for (const s of info.sections) {
        const x = xOf(s.start);
        g.beginPath();
        g.moveTo(x - 5, 0);
        g.lineTo(x + 5, 0);
        g.lineTo(x, 7);
        g.closePath();
        g.fill();
      }
    }
    // 時間刻度
    g.fillStyle = 'rgba(232,233,236,0.55)';
    g.font = '10px -apple-system, sans-serif';
    const span = v1 - v0;
    const step = span > 120 ? 30 : span > 40 ? 10 : span > 15 ? 5 : 1;
    for (let t = Math.ceil(v0 / step) * step; t <= v1; t += step) g.fillText(mss(t).replace(/\.\d$/, ''), xOf(t) + 3, height - 3);
    if (playhead !== null && playhead >= v0 && playhead <= v1) {
      g.fillStyle = '#ffffff';
      g.fillRect(xOf(playhead) - 1, 0, 2, height);
    }
  });

  const drag = useRef<{ mode: DragMode; x0: number; sel: Sel; moved: boolean } | null>(null);
  const modeAt = (x: number): DragMode | 'outside' => {
    const a = xOf(sel.from);
    const b = xOf(sel.from + sel.length);
    if (Math.abs(x - a) <= 7) return 'start';
    if (Math.abs(x - b) <= 7) return 'end';
    return x > a && x < b ? 'move' : 'outside';
  };
  /** 吸附小節第一拍（距離 8 像素內） */
  const snap = (t: number, alt: boolean) => {
    if (alt) return t;
    const max = (8 / width) * (v1 - v0);
    let best = t;
    let dist = max;
    for (const d of info.downbeats) {
      if (Math.abs(d - t) <= dist) {
        dist = Math.abs(d - t);
        best = d;
      }
    }
    return best;
  };
  const place = (from: number, length: number): Sel => {
    const len = clamp(length, 1, info.duration);
    return { from: clamp(from, 0, Math.max(0, info.duration - Math.min(len, info.duration))), length: len };
  };

  return (
    <div
      ref={box}
      className={`wave${detail ? ' detail' : ''}`}
      style={{ height, cursor: hover === 'move' ? 'grab' : hover ? 'ew-resize' : 'pointer' }}
      onPointerDown={(e) => {
        const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
        const m = modeAt(x);
        e.currentTarget.setPointerCapture(e.pointerId);
        if (m === 'outside') {
          // 點波形：段落從這裡開始
          const next = place(snap(tOf(x), e.altKey), sel.length);
          onChange(next);
          drag.current = { mode: 'move', x0: x, sel: next, moved: true };
          return;
        }
        drag.current = { mode: canResize ? m : 'move', x0: x, sel, moved: false };
      }}
      onPointerMove={(e) => {
        const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
        const d = drag.current;
        if (!d) {
          const m = modeAt(x);
          setHover(m === 'outside' ? null : canResize || m === 'move' ? m : 'move');
          return;
        }
        const dt = ((x - d.x0) / width) * (v1 - v0);
        if (Math.abs(x - d.x0) > 2) d.moved = true;
        const end0 = d.sel.from + d.sel.length;
        if (d.mode === 'move') onChange(place(snap(d.sel.from + dt, e.altKey), d.sel.length));
        else if (d.mode === 'start') {
          const from = clamp(snap(d.sel.from + dt, e.altKey), 0, end0 - 1);
          onChange(place(from, end0 - from));
        } else onChange(place(d.sel.from, snap(end0 + dt, e.altKey) - d.sel.from));
      }}
      onPointerUp={() => {
        if (drag.current?.moved) onCommit?.();
        drag.current = null;
      }}
    >
      <canvas ref={canvas} style={{ width: '100%', height }} />
    </div>
  );
}

export function MusicEditor({
  project,
  item,
  onApply,
  onClose,
  flash,
}: {
  project: string;
  item: string;
  onApply: (fields: Record<string, unknown>) => void;
  onClose: () => void;
  flash: (text: string, error?: boolean) => void;
}) {
  const [info, setInfo] = useState<MusicInfo | null>(null);
  const [sel, setSel] = useState<Sel>({ from: 0, length: 30 });
  const [follow, setFollow] = useState(true);
  const [fade, setFade] = useState({ inMs: 500, outMs: 1500 });
  const [sections, setSections] = useState<MusicSection[]>([]);
  const [playhead, setPlayhead] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [commercial, setCommercial] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    api
      .musicInfo(project, item)
      .then((d) => {
        setInfo(d);
        setSel({ from: d.current.from, length: d.current.followEnd ? d.video.remaining : d.current.length });
        setFollow(d.current.followEnd);
        setFade({ inMs: d.current.fadeInMs, outMs: d.current.fadeOutMs });
        setSections(d.sections);
        setCommercial(Boolean(d.license?.commercial));
      })
      .catch((e: unknown) => flash(e instanceof Error ? e.message : String(e), true));
  }, [project, item, flash]);

  // 長度改了（不跟著影片時）：重新要一次建議段落
  const lengthKey = Math.round(sel.length);
  useEffect(() => {
    if (!info || follow) return;
    const t = window.setTimeout(() => {
      api
        .musicInfo(project, item, lengthKey)
        .then((d) => setSections(d.sections))
        .catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(t);
  }, [lengthKey, follow, info, project, item]);

  const stop = useCallback(() => {
    audio.current?.pause();
    setPlaying(false);
  }, []);
  useEffect(() => () => audio.current?.pause(), []);

  // 試聽：從段落開頭（或播放頭在段落裡時從播放頭）播到段落結尾，套用淡入淡出
  const play = () => {
    if (!info) return;
    if (playing) return stop();
    const a = audio.current ?? new Audio(info.url);
    audio.current = a;
    const end = sel.from + sel.length;
    const start = playhead !== null && playhead > sel.from && playhead < end - 0.5 ? playhead : sel.from;
    a.currentTime = start;
    void a.play();
    setPlaying(true);
    const tick = () => {
      if (a.paused) return;
      const t = a.currentTime;
      if (t >= end) {
        a.pause();
        setPlaying(false);
        setPlayhead(sel.from);
        return;
      }
      const fi = fade.inMs / 1000;
      const fo = fade.outMs / 1000;
      a.volume = clamp(Math.min(fi > 0 ? (t - sel.from) / fi : 1, fo > 0 ? (end - t) / fo : 1), 0, 1);
      setPlayhead(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  if (!info) {
    return (
      <Modal title="剪輯音樂" onClose={onClose} wide>
        <p className="muted">分析音樂中（波形、節拍、段落）…</p>
      </Modal>
    );
  }

  const length = follow ? info.video.remaining : sel.length;
  const cur: Sel = { from: clamp(sel.from, 0, Math.max(0, info.duration - Math.min(length, info.duration))), length };
  const end = cur.from + cur.length;
  // 影片（加上品牌結尾卡）比剩下的音樂長：要循環
  const needLoop = cur.from + cur.length + info.video.outro > info.musicEnd + 0.05;
  const beat = info.bpm > 0 ? 60 / info.bpm : 0.5;
  const nudge = (sec: number) => setSel({ ...cur, from: clamp(cur.from + sec, 0, Math.max(0, info.duration - cur.length)) });
  const pad = Math.max(2, cur.length * 0.15);
  const detailView: [number, number] = [Math.max(0, cur.from - pad), Math.min(info.duration, end + pad)];
  const userLicense = info.license?.source === '使用者自備';

  const apply = () => {
    stop();
    onApply({
      trimBeforeMs: Math.round(cur.from * 1000),
      ...(follow ? { end: 'end', durationMs: null } : { end: null, durationMs: Math.round(cur.length * 1000) }),
      fadeInMs: fade.inMs,
      fadeOutMs: fade.outMs,
      loop: needLoop,
    });
  };

  return (
    <Modal title="剪輯音樂" onClose={onClose} wide>
      <div className="music-editor">
        <div className="music-head">
          <strong>{info.name}</strong>
          <span className="muted">
            {mss(info.duration)}・{Math.round(info.bpm)} BPM{info.confidence < 2 ? '（節奏不明顯）' : ''}
          </span>
        </div>
        <div className="field-row muted">整首（點一下＝從那裡開始；綠色三角形是建議的起點）</div>
        <Wave info={info} view={[0, info.duration]} sel={cur} fade={fade} playhead={playhead} height={64} canResize={!follow} onChange={(s) => setSel(s)} />
        <div className="field-row muted">選取的段落（綠線是每小節第一拍，拖曳會吸附；按住 ⌥ 不吸附）</div>
        <Wave info={info} view={detailView} sel={cur} fade={fade} playhead={playhead} height={110} detail canResize={!follow} onChange={(s) => setSel(s)} />

        <div className="music-row">
          <button className="primary-ghost" onClick={play} title="試聽選取的段落">
            <Icon name={playing ? 'pause' : 'play'} size={14} /> {playing ? '停止' : '試聽'}
          </button>
          <span className="music-time">
            從 <strong>{mss(cur.from)}</strong> 到 <strong>{mss(Math.min(end, info.duration))}</strong>（{cur.length.toFixed(1)} 秒）
          </span>
          <span className="music-nudge">
            <button className="small" onClick={() => nudge(-4 * beat)} title="往前一小節">
              −小節
            </button>
            <button className="small" onClick={() => nudge(-beat)} title="往前一拍">
              −拍
            </button>
            <button className="small" onClick={() => nudge(beat)} title="往後一拍">
              +拍
            </button>
            <button className="small" onClick={() => nudge(4 * beat)} title="往後一小節">
              +小節
            </button>
          </span>
        </div>

        <div className="music-row wrap">
          <Switch
            label="長度跟著影片"
            hint={follow ? `從影片 ${mss(info.current.start)} 放到結尾（${info.video.remaining.toFixed(1)} 秒），剪輯後自動跟著變` : '自己決定要用多長（拖選取框的兩邊）'}
            checked={follow}
            onChange={(v) => {
              setFollow(v);
              if (!v) setSel({ ...cur, length: Math.min(cur.length, info.duration - cur.from) });
            }}
          />
          {!follow && (
            <label className="field inline">
              長度（秒）
              <input
                type="number"
                min={1}
                step={0.5}
                value={Number(cur.length.toFixed(1))}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (v > 0) setSel({ ...cur, length: Math.min(v, info.duration - cur.from) });
                }}
              />
            </label>
          )}
        </div>
        {needLoop && <p className="warn">影片比這段之後剩下的音樂長，音樂放完會從頭循環。可以把起點往前移。</p>}

        <div className="field-row muted">快速選段落</div>
        <div className="chips">
          {sections.map((s) => (
            <button key={s.start} className={Math.abs(s.start - cur.from) < 0.05 ? 'on' : ''} onClick={() => setSel({ ...cur, from: s.start })} title={`分數 ${s.score}`}>
              {mss(s.start)} {s.reason}
            </button>
          ))}
          <button className={cur.from === 0 ? 'on' : ''} onClick={() => setSel({ ...cur, from: 0 })}>
            從頭開始
          </button>
          <button
            onClick={() => setSel({ ...cur, from: Math.max(0, info.musicEnd - cur.length - info.video.outro) })}
            title={`從音樂中間開始放，讓音樂本身的結尾剛好在影片結尾${info.video.outro ? `（含品牌結尾卡 ${info.video.outro} 秒）` : ''}`}
          >
            音樂結尾對齊影片結尾
          </button>
        </div>

        <div className="music-fades">
          <Slider label="淡入" value={fade.inMs} min={0} max={3000} step={100} format={(v) => `${(v / 1000).toFixed(1)} 秒`} onCommit={(v) => setFade((f) => ({ ...f, inMs: v }))} />
          <Slider label="淡出" value={fade.outMs} min={0} max={4000} step={100} format={(v) => `${(v / 1000).toFixed(1)} 秒`} onCommit={(v) => setFade((f) => ({ ...f, outMs: v }))} />
        </div>

        {userLicense && info.asset && (
          <Switch
            label="我有這首音樂的商用授權"
            hint="使用者自備的音樂預設不可商用：專案開「營利頻道」時，輸出成品會先擋下來。有買授權再打開。"
            checked={commercial}
            onChange={(v) => {
              setCommercial(v);
              void api
                .updateLicense(info.asset!, { source: '使用者自備', type: v ? '使用者自備（使用者表示有商用授權）' : '使用者自備（授權請自行確認）', commercial: v })
                .catch((e: unknown) => flash(e instanceof Error ? e.message : String(e), true));
            }}
          />
        )}

        <div className="music-actions">
          <button onClick={onClose}>取消</button>
          <button className="primary" onClick={apply}>
            套用
          </button>
        </div>
      </div>
    </Modal>
  );
}
