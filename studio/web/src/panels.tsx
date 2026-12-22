// 側欄面板：主軌片段、封面、素材庫（音效庫、特效庫、B-roll）。
import lottieModule, { type AnimationItem, type LottiePlayer } from 'lottie-web';
import { useEffect, useRef, useState } from 'react';
import { computeFraming, effectSettings } from '../../src/model/effects.ts';
import type { PlacedClip, Project, TrackRole } from '../../src/model/types.ts';
import { api, type LibraryAsset } from './api.ts';
import { claimPlayback, releasePlayback } from './exclusive.ts';
import { type AskOptions, Icon } from './ui.tsx';

/** lottie-web 是 CommonJS：型別上預設匯出在 .default，打包後就是本體 */
const lottie = ((lottieModule as unknown as { default?: LottiePlayer }).default ?? lottieModule) as unknown as LottiePlayer;

const fmt = (sec: number) => {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, '0')}`;
};

const ZOOMS: [string, number | null][] = [
  ['自動（跳剪交替）', null],
  ['1.0（原始）', 1],
  ['1.12', 1.12],
  ['1.25', 1.25],
  ['1.4（特寫）', 1.4],
];

/** 主軌片段：手動推近、鎖定、在播放頭分割、刪除。手動改縮放會自動鎖定，Claude 之後不會再動這段 */
export function ClipInspector({
  project,
  clip,
  playhead,
  run,
}: {
  project: Project;
  clip: PlacedClip;
  playhead: number | null;
  run: (op: string, args: Record<string, unknown>) => Promise<void>;
}) {
  const fps = project.fps;
  const framing = computeFraming(project).find((f) => f.clip === clip.id);
  const transition = effectSettings(project).transitions?.find((t) => t.clip === clip.id)?.type;
  const zoomKey = clip.zoom === undefined ? null : clip.zoom;
  const canSplit = playhead !== null && playhead > clip.start && playhead < clip.end;
  return (
    <section className="panel inspector">
      <h3>主軌 {clip.id}</h3>
      <p className="muted">
        時間軸 {fmt(clip.start / fps)}–{fmt(clip.end / fps)}｜素材 {clip.media} {fmt(clip.in / fps)}–{fmt(clip.out / fps)}｜
        {clip.by === 'you' ? '你' : clip.by === 'claude' ? 'Claude' : '系統'}
        {clip.locked && '｜🔒 已鎖定'}
      </p>
      <label className="field">
        畫面縮放（目前 ×{framing?.scale ?? 1}）
        <select
          value={String(zoomKey)}
          onChange={async (e) => {
            const z = e.target.value === 'null' ? null : Number(e.target.value);
            await run('effects', { clipZoom: [{ clip: clip.id, zoom: z }] });
            if (z !== null && !clip.locked) await run('clip_lock', { clip: clip.id, locked: true });
          }}
        >
          {ZOOMS.map(([label, v]) => (
            <option key={label} value={String(v)}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="field">
        速度（目前 {clip.speed ?? 1}×）
        <select
          value={String(clip.speed ?? 1)}
          onChange={async (e) => {
            await run('clip_speed', { clip: clip.id, speed: Number(e.target.value) });
            if (!clip.locked) await run('clip_lock', { clip: clip.id, locked: true });
          }}
        >
          {[0.5, 0.75, 1, 1.25, 1.5, 2].map((v) => (
            <option key={v} value={String(v)}>
              {v}×{v === 1 ? '（原速）' : v < 1 ? '（慢動作）' : '（加速）'}
            </option>
          ))}
        </select>
      </label>
      {clip.index > 0 && (
        <label className="field">
          進場轉場
          <select
            value={transition ?? ''}
            onChange={(e) =>
              void run('effects', e.target.value ? { addTransitions: [{ clip: clip.id, type: e.target.value }] } : { removeTransitions: [clip.id] })
            }
          >
            <option value="">無</option>
            <option value="flash">閃白</option>
            <option value="zoom">推近模糊</option>
            <option value="whip">甩鏡</option>
            <option value="shake">震動</option>
            <option value="fade">黑場</option>
          </select>
        </label>
      )}
      <div className="row wrap">
        <button disabled={!canSplit} onClick={() => void run('clip_split', { clip: clip.id, at: playhead })} title="在播放頭的位置切開">
          在播放頭分割
        </button>
        <button onClick={() => void run('clip_lock', { clip: clip.id, locked: !clip.locked })}>{clip.locked ? '解鎖' : '鎖定'}</button>
        <button className="danger" onClick={() => void run('clip_delete', { clip: clip.id })}>
          刪除
        </button>
      </div>
      <p className="muted">手動改縮放的片段會自動鎖定，Claude 之後不會再改它。</p>
    </section>
  );
}

/** 封面：用播放位置的畫面，加上標題 */
export function CoverPanel({
  project,
  anchor,
  ask,
  onCover,
}: {
  project: Project;
  anchor?: string;
  ask: (opts: AskOptions) => Promise<string | null>;
  onCover: (body: Record<string, unknown>) => Promise<string | undefined>;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const make = async (body: Record<string, unknown>) => {
    setBusy(true);
    const u = await onCover(body);
    setBusy(false);
    if (u) setUrl(`${u}?t=${Date.now()}`);
  };
  return (
    <section className="panel">
      <h3>封面</h3>
      <p className="muted">
        {project.cover ? `標題：${project.cover.title || '（無）'}` : '把預覽停在想要的畫面，再按下面的按鈕。'}
        {!anchor && '（先播放或在逐字稿點一個字，決定用哪一格）'}
      </p>
      <div className="row wrap">
        <button
          disabled={busy || !anchor}
          onClick={async () => {
            const title = await ask({
              title: '封面標題',
              label: '用【】包起來的字會用強調色，例如：3 個【剪輯】小技巧。留空＝不放標題',
              initial: project.cover?.title ?? '',
              okText: '做封面',
              allowEmpty: true,
            });
            if (title !== null) void make({ at: anchor, title });
          }}
        >
          用播放位置當封面
        </button>
        {project.cover && (
          <button disabled={busy} onClick={() => void make({})}>
            重新輸出
          </button>
        )}
      </div>
      {busy && <p className="muted">輸出中…</p>}
      {url && (
        <a href={url} target="_blank" rel="noreferrer">
          <img className="cover-thumb" src={url} alt="封面" />
        </a>
      )}
    </section>
  );
}


const PlayIcon = () => (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
    <path d="M4 2.5v11l9-5.5z" fill="currentColor" />
  </svg>
);
const PauseIcon = () => (
  <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden>
    <path d="M3.5 2.5h3v11h-3zM9.5 2.5h3v11h-3z" fill="currentColor" />
  </svg>
);

/**
 * 素材試聽：整個素材庫共用一個播放器，一次只播一個（主畫面開始播也會停）。
 * 正在試聽的那一列展開進度條，可以暫停、點或拖進度條跳到任何位置；影片素材會在列內顯示畫面。
 */
function useAssetPreview(list: LibraryAsset[]) {
  const audio = useRef<HTMLAudioElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [active, setActive] = useState<LibraryAsset | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const media = () => (active?.type === 'video' ? video.current : audio.current);
  const stopAll = () => {
    audio.current?.pause();
    video.current?.pause();
  };

  // 換了要試聽的素材：從頭播
  useEffect(() => {
    const el = media();
    if (!active || !el) return;
    el.currentTime = 0;
    el.play().catch(() => setPlaying(false));
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  // 播放中用畫面更新率推進度條（timeupdate 一秒只有 4 次，短音效會看不到）
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const el = media();
      if (el) setTime(el.currentTime);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, active]); // eslint-disable-line react-hooks/exhaustive-deps

  // 正在試聽的素材被搜尋條件濾掉了：停下來
  useEffect(() => {
    if (active && !list.some((a) => a.id === active.id)) {
      stopAll();
      setActive(null);
    }
  }, [list, active]);

  useEffect(() => () => releasePlayback('library'), []);

  const toggle = (a: LibraryAsset) => {
    if (active?.id === a.id) {
      const el = media();
      if (el) void (el.paused ? el.play() : el.pause());
      return;
    }
    stopAll();
    setTime(0);
    setDuration((a.durationMs ?? 0) / 1000);
    setActive(a);
  };

  const seekTo = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = media();
    if (!el || !duration) return;
    const r = e.currentTarget.getBoundingClientRect();
    const t = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)) * duration;
    el.currentTime = t;
    setTime(t);
  };

  const handlers = {
    onPlay: () => {
      setPlaying(true);
      claimPlayback('library', stopAll);
    },
    onPause: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      setPlaying(false);
      setTime(e.currentTarget.currentTime);
    },
    onEnded: () => {
      setPlaying(false);
      setTime(0);
    },
    onLoadedMetadata: (e: React.SyntheticEvent<HTMLMediaElement>) => {
      if (Number.isFinite(e.currentTarget.duration)) setDuration(e.currentTarget.duration);
    },
  };

  const url = active ? `/library/${active.rel}` : undefined;
  const element = <audio ref={audio} src={active?.type === 'audio' ? url : undefined} preload="auto" {...handlers} />;

  const button = (a: LibraryAsset) => {
    const on = active?.id === a.id && playing;
    return (
      <button className={`preview-btn${on ? ' on' : ''}`} onClick={() => toggle(a)} title={on ? '暫停' : '試聽'} aria-label={on ? '暫停' : '試聽'}>
        {on ? <PauseIcon /> : <PlayIcon />}
      </button>
    );
  };

  const panel = (a: LibraryAsset) =>
    active?.id === a.id && (
      <div className="preview">
        {a.type === 'video' && <video ref={video} src={url} playsInline preload="auto" {...handlers} />}
        <div className="seek-row">
          <div
            className="seek"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              seekTo(e);
            }}
            onPointerMove={(e) => e.buttons === 1 && seekTo(e)}
          >
            <div className="seek-fill" style={{ width: `${duration ? Math.min(100, (time / duration) * 100) : 0}%` }} />
          </div>
          <small className="muted">
            {time.toFixed(1)} / {duration.toFixed(1)}s
          </small>
        </div>
      </div>
    );

  const stop = () => {
    stopAll();
    setActive(null);
  };

  return { element, button, panel, stop, activeId: active?.id };
}

/** 素材庫：搜尋、試聽，一鍵加到對應的軌道（沒有就新增） */
/** 素材庫分區：音效庫（聲音）、特效庫（疊在畫面上的東西＋濾鏡）、B-roll（補充畫面） */
export type LibraryKind = 'sounds' | 'fx' | 'broll';

/** 分類：名稱、用途說明（給一般使用者看）、加到哪種軌道 */
const CATEGORIES: Record<string, { name: string; hint: string; role?: TrackRole }> = {
  sfx: { name: '音效', hint: '短音效（咻、啵、碰），加在播放位置；有打點的音效會自動把「碰」的那一下對齊播放位置。', role: 'sfx' },
  music: { name: '音樂', hint: '背景音樂，從開頭開始放；有人說話時自動壓低。', role: 'bgm' },
  transition: { name: '轉場', hint: '素材轉場（燒片、光掃、雜訊…）：黑底影片，自動置中在切點上、用濾色疊上去。', role: 'sticker' },
  overlay: { name: '疊層', hint: '光斑、漏光、粒子這類「黑底影片」，用濾色疊在畫面上：黑色會消失，只留下光。加在播放位置。', role: 'sticker' },
  lottie: { name: '動畫', hint: '向量動畫（箭頭、圈選、愛心…），背景透明、放大也清楚。加在播放位置。', role: 'sticker' },
  sticker: { name: '貼圖', hint: '透明背景的圖片（PNG），加在播放位置。', role: 'sticker' },
  lut: { name: '濾鏡', hint: '調色濾鏡（LUT），套用到整支主軌影片；強度、亮度、對比在「畫面」調整。' },
  broll: { name: 'B-roll', hint: '補充畫面的影片，疊在主軌上方，可以設成子母畫面。', role: 'broll' },
};

const SECTIONS: Record<LibraryKind, { cats: string[]; hint: string; empty: string }> = {
  sounds: { cats: ['sfx', 'music'], hint: '聲音：短音效和背景音樂。', empty: '還沒有音效或音樂。' },
  fx: { cats: ['transition', 'overlay', 'lottie', 'sticker', 'lut'], hint: '轉場、疊在畫面上的特效（疊層、動畫、貼圖）和調色濾鏡。', empty: '還沒有特效素材。' },
  broll: { cats: ['broll'], hint: CATEGORIES.broll!.hint, empty: '還沒有 B-roll。' },
};

/** 內建轉場（畫面變形，不需要素材檔）：和 effects_edit 的 transitions 同一組 */
const BUILTIN_TRANSITIONS: [string, string, string][] = [
  ['flash', '閃白', '切點閃一下白光，節奏感強'],
  ['zoom', '推近模糊', '往前推進加動態模糊，有衝勁'],
  ['whip', '甩鏡', '快速橫甩，適合換主題'],
  ['shake', '震動', '畫面震一下，強調重點'],
  ['fade', '黑場', '短暫變黑再亮，換段落'],
];

/** 要加轉場的切點：時間軸選取的片段，或播放頭附近的切點 */
export interface CutTarget {
  clip: string;
  frame: number;
}

/** Lottie 動畫預覽（點試看時才載入） */
function LottiePreview({ url }: { url: string }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let anim: AnimationItem | undefined;
    let dead = false;
    fetch(url)
      .then((r) => r.json())
      .then((data: unknown) => {
        if (dead || !box.current) return;
        anim = lottie.loadAnimation({ container: box.current, renderer: 'svg', loop: true, autoplay: true, animationData: data });
      })
      .catch(() => undefined);
    return () => {
      dead = true;
      anim?.destroy();
    };
  }, [url]);
  return <div className="lottie-preview" ref={box} />;
}

/** 素材庫的一個分區：分類切換、搜尋、試聽／試看、一鍵加到對應的軌道（沒有就新增）；濾鏡直接套用 */
export function AssetLibrary({
  kind,
  project,
  anchor,
  run,
  flash,
  onLut,
  cut,
  onImportMusic,
}: {
  kind: LibraryKind;
  project: Project;
  anchor?: string;
  run: (op: string, args: Record<string, unknown>) => Promise<void>;
  flash: (text: string, error?: boolean) => void;
  /** 套用（或用 null 移除）調色濾鏡 */
  onLut?: (lut: string | null) => void;
  /** 轉場要加在哪個切點 */
  cut?: CutTarget | null;
  /** 從這台電腦匯入音樂（音效庫） */
  onImportMusic?: () => void;
}) {
  const section = SECTIONS[kind];
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState('');
  const [all, setAll] = useState<LibraryAsset[]>([]);
  const [lottieOn, setLottieOn] = useState<string | null>(null);
  useEffect(() => {
    const t = window.setTimeout(() => {
      api.library(query, '').then(setAll).catch((e: unknown) => flash(String(e), true));
    }, 200);
    return () => window.clearTimeout(t);
  }, [query, flash]);
  const list = all.filter((a) => (category ? a.category === category : section.cats.includes(a.category)));
  const preview = useAssetPreview(list);
  // 一次只預覽一個：開始試聽就收起動畫預覽
  useEffect(() => {
    if (preview.activeId) setLottieOn(null);
  }, [preview.activeId]);

  const add = async (a: LibraryAsset) => {
    const role = CATEGORIES[a.category]?.role;
    if (!role) return;
    if (a.category === 'transition' && !cut) return flash('把播放頭移到切點附近（或在時間軸點選片段），再加轉場', true);
    let track = (project.layers ?? []).find((t) => t.role === role);
    if (!track) {
      await run('tracks', { add: [{ role }] });
      track = (await api.project(project.id)).project.layers?.find((t) => t.role === role);
    }
    if (!track) return;
    const at = a.category === 'transition' ? cut!.clip : role === 'bgm' ? 'start' : (anchor ?? 'start');
    // 背景音樂預設放到影片結尾（剪輯後長度跟著變）
    await run('items', { add: [{ track: track.id, at, src: a.id, ...(role === 'bgm' && { end: 'end' }) }] });
  };

  // 內建轉場：切點目前用哪一種、每種用在幾個切點
  const transitions = effectSettings(project).transitions ?? [];
  const cutType = cut ? transitions.find((t) => t.clip === cut.clip)?.type : undefined;
  const showBuiltin = kind === 'fx' && (category === '' || category === 'transition') && !query;
  const cutLabel = cut ? `${fmt(cut.frame / project.fps)} 的切點（${cut.clip} 開頭）` : null;

  const thumb = (a: LibraryAsset) => {
    const url = `/library/${a.rel}`;
    if (a.type === 'image') return <img className="asset-thumb" src={url} alt="" />;
    if (a.type === 'video') return <video className="asset-thumb" src={`${url}#t=0.8`} muted preload="metadata" />;
    if (a.type === 'lottie') return <span className="asset-thumb icon"><Icon name="sparkles" size={18} /></span>;
    if (a.type === 'lut') return <span className="asset-thumb icon"><Icon name="sun" size={18} /></span>;
    return <span className="asset-thumb icon"><Icon name={a.category === 'music' ? 'music' : 'sound'} size={18} /></span>;
  };

  const shownCats = section.cats.filter((c) => c === 'transition' || all.some((a) => a.category === c) || c === category);
  return (
    <section className="panel">
      <div className="row">
        <input placeholder={kind === 'sounds' ? '搜尋，例如 咻、pop、輕鬆' : '搜尋，例如 光斑、箭頭'} value={query} onChange={(e) => setQuery(e.target.value)} />
      </div>
      {section.cats.length > 1 && (
        <div className="chips" role="tablist">
          <button className={category === '' ? 'on' : ''} onClick={() => setCategory('')}>
            全部
          </button>
          {shownCats.map((c) => (
            <button key={c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>
              {CATEGORIES[c]!.name}
            </button>
          ))}
        </div>
      )}
      <p className="muted lib-hint">{category ? CATEGORIES[category]!.hint : section.hint}</p>
      {onImportMusic && (category === '' || category === 'music') && (
        <button className="full import-music" onClick={onImportMusic} title="音訊檔（mp3、m4a、wav…）或影片（取出聲音），匯入後放到背景音樂軌並打開音樂剪輯器">
          <Icon name="music" size={14} /> 從這台電腦匯入音樂
        </button>
      )}
      {showBuiltin && (
        <>
          <div className="lib-group">
            <span>內建轉場</span>
            <small className="muted">{cutLabel ? `加到 ${cutLabel}` : '把播放頭移到切點附近，或在時間軸點選片段'}</small>
          </div>
          <ul className="assets builtin">
            {BUILTIN_TRANSITIONS.map(([type, name, desc]) => {
              const used = transitions.filter((t) => t.type === type).length;
              const here = cutType === type;
              return (
                <li key={type}>
                  <div className="asset-main">
                    <span className={`asset-thumb tr-thumb tr-${type}`} aria-hidden>
                      <i />
                    </span>
                    <div className="asset-text">
                      <strong>{name}</strong>
                      <small className="muted">
                        {desc}
                        {used > 0 && `・用在 ${used} 個切點`}
                      </small>
                    </div>
                  </div>
                  <button
                    className={here ? 'on-state' : ''}
                    disabled={!cut}
                    onClick={() =>
                      void run('effects', here ? { removeTransitions: [cut!.clip] } : { addTransitions: [{ clip: cut!.clip, type }] })
                    }
                  >
                    {here ? '已套用・移除' : '加到切點'}
                  </button>
                </li>
              );
            })}
          </ul>
          <div className="lib-group">
            <span>素材</span>
          </div>
        </>
      )}
      {preview.element}
      <ul className="assets">
        {list.map((a) => {
          const cat = CATEGORIES[a.category];
          const lutOn = a.category === 'lut' && project.grade?.lut === a.id;
          return (
            <li key={a.id} className={preview.activeId === a.id || lottieOn === a.id ? 'active' : undefined}>
              <div className="asset-main">
                {thumb(a)}
                <div className="asset-text">
                  <strong>{a.name}</strong>
                  <small className="muted">
                    {cat?.name ?? a.category}
                    {a.durationMs !== undefined && `・${(a.durationMs / 1000).toFixed(1)}s`}
                    {a.license ? `・${a.license.type}${a.license.commercial ? '' : '（不可商用）'}` : '・授權未記錄'}
                  </small>
                </div>
              </div>
              <div className="row">
                {(a.type === 'audio' || a.type === 'video') && preview.button(a)}
                {a.type === 'lottie' && (
                  <button
                    className={`preview-btn${lottieOn === a.id ? ' on' : ''}`}
                    onClick={() => {
                      preview.stop();
                      setLottieOn(lottieOn === a.id ? null : a.id);
                    }}
                    title={lottieOn === a.id ? '收起' : '試看'}
                    aria-label={lottieOn === a.id ? '收起' : '試看'}
                  >
                    {lottieOn === a.id ? <PauseIcon /> : <PlayIcon />}
                  </button>
                )}
                {a.category === 'transition' ? (
                  <button disabled={!cut} onClick={() => void add(a)} title={cutLabel ? `加到 ${cutLabel}` : '先把播放頭移到切點附近'}>
                    加到切點
                  </button>
                ) : a.category === 'lut' ? (
                  <button className={lutOn ? 'on-state' : ''} onClick={() => onLut?.(lutOn ? null : a.id)}>
                    {lutOn ? '使用中・移除' : '套用'}
                  </button>
                ) : (
                  <button onClick={() => void add(a)}>加入</button>
                )}
              </div>
              {preview.panel(a)}
              {lottieOn === a.id && <LottiePreview url={`/library/${a.rel}`} />}
            </li>
          );
        })}
        {!list.length && (
          <li className="muted">
            {query ? '沒有符合的素材。' : section.empty}請 Claude 用 library 工具匯入（會記錄授權）。
          </li>
        )}
      </ul>
    </section>
  );
}
