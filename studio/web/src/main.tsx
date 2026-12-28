import { Player as RemotionPlayer, type PlayerRef } from '@remotion/player';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import type { CaptionAct } from '../../src/model/capfx.ts';
import { captionSettings } from '../../src/model/captions.ts';
import { effectSettings } from '../../src/model/effects.ts';
import { layout, sourceToTimeline, timelineToSource } from '../../src/model/ops.ts';
import { joinWords } from '../../src/model/transcript.ts';
import type { CaptionWordEdit, Project } from '../../src/model/types.ts';
import type { ShortProps, VisualLayer } from '../../src/remotion/props.ts';
import { MusicEditor } from './music.tsx';
import { Short } from '../../src/remotion/Short.tsx';
import { api, type FsEntry, type JobView, type LogEntry, type ProjectInfo, type RecipeInfo, type SafeZone, type UiTracks, type UiTranscript, type UiWord } from './api.ts';
import { CaptionPanel, EffectsPanel, ExportMenu, fmt, HistoryPanel, JobList, LookPanel, MediaPanel, StylePanel } from './dock.tsx';
import type { LayoutIssue } from '../../src/model/arrange.ts';
import { type Platform, PLATFORMS } from '../../src/model/safezone.ts';
import { claimPlayback } from './exclusive.ts';
import { RegionPicker, TextHandles, type TextPos } from './handles.tsx';
import { AssetLibrary, ClipInspector, CoverPanel } from './panels.tsx';
import { ItemInspector, MultiTimeline, type TimelineApi, timecode } from './timeline.tsx';
import { VideoGrid, VideoView } from './videos.tsx';
import { AssetsPage } from './assets.tsx';
import { BLOCKS, GROUPS, Icon, type IconName, type LayoutPrefs, Modal, Popover, PRESETS, type TabId, TABS, useAsk, useLayoutPrefs } from './ui.tsx';
import './styles.css';

// ── 共用 ────────────────────────────────────────────────────

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** 「3 分鐘前」 */
function ago(iso: string): string {
  const sec = (Date.now() - new Date(iso).getTime()) / 1000;
  const rtf = new Intl.RelativeTimeFormat('zh-TW', { numeric: 'auto' });
  if (sec < 60) return '剛剛';
  if (sec < 3600) return rtf.format(-Math.round(sec / 60), 'minute');
  if (sec < 86400) return rtf.format(-Math.round(sec / 3600), 'hour');
  return rtf.format(-Math.round(sec / 86400), 'day');
}

function useHashRoute(): [string | null, (id: string | null) => void] {
  const read = () => {
    const m = /^#\/p\/(.+)$/.exec(location.hash);
    return m ? decodeURIComponent(m[1]!) : null;
  };
  const [id, setId] = useState(read);
  useEffect(() => {
    const on = () => setId(read());
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  // 離開剪輯專案（回首頁）回到「剪輯專案」分頁
  return [id, (next) => (location.hash = next ? `#/p/${encodeURIComponent(next)}` : '#/projects')];
}

/** 網址的 # 部分：#/v/<單集> 是影片頁，#/projects 是首頁的剪輯專案分頁，其他是首頁的影片分頁 */
function useHash(): string {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const on = () => setHash(location.hash);
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return hash;
}

// ── App ─────────────────────────────────────────────────────
function App() {
  const [route, go] = useHashRoute();
  const hash = useHash();
  const video = /^#\/v\/(.+)$/.exec(hash)?.[1];
  const [projects, setProjects] = useState<ProjectInfo[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ask, askDialog] = useAsk();
  const refresh = useCallback(() => api.projects().then(setProjects).catch((e) => setError(msg(e))), []);
  useEffect(() => void refresh(), [refresh, route]);

  const create = async () => {
    const name = await ask({
      title: '新增專案',
      label: '幫這支影片取個名字。之後在 Claude Code 裡也可以用這個名字叫它。',
      placeholder: '例如：三個剪輯小技巧',
      okText: '建立',
    });
    if (!name) return;
    try {
      const p = await api.createProject(name);
      await refresh();
      go(p.id);
    } catch (e) {
      setError(msg(e));
    }
  };

  const switcher = <ProjectSwitcher projects={projects} current={route} onPick={go} onCreate={() => void create()} />;
  return (
    <>
      {route ? (
        <ProjectView key={route} id={route} switcher={switcher} onHome={() => go(null)} onChange={refresh} />
      ) : video ? (
        <VideoView key={video} id={decodeURIComponent(video)} brand={<Brand onClick={() => (location.hash = '#/')} />} onOpenProject={go} />
      ) : (
        <Home tab={hash === '#/projects' ? 'projects' : hash === '#/assets' ? 'assets' : 'videos'} projects={projects} error={error} onPick={go} onCreate={() => void create()} />
      )}
      {askDialog}
    </>
  );
}

function Brand({ onClick }: { onClick?: () => void }) {
  return (
    <button className="brand" onClick={onClick} title="所有專案" disabled={!onClick}>
      <span className="logo">
        <Icon name="film" size={16} />
      </span>
      <span className="brand-name">Video Studio</span>
    </button>
  );
}

/** 上方的專案切換選單（取代原本左側的專案清單） */
function ProjectSwitcher({ projects, current, onPick, onCreate }: { projects: ProjectInfo[]; current: string | null; onPick: (id: string | null) => void; onCreate: () => void }) {
  const name = projects.find((p) => p.id === current)?.name ?? current ?? '選擇專案';
  return (
    <Popover
      className="switcher"
      buttonClass="switcher-btn"
      title="切換專案"
      button={
        <>
          <span className="sw-name">{name}</span>
          <Icon name="down" size={14} />
        </>
      }
    >
      {(close) => (
        <div className="menu">
          <div className="menu-label">切換專案</div>
          <div className="menu-scroll">
            {projects.map((p) => (
              <button
                key={p.id}
                className={`menu-item${p.id === current ? ' on' : ''}`}
                onClick={() => {
                  close();
                  onPick(p.id);
                }}
              >
                <span>{p.name}</span>
                <small>
                  {p.media} 支素材・{ago(p.updatedAt)}
                </small>
              </button>
            ))}
          </div>
          <hr />
          <button
            className="menu-item"
            onClick={() => {
              close();
              onCreate();
            }}
          >
            <span>
              <Icon name="plus" size={16} /> 新增專案…
            </span>
          </button>
          <button
            className="menu-item"
            onClick={() => {
              close();
              onPick(null);
            }}
          >
            <span>
              <Icon name="grid" size={16} /> 所有專案
            </span>
          </button>
        </div>
      )}
    </Popover>
  );
}

// ── 首頁：專案一覽 ──────────────────────────────────────────
function Home({ tab, projects, error, onPick, onCreate }: { tab: 'videos' | 'projects' | 'assets'; projects: ProjectInfo[]; error: string | null; onPick: (id: string) => void; onCreate: () => void }) {
  const tabs = (
    <div className="seg home-tabs">
      <button className={tab === 'videos' ? 'on' : ''} onClick={() => (location.hash = '#/')}>
        <Icon name="image" size={16} /> 影片
      </button>
      <button className={tab === 'projects' ? 'on' : ''} onClick={() => (location.hash = '#/projects')}>
        <Icon name="timeline" size={16} /> 剪輯專案
      </button>
      <button className={tab === 'assets' ? 'on' : ''} onClick={() => (location.hash = '#/assets')}>
        <Icon name="sparkles" size={16} /> 素材
      </button>
    </div>
  );
  if (tab === 'assets')
    return (
      <div className="app">
        <header className="topbar home-bar">
          <Brand />
          {tabs}
        </header>
        <main className="home">
          <AssetsPage />
        </main>
      </div>
    );
  if (tab === 'videos')
    return (
      <div className="app">
        <header className="topbar home-bar">
          <Brand />
          {tabs}
        </header>
        <main className="home">
          <div className="home-head">
            <div>
              <h1>你的影片</h1>
              <p className="muted">每支片的成片、首圖、文案和發布進度。新的一支在 Claude Code 說「/oneclick-video 題目」開始做。</p>
            </div>
          </div>
          <VideoGrid onOpen={(id) => (location.hash = `#/v/${encodeURIComponent(id)}`)} />
        </main>
      </div>
    );
  return (
    <div className="app">
      <header className="topbar home-bar">
        <Brand />
        {tabs}
      </header>
      <main className="home">
        <div className="home-head">
          <div>
            <h1>剪輯專案</h1>
            <p className="muted">直式短影音（TikTok、Reels、Shorts）的剪輯時間軸。在這裡手動修改，或在 Claude Code 說「幫我剪這支」。</p>
          </div>
          <button className="primary big-btn" onClick={onCreate}>
            <Icon name="plus" /> 新增專案
          </button>
        </div>
        {error && <p className="error">{error}</p>}
        <ul className="project-grid">
          {projects.map((p) => (
            <li key={p.id}>
              <button onClick={() => onPick(p.id)}>
                <span className="thumb">
                  <Icon name="film" size={26} />
                </span>
                <strong>{p.name}</strong>
                <small>
                  {p.media} 支素材・{ago(p.updatedAt)}更新
                </small>
              </button>
            </li>
          ))}
          {!projects.length && <li className="empty-card">還沒有專案。按「新增專案」開始。</li>}
        </ul>
        <Steps />
      </main>
    </div>
  );
}

/** 三個步驟的說明（首頁、空專案、說明視窗共用） */
function Steps({ at }: { at?: 1 | 2 | 3 }) {
  const steps: [string, string][] = [
    ['加入影片', '從這台電腦選影片，原檔不會被複製或修改'],
    ['轉成逐字稿', '自動辨識說話內容，每個字都對得到時間'],
    ['刪字就是剪片', '在逐字稿刪掉的字，影片就剪掉；再加字幕、特效、音效'],
  ];
  return (
    <ol className="steps">
      {steps.map(([t, d], i) => (
        <li key={t} className={at === i + 1 ? 'now' : at && at > i + 1 ? 'done' : ''}>
          <span className="step-no">{at && at > i + 1 ? <Icon name="check" size={14} /> : i + 1}</span>
          <span>
            <strong>{t}</strong>
            <small>{d}</small>
          </span>
        </li>
      ))}
    </ol>
  );
}

// ── 專案 ────────────────────────────────────────────────────
interface Selection {
  media: string;
  from: number;
  to: number;
}

function ToolButton({ icon, label, kbd, disabled, onClick, hint }: { icon: IconName; label: string; kbd?: string; disabled?: boolean; onClick: () => void; hint?: string }) {
  const tip = [hint ?? label, kbd && `快捷鍵 ${kbd}`, disabled && '先在逐字稿選字'].filter(Boolean).join('・');
  return (
    <button className="tool" disabled={disabled} onClick={onClick} title={tip} aria-label={label}>
      <Icon name={icon} size={20} />
      <span>{label}</span>
    </button>
  );
}

function ToolGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="tool-group" role="group" aria-label={label}>
      <div className="tools">{children}</div>
      <div className="tool-group-label">{label}</div>
    </div>
  );
}

function ProjectView({ id, switcher, onHome, onChange }: { id: string; switcher: ReactNode; onHome: () => void; onChange: () => void }) {
  const [project, setProject] = useState<Project | null>(null);
  const [shortProps, setShortProps] = useState<ShortProps | null>(null);
  const [tracks, setTracks] = useState<UiTracks | null>(null);
  const [selectedItem, setSelectedItem] = useState<string | null>(null);
  const [clean, setClean] = useState(false);
  const [history, setHistory] = useState({ undo: 0, redo: 0 });
  const [transcripts, setTranscripts] = useState<UiTranscript[]>([]);
  const [jobs, setJobs] = useState<Record<string, JobView>>({});
  const [log, setLog] = useState<LogEntry[]>([]);
  const [recipes, setRecipes] = useState<RecipeInfo | null>(null);
  const [brand, setBrand] = useState<{ targetSeconds: [number, number]; maxSeconds: number; safeZone: SafeZone; platform?: Platform } | null>(null);
  const [notice, setNotice] = useState<{ text: string; error?: boolean; href?: string } | null>(null);
  const [browsing, setBrowsing] = useState(false);
  /** 選音樂檔（匯入當背景音樂） */
  const [browsingMusic, setBrowsingMusic] = useState(false);
  /** 音樂剪輯器開著的項目 */
  const [musicEdit, setMusicEdit] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [playhead, setPlayhead] = useState<{ media: string | null; sec: number; timeline: number | null }>({ media: null, sec: 0, timeline: 0 });
  const ctl = useRef<PlayerApi | null>(null);
  const tl = useRef<TimelineApi | null>(null);
  /** 區域放大：框選中（記下要套在哪幾個字） */
  const [picking, setPicking] = useState<string | null>(null);
  /** 在預覽上拖曳字卡時的即時位置（存檔、重新載入後清掉） */
  const [livePos, setLivePos] = useState<{ id: string; pos: TextPos } | null>(null);
  useEffect(() => setLivePos(null), [shortProps]);
  const playerProps = useMemo(
    () =>
      livePos && shortProps
        ? { ...shortProps, visuals: shortProps.visuals.map((v) => (v.id === livePos.id && v.kind === 'text' ? { ...v, pos: livePos.pos } : v)) }
        : shortProps,
    [shortProps, livePos],
  );
  const jobStatus = useRef<Record<string, string>>({});
  const { prefs, update } = useLayoutPrefs();
  const projectRef = useRef<Project | null>(null);
  const [ask, askDialog] = useAsk();

  const flash = useCallback((text: string, error = false, href?: string) => {
    setNotice({ text, error, href });
    window.setTimeout(() => setNotice((n) => (n?.text === text ? null : n)), href ? 12000 : error ? 6000 : 3500);
  }, []);

  const reload = useCallback(async () => {
    try {
      const [d, t, l, sp, tr] = await Promise.all([api.project(id), api.transcript(id), api.log(id), api.shortProps(id), api.tracks(id)]);
      setProject(d.project);
      setShortProps(sp);
      setTracks(tr);
      setHistory(d.history);
      setTranscripts(t);
      setLog(l);
      for (const j of d.jobs) jobStatus.current[j.id] ??= j.status;
      setJobs((prev) => ({ ...Object.fromEntries(d.jobs.map((j) => [j.id, j])), ...prev }));
      api.recipes(id).then(setRecipes).catch(() => undefined);
    } catch (e) {
      flash(msg(e), true);
    }
  }, [id, flash]);

  useEffect(() => {
    void reload();
    api.brand().then(setBrand).catch(() => undefined);
  }, [reload]);

  // 即時同步：Claude 或其他分頁改了時間軸，這裡馬上更新；工作完成時跳通知
  useEffect(() => {
    const es = new EventSource(`/api/events?project=${encodeURIComponent(id)}`);
    let timer: number | undefined;
    es.addEventListener('change', () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void reload();
        onChange();
      }, 120);
    });
    es.addEventListener('job', (e) => {
      const j = JSON.parse((e as MessageEvent<string>).data) as JobView;
      const before = jobStatus.current[j.id];
      jobStatus.current[j.id] = j.status;
      if (before !== j.status) {
        // 節拍分析好了：重新讀合成資料（拍點標記、卡點特效）
        // 字幕準備好了（量音量、人後大字去背）也一樣
        if (j.status === 'done' && (j.type === 'beats' || j.type === 'captions')) void reload();
        if (j.status === 'done' && j.result?.url) flash(`${j.label}：完成`, false, j.result.url);
        else if (j.status === 'error') flash(`${j.label}：${j.error ?? '失敗'}`, true);
      }
      setJobs((prev) => ({ ...prev, [j.id]: j }));
    });
    return () => {
      es.close();
      window.clearTimeout(timer);
    };
  }, [id, reload, onChange, flash]);

  const act = useCallback(
    async (fn: () => Promise<{ summary?: string; changed?: boolean } | JobView>) => {
      try {
        const r = await fn();
        if ('summary' in r && r.summary) flash(r.summary);
        else if ('label' in r && 'status' in r) flash(`${r.label}：已開始，進度在右上角`);
      } catch (e) {
        flash(msg(e), true);
      }
    },
    [flash],
  );

  const words = useMemo(() => new Map(transcripts.map((t) => [t.media, t.sentences.flatMap((s) => s.words)])), [transcripts]);
  const selectedWords = useMemo(() => {
    if (!selection) return [];
    const list = words.get(selection.media) ?? [];
    return list.slice(Math.min(selection.from, selection.to), Math.max(selection.from, selection.to) + 1);
  }, [selection, words]);
  const selectionRef = useCallback(() => {
    const a = selectedWords[0];
    const b = selectedWords.at(-1);
    if (!a || !b) return null;
    return a.id === b.id ? a.id : `${a.id}-${b.id}`;
  }, [selectedWords]);
  const hasSelection = selectedWords.length > 0;

  const cutSelection = useCallback(
    (restore: boolean) => {
      const ref = selectionRef();
      if (!ref) return flash('先在逐字稿點選要處理的字（Shift 可選範圍）', true);
      void act(() => api.op(id, 'cut', restore ? { restore: [ref] } : { remove: [ref] }));
    },
    [selectionRef, act, id, flash],
  );

  /** 字幕操作：強調、改字、換頁、隱藏，作用在逐字稿選取的字 */
  const captionEdit = useCallback(
    async (kind: 'highlight' | 'text' | 'break' | 'hidden') => {
      const ref = selectionRef();
      const ids = selectedWords.map((w) => w.id);
      if (!ref || !project) return flash('先在逐字稿點選字（Shift 可選範圍）', true);
      const edits: Record<string, CaptionWordEdit> = captionSettings(project).edits;
      let edit: Record<string, unknown>;
      if (kind === 'highlight') edit = { word: ref, highlight: !ids.every((i) => edits[i]?.highlight) };
      else if (kind === 'hidden') edit = { word: ref, hidden: !ids.every((i) => edits[i]?.hidden) };
      else if (kind === 'break') edit = { word: ids[0], break: edits[ids[0]!]?.break === 'before' ? 'auto' : 'before' };
      else {
        const current = edits[ids[0]!]?.text ?? joinWords(selectedWords.map((w) => w.text));
        const next = await ask({ title: '改字幕', label: '只改畫面上的字幕，不影響剪輯。留空＝還原成原本講的字。', initial: current, allowEmpty: true });
        if (next === null) return;
        edit = { word: ref, text: next || null };
      }
      void act(() => api.op(id, 'captions', { edits: [edit] }));
    },
    [selectionRef, selectedWords, project, act, id, flash, ask],
  );

  /** 隨內容變化：選取的字怎麼演（null＝還原成自動） */
  const captionAct = useCallback(
    async (a: CaptionAct | null) => {
      const ref = selectionRef();
      if (!ref) return flash('先在逐字稿點選字（Shift 可選範圍）', true);
      let title: string | null = null;
      if (a === 'step') {
        title = await ask({ title: '條列徽章', label: '縮到左上角之後，旁邊要留什麼標題？可以留空。', initial: '', allowEmpty: true });
        if (title === null) return;
      }
      void act(() => api.op(id, 'captions', { edits: [{ word: ref, act: a, ...(title && { title }) }] }));
    },
    [selectionRef, act, id, flash, ask],
  );

  /** 把逐字稿選取的字設成爆字（預設同時推近） */
  const addPop = useCallback(() => {
    const ref = selectionRef();
    if (!ref) return flash('先在逐字稿點選要爆字的字（Shift 可選範圍）', true);
    void act(() => api.op(id, 'effects', { addPops: [{ word: ref }] }));
  }, [selectionRef, act, id, flash]);

  const applyRecipe = useCallback(
    (recipe: string) => {
      const ref = selectionRef();
      if (!ref) return flash('先在逐字稿選字，再套用組合技', true);
      void act(() => api.applyRecipe(id, recipe, ref));
    },
    [selectionRef, act, id, flash],
  );

  /** 每個字屬於哪個爆字（逐字稿標示用） */
  const popOfWord = useMemo(() => {
    const map = new Map<string, { id: string; first: boolean }>();
    if (!project) return map;
    for (const pop of effectSettings(project).pops) {
      for (const list of words.values()) {
        const a = list.findIndex((w) => w.id === pop.from);
        const b = list.findIndex((w) => w.id === pop.to);
        if (a < 0 || b < 0) continue;
        list.slice(a, b + 1).forEach((w, i) => map.set(w.id, { id: pop.id, first: i === 0 }));
      }
    }
    return map;
  }, [project, words]);

  // 把選取同步給服務：Claude 用 selection_get 就知道「這段」是哪裡
  const playheadFrame = playhead.timeline === null ? undefined : Math.round(playhead.timeline);
  const playheadRef = useRef(playheadFrame);
  playheadRef.current = playheadFrame;
  useEffect(() => {
    const t = window.setTimeout(() => {
      const ref = selectionRef();
      api
        .selection(id, {
          words: ref ?? undefined,
          item: selectedItem?.startsWith('i') ? selectedItem : undefined,
          clip: selectedItem?.startsWith('c') ? selectedItem : undefined,
          playhead: playheadRef.current,
        })
        .catch(() => undefined);
    }, 300);
    return () => window.clearTimeout(t);
  }, [id, selectionRef, selectedItem]);

  // 在時間軸點了片段或項目：右側自動切到「屬性」
  useEffect(() => {
    if (selectedItem && prefs.blocks.dock && prefs.tabs.inspect) update(() => ({ tab: 'inspect' }));
  }, [selectedItem]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 播放頭所在（或剛講完）的字：新增文字、配音、封面用 */
  const anchorWord = playhead.media
    ? (words.get(playhead.media) ?? []).filter((w) => w.kept && w.start <= playhead.sec + 0.02).at(-1)?.id
    : undefined;

  const addText = useCallback(async () => {
    const text = await ask({ title: '加文字', label: '會出現在目前播放的位置（標題字卡樣式，之後可以在「屬性」改樣式和長度）。', placeholder: '例如：重點來了', okText: '加入' });
    if (!text) return;
    try {
      let track = tracks?.tracks.find((t) => t.kind === 'text' && t.role !== 'caption');
      if (!track) {
        await api.op(id, 'tracks', { add: [{ role: 'title' }] });
        track = (await api.tracks(id)).tracks.find((t) => t.kind === 'text' && t.role !== 'caption');
      }
      await act(() => api.op(id, 'items', { add: [{ track: track!.id, at: anchorWord ?? 'start', text, template: 'title' }] }));
    } catch (e) {
      flash(msg(e), true);
    }
  }, [ask, tracks, id, act, anchorWord, flash]);

  /** 常駐標題：整支影片都在，大字、可兩行、【】關鍵字變色 */
  const addHeadline = useCallback(async () => {
    const text = await ask({
      title: '加常駐標題',
      label: '整支影片都會顯示在上方。可以換行成兩行；用【】包起來的字會變色，例如：\n用 Claude【10 分鐘】\n剪好一支短影音',
      placeholder: '用 Claude【10 分鐘】\n剪好一支短影音',
      multiline: true,
      okText: '加入',
    });
    if (!text) return;
    try {
      let track = tracks?.tracks.find((t) => t.kind === 'text' && t.role !== 'caption');
      if (!track) {
        await api.op(id, 'tracks', { add: [{ role: 'title' }] });
        track = (await api.tracks(id)).tracks.find((t) => t.kind === 'text' && t.role !== 'caption');
      }
      await act(() => api.op(id, 'items', { add: [{ track: track!.id, at: 'start', end: 'end', text, template: 'headline' }] }));
    } catch (e) {
      flash(msg(e), true);
    }
  }, [ask, tracks, id, act, flash]);

  const addVoice = useCallback(async () => {
    const text = await ask({ title: '加配音', label: '用 macOS 內建的台灣中文語音念出來，放在目前播放的位置。', placeholder: '要念的內容', multiline: true, okText: '產生配音' });
    if (text) void act(() => api.tts(id, text, anchorWord ?? 'start'));
  }, [ask, act, id, anchorWord]);

  // 快捷鍵
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return;
      if (document.querySelector('.modal')) return;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        void act(() => (e.shiftKey ? api.redo(id) : api.undo(id)));
      } else if (e.key === ' ') {
        e.preventDefault();
        ctl.current?.toggle();
      } else if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        cutSelection(false);
      } else if (e.key === 'Enter') {
        if (el.tagName === 'BUTTON') return;
        e.preventDefault();
        cutSelection(true);
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (el.tagName === 'BUTTON' && el.closest('.seg, .tl-zoom')) return;
        e.preventDefault();
        const n = e.shiftKey ? (projectRef.current?.fps ?? 30) : 1;
        ctl.current?.step(e.key === 'ArrowLeft' ? -n : n);
      } else if (!mod && (e.key === '=' || e.key === '+')) {
        tl.current?.zoomIn();
      } else if (!mod && e.key === '-') {
        tl.current?.zoomOut();
      } else if (!mod && e.key === '0') {
        tl.current?.fit();
      } else if (e.key === 'Escape') {
        setSelection(null);
      } else if (e.key === '?') {
        setHelp(true);
      } else if (!mod && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'h') void captionEdit('highlight');
        else if (k === 'e') void captionEdit('text');
        else if (k === 'b') void captionEdit('break');
        else if (k === 'p') addPop();
      }
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [act, id, cutSelection, captionEdit, addPop]);

  projectRef.current = project;
  if (!project) return <div className="empty">載入中…</div>;
  const pickedClip = selectedItem?.startsWith('c') ? layout(project).find((c) => c.id === selectedItem) : undefined;
  const picked = (() => {
    for (const t of tracks?.tracks ?? []) {
      const item = t.items.find((i) => i.id === selectedItem);
      if (item) return { track: t, item };
    }
    return null;
  })();
  const clips = layout(project);
  const total = (clips.at(-1)?.end ?? 0) / project.fps;
  /** 轉場要加的切點：時間軸選取的片段；否則播放頭前後 2 秒內最近的切點 */
  const cutTarget = (() => {
    if (pickedClip && pickedClip.index > 0) return { clip: pickedClip.id, frame: pickedClip.start };
    const ph = playhead.timeline;
    if (ph === null) return null;
    const near = clips
      .filter((c) => c.index > 0)
      .map((c) => ({ c, d: Math.abs(c.start - ph) }))
      .sort((a, b) => a.d - b.d)[0];
    return near && near.d <= project.fps * 2 ? { clip: near.c.id, frame: near.c.start } : null;
  })();
  const projectJobs = Object.values(jobs)
    .filter((j) => j.project === id)
    .toSorted((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
    .slice(0, 8);
  const running = projectJobs.filter((j) => j.status === 'running' || j.status === 'queued');
  const currentWord = playhead.media ? words.get(playhead.media)?.find((w) => playhead.sec >= w.start && playhead.sec < w.end)?.id : undefined;
  const run = async (op: string, args: Record<string, unknown>) => {
    await act(() => api.op(id, op, args));
  };
  const { blocks, groups } = prefs;
  const openTab = prefs.tab && prefs.tabs[prefs.tab] ? prefs.tab : null;
  const selText = joinWords(selectedWords.map((w) => w.text));

  const tabContent = (tab: TabId): ReactNode => {
    switch (tab) {
      case 'inspect':
        if (pickedClip)
          return <ClipInspector key={pickedClip.id} project={project} clip={pickedClip} playhead={playhead.timeline} run={run} />;
        if (picked)
          return (
            <ItemInspector
              key={picked.item.id}
              project={id}
              visual={shortProps?.visuals.find((v): v is Extract<VisualLayer, { kind: 'text' }> => v.kind === 'text' && v.id === picked.item.id)}
              item={picked.item}
              track={picked.track}
              fps={project.fps}
              anchorTarget={anchorWord}
              templateY={picked.track.kind === 'text' ? shortProps?.textLook[picked.item.template ?? (picked.track.role === 'caption' ? 'subtitle' : 'title')].y : undefined}
              siblings={(tracks?.tracks ?? []).filter((t) => t.kind === picked.track.kind && t.id !== picked.track.id).map((t) => ({ id: t.id, name: t.name }))}
              onPatch={(fields) => void act(() => api.op(id, 'items', { update: [{ item: picked.item.id, ...fields }] }))}
              onRemove={() => {
                setSelectedItem(null);
                void act(() => api.op(id, 'items', { remove: [picked.item.id] }));
              }}
              onEditMusic={picked.track.role === 'bgm' ? () => setMusicEdit(picked.item.id) : undefined}
            />
          );
        return (
          <div className="dock-empty">
            <Icon name="sliders" size={28} />
            <p>在下方時間軸點一個片段、字卡或音效，就可以在這裡調整它的縮放、速度、轉場、音量和長度。</p>
          </div>
        );
      case 'media':
        return (
          <>
            <MediaPanel
              project={project}
              onAdd={() => setBrowsing(true)}
              onTranscribe={(m) => void act(() => api.transcribe(id, m))}
              onPreview={(m) => ctl.current?.seekSource(m, 0)}
            />
            <h3 className="dock-sub">B-roll 素材庫</h3>
            <AssetLibrary kind="broll" project={project} anchor={anchorWord} run={run} flash={flash} />
          </>
        );
      case 'sounds':
        return <AssetLibrary kind="sounds" project={project} anchor={anchorWord} run={run} flash={flash} onImportMusic={() => setBrowsingMusic(true)} />;
      case 'fx':
        return (
          <AssetLibrary
            kind="fx"
            project={project}
            anchor={anchorWord}
            run={run}
            flash={flash}
            onLut={(lut) => void act(() => api.op(id, 'effects', { grade: { lut } }))}
            cut={cutTarget}
          />
        );
      case 'captions':
        return (
          <CaptionPanel
            project={project}
            pages={shortProps?.captions?.pages.length ?? 0}
            styleSpec={shortProps?.captions?.styleSpec}
            emphasisDefault={shortProps?.captions?.emphasis ?? 'color'}
            fx={shortProps?.captions?.fx}
            sample={(shortProps?.captions?.pages ?? []).map((g) => g.words.map((w) => w.text).join('')).find((t) => [...t].length >= 4) ?? ''}
            selected={selectedWords.map((w) => w.id)}
            hasSelection={hasSelection}
            onAct={(a) => void captionAct(a)}
            onCheck={() => api.overlaps(id)}
            onSeek={(f) => ctl.current?.seekTimeline(f)}
            onStyle={(v) => void act(() => api.op(id, 'captions', v === 'off' ? { enabled: false } : { enabled: true, style: v }))}
            onCaption={(patch) => void act(() => api.op(id, 'captions', patch))}
            onEdit={(k) => void captionEdit(k)}
          />
        );
      case 'effects':
        return (
          <EffectsPanel
            project={project}
            pops={shortProps?.pops ?? []}
            zoomed={(shortProps?.framing ?? []).filter((f) => f.scale !== 1).length}
            hasSelection={hasSelection}
            onJumpZoom={(on) => void act(() => api.op(id, 'effects', { jumpZoom: on }))}
            onAddPop={addPop}
            onRemovePop={(popId) => void act(() => api.op(id, 'effects', { removePops: [popId] }))}
            onPopFx={(popId, fx) => void act(() => api.op(id, 'effects', { updatePops: [{ pop: popId, fx }] }))}
            onPopStyle={(popId, style) => void act(() => api.op(id, 'effects', { updatePops: [{ pop: popId, style }] }))}
            bgm={(tracks?.tracks ?? [])
              .filter((t) => t.role === 'bgm')
              .flatMap((t) => t.items.filter((i) => i.state !== 'missing').map((i) => ({ id: i.id, label: (i.src ?? '').split('/').pop() ?? i.id })))}
            beats={shortProps?.beats ?? []}
            onBeats={(args) => void act(() => api.op(id, 'beats', args))}
            onAddBeatEffect={(kind, every) => {
              const ref = selectionRef();
              void act(() => api.op(id, 'beats', { addEffects: [{ kind, every, ...(ref && { word: ref }) }] }));
            }}
            focus={shortProps?.focus ?? []}
            onRemoveFocus={(fid) => void act(() => api.op(id, 'effects', { removeFocus: [fid] }))}
            onSeek={(f) => ctl.current?.seekTimeline(f)}
          />
        );
      case 'look':
        return (
          <LookPanel
            project={project}
            onGrade={(grade) => void act(() => api.op(id, 'effects', { grade }))}
            onEffect={(patch) => void act(() => api.op(id, 'effects', patch))}
            onSettings={(patch) => void act(() => api.op(id, 'settings', patch))}
          />
        );
      case 'style':
        return (
          <StylePanel
            id={id}
            project={project}
            version={project.version}
            hasSelection={hasSelection}
            shortProps={shortProps}
            onSeek={(f) => ctl.current?.seekTimeline(f)}
            onPack={(pack) => act(() => api.applyPack(id, pack))}
            onRecipe={applyRecipe}
            onSettings={(patch) => void act(() => api.op(id, 'settings', patch))}
          />
        );
      case 'cover':
        return (
          <CoverPanel
            project={project}
            anchor={anchorWord}
            ask={ask}
            onCover={async (body) => {
              try {
                const r = await api.cover(id, body);
                flash(r.label);
                return r.url;
              } catch (e) {
                flash(msg(e), true);
                return undefined;
              }
            }}
          />
        );
      case 'history':
        return <HistoryPanel log={log} />;
    }
  };

  // 預覽是主要區域，拿剩下的空間；逐字稿是左邊固定寬度的一欄（沒有預覽時才撐滿）
  const cols = [blocks.transcript && (blocks.player ? 'var(--side-w)' : 'minmax(0, 1fr)'), blocks.player && 'minmax(0, 1fr)', blocks.dock && 'auto']
    .filter(Boolean)
    .join(' ');

  return (
    <div className="app">
      {/* ── 上方：專案、復原、長度、工作、檢視、說明、輸出 ── */}
      <header className="topbar">
        <Brand onClick={onHome} />
        {switcher}
        <div className="tb-group">
          <button className="icon-btn" disabled={!history.undo} onClick={() => void act(() => api.undo(id))} title="復原（⌘Z）" aria-label="復原">
            <Icon name="undo" />
          </button>
          <button className="icon-btn" disabled={!history.redo} onClick={() => void act(() => api.redo(id))} title="重做（⌘⇧Z）" aria-label="重做">
            <Icon name="redo" />
          </button>
        </div>
        <div className="tb-duration" title="成品長度">
          <strong>{fmt(total)}</strong>
          {brand && <DurationHint seconds={total} target={brand.targetSeconds} max={brand.maxSeconds} />}
        </div>
        <div className="tb-right">
          {projectJobs.length > 0 && (
            <Popover
              align="right"
              buttonClass={`jobs-btn${running.length ? ' busy' : ''}`}
              title="輸出、轉錄等工作的進度"
              button={
                running.length ? (
                  <>
                    <Icon name="spinner" size={16} className="spin" />
                    <span className="jobs-label">
                      {running[0]!.label} {Math.round(running[0]!.progress * 100)}%
                    </span>
                  </>
                ) : (
                  <>
                    <Icon name="check" size={16} />
                    <span className="jobs-label">工作</span>
                  </>
                )
              }
            >
              {() => (
                <div className="menu wide">
                  <div className="menu-label">工作</div>
                  <JobList jobs={projectJobs} />
                </div>
              )}
            </Popover>
          )}
          <Popover
            align="right"
            title="選擇要顯示的區塊"
            button={
              <>
                <Icon name="layout" />
                <span className="hide-narrow">檢視</span>
              </>
            }
          >
            {() => <ViewMenu prefs={prefs} update={update} />}
          </Popover>
          <button className="icon-btn" onClick={() => setHelp(true)} title="說明與快捷鍵（?）" aria-label="說明">
            <Icon name="help" />
          </button>
          <Popover
            align="right"
            buttonClass="primary"
            title="輸出影片或匯出到其他剪輯軟體"
            button={
              <>
                <Icon name="export" />
                <span>輸出</span>
              </>
            }
          >
            {(close) => (
              <ExportMenu
                project={project}
                jobs={projectJobs}
                clean={clean}
                onClean={setClean}
                onRender={(q) => {
                  close();
                  void act(async () => {
                    try {
                      return await api.render(id, q, clean);
                    } catch (e) {
                      // 授權檢查沒過（例如營利頻道用了自備音樂）：說明原因，使用者確認後才照樣輸出
                      const text = e instanceof Error ? e.message : String(e);
                      if (!text.startsWith('授權檢查沒通過')) throw e;
                      const ok = await ask({
                        title: '授權檢查沒通過',
                        label: `${text.split('\n').filter((l) => l.startsWith('- ')).join('\n')}\n\n確定這些素材可以用在營利頻道，仍要輸出成品嗎？`,
                        confirm: true,
                        okText: '我確認，仍要輸出',
                      });
                      if (ok === null) return { summary: '已取消輸出' };
                      return api.render(id, q, clean, true);
                    }
                  });
                }}
                onExport={(f) => {
                  close();
                  void act(() => api.exportFiles(id, f));
                }}
                onSettings={(patch) => void act(() => api.op(id, 'settings', patch))}
              />
            )}
          </Popover>
        </div>
      </header>

      {/* ── 工具列：依用途分組，需要選字的按鈕沒選字時會變灰 ── */}
      {blocks.toolbar && (
        <nav className="toolbar">
          {groups.edit && (
            <ToolGroup label="剪輯">
              <ToolButton icon="cut" label="剪掉" kbd="⌫" disabled={!hasSelection} onClick={() => cutSelection(false)} hint="把選取的字從影片剪掉" />
              <ToolButton icon="restore" label="還原" kbd="Enter" disabled={!hasSelection} onClick={() => cutSelection(true)} hint="把剪掉的字放回來" />
              <ToolButton icon="silence" label="去停頓" onClick={() => void act(() => api.op(id, 'remove_silence', {}))} hint="自動剪掉說話之間太長的停頓" />
            </ToolGroup>
          )}
          {groups.caption && (
            <ToolGroup label="字幕">
              <ToolButton icon="highlight" label="強調" kbd="H" disabled={!hasSelection} onClick={() => void captionEdit('highlight')} hint="字幕上用強調色顯示" />
              <ToolButton icon="edit" label="改字" kbd="E" disabled={!hasSelection} onClick={() => void captionEdit('text')} hint="修改字幕上的字（不影響剪輯）" />
              <ToolButton icon="wrap" label="換頁" kbd="B" disabled={!hasSelection} onClick={() => void captionEdit('break')} hint="字幕從這個字開始換新的一頁" />
              <ToolButton icon="hide" label="隱藏" disabled={!hasSelection} onClick={() => void captionEdit('hidden')} hint="這幾個字不出現在字幕上" />
            </ToolGroup>
          )}
          {groups.effect && (
            <ToolGroup label="特效">
              <ToolButton icon="pop" label="爆字" kbd="P" disabled={!hasSelection} onClick={addPop} hint="畫面中上方彈出大字，同時推近鏡頭" />
              <ToolButton
                icon="zoomIn"
                label="放大"
                disabled={!hasSelection}
                onClick={() => {
                  const ref = selectionRef();
                  if (!ref) return;
                  setPicking(ref);
                  flash('在預覽畫面框出要放大的地方');
                }}
                hint="講到選取的字時，畫面平滑推近到某個區域（螢幕錄影常用）"
              />
              <Popover
                buttonClass="tool"
                disabled={!hasSelection || !recipes?.recipes.length}
                title={hasSelection ? '一次套用多個效果（爆字＋音效＋字卡…）' : '組合技・先在逐字稿選字'}
                button={
                  <>
                    <Icon name="wand" size={20} />
                    <span>組合技</span>
                  </>
                }
              >
                {(close) => (
                  <div className="menu wide">
                    <div className="menu-label">套用到「{selText}」</div>
                    {recipes?.recipes.map((r) => (
                      <button
                        key={r.id}
                        className="menu-item"
                        onClick={() => {
                          close();
                          applyRecipe(r.id);
                        }}
                      >
                        <span>{r.id}</span>
                        <small>{r.description}</small>
                      </button>
                    ))}
                  </div>
                )}
              </Popover>
            </ToolGroup>
          )}
          {groups.insert && (
            <ToolGroup label="加入">
              <ToolButton icon="film" label="影片" onClick={() => setBrowsing(true)} hint="從這台電腦加入影片" />
              <ToolButton icon="text" label="文字" onClick={() => void addText()} hint="在播放位置加一段文字" />
              <ToolButton icon="captions" label="標題" onClick={() => void addHeadline()} hint="整支影片都在的常駐標題（大字、可兩行、關鍵字變色）" />
              <ToolButton icon="mic" label="配音" onClick={() => void addVoice()} hint="在播放位置加一段 AI 配音" />
              <ToolButton icon="music" label="音樂" onClick={() => setBrowsingMusic(true)} hint="從這台電腦匯入音樂（音訊檔，或影片取出聲音）當背景音樂，再選要用哪一段" />
              <ToolButton icon="sound" label="音效" onClick={() => void act(() => api.sfxAuto(id))} hint="自動幫開頭、標題字卡、爆字配上音效" />
            </ToolGroup>
          )}
        </nav>
      )}

      {/* ── 工作區：逐字稿｜預覽（主要）｜右側面板 ── */}
      <div className="workspace" style={{ gridTemplateColumns: cols || '1fr' }}>
        {blocks.transcript && (
          <section className="pane transcript-pane">
            <header className="pane-head">
              <h2>逐字稿</h2>
              {hasSelection ? (
                <span className="sel-chip" title={selectionRef() ?? ''}>
                  已選 {selectedWords.length} 個字：「{selText.length > 16 ? `${selText.slice(0, 16)}…` : selText}」
                  <button className="icon-btn" onClick={() => setSelection(null)} title="取消選取（Esc）" aria-label="取消選取">
                    <Icon name="close" size={14} />
                  </button>
                </span>
              ) : (
                transcripts.length > 0 && <span className="muted">點字跳到那裡・按住 Shift 再點，選一段</span>
              )}
            </header>
            <div className="pane-body">
              {transcripts.length ? (
                <TranscriptEditor
                  project={project}
                  transcripts={transcripts}
                  selection={selection}
                  currentWord={currentWord}
                  edits={captionSettings(project).edits}
                  popOfWord={popOfWord}
                  onPick={(media, index, word, extend) => {
                    setSelection((s) => (extend && s && s.media === media ? { ...s, to: index } : { media, from: index, to: index }));
                    if (!extend) ctl.current?.seekSource(media, word.start + 0.01);
                  }}
                />
              ) : (
                <GettingStarted project={project} jobs={projectJobs} onAdd={() => setBrowsing(true)} onTranscribe={(m) => void act(() => api.transcribe(id, m))} />
              )}
            </div>
          </section>
        )}
        {blocks.player && (
          <section className="pane player-pane">
            <StagePlayer
              project={project}
              props={playerProps}
              safeZone={shortProps?.safeZone ?? brand?.safeZone}
              ctl={ctl}
              onTime={setPlayhead}
              layout={{
                platform: project.settings.platform ?? brand?.platform ?? 'all',
                onPlatform: (platform) => void act(() => api.op(id, 'settings', { platform })),
                issues: shortProps?.layoutIssues ?? [],
                onIssue: (iss) => {
                  // 跳到問題出現後一點點（字卡剛出現的第一格還在淡入，看不到）
                  ctl.current?.seekTimeline(iss.at + Math.round(project.fps * 0.4));
                  const item = iss.ids.find((x) => /^i\d+$/.test(x));
                  if (item) setSelectedItem(item);
                },
              }}
              regionPick={
                picking
                  ? {
                      onPick: (r) => {
                        const word = picking;
                        setPicking(null);
                        void act(() => api.op(id, 'effects', { addFocus: [{ word, ...r }] }));
                      },
                      onCancel: () => setPicking(null),
                    }
                  : null
              }
              textEdit={{
                selected: selectedItem,
                onSelect: setSelectedItem,
                onLive: (item, pos) => setLivePos({ id: item, pos }),
                onCommit: (item, pos) =>
                  void act(() => api.op(id, 'items', { update: [{ item, pos }] })).then(() => window.setTimeout(() => setLivePos(null), 1500)),
              }}
            />
          </section>
        )}
        {blocks.dock && (
          <aside className={`dock${openTab ? ' open' : ''}`}>
            {openTab && (
              <div className="dock-content">
                <header className="dock-head">
                  <h2>{TABS.find(([t]) => t === openTab)?.[1]}</h2>
                  <button className="icon-btn" onClick={() => update(() => ({ tab: null }))} title="收起面板" aria-label="收起面板">
                    <Icon name="close" size={16} />
                  </button>
                </header>
                <div className="dock-body">{tabContent(openTab)}</div>
              </div>
            )}
            <nav className="rail" aria-label="面板">
              {TABS.filter(([t]) => prefs.tabs[t]).map(([t, label, icon]) => (
                <button key={t} className={`rail-btn${openTab === t ? ' on' : ''}`} onClick={() => update(() => ({ tab: openTab === t ? null : t }))} title={label}>
                  <Icon name={icon} size={20} />
                  <span>{label}</span>
                  {t === 'inspect' && (pickedClip || picked) && <i className="dot" />}
                </button>
              ))}
            </nav>
          </aside>
        )}
      </div>

      {/* ── 下方：時間軸（拖上緣調整高度） ── */}
      {blocks.timeline && (
        <TimelinePane height={prefs.timelineHeight} onHeight={(h) => update(() => ({ timelineHeight: h }))}>
          <MultiTimeline
            api={tl}
            extra={
              <button
                className="icon-btn"
                onClick={() => update((p) => ({ mode: 'custom', blocks: { ...p.blocks, timeline: false } }))}
                title="隱藏時間軸（可以在「檢視」打開）"
                aria-label="隱藏時間軸"
              >
                <Icon name="close" size={14} />
              </button>
            }
            project={project}
            props={shortProps}
            tracks={tracks}
            playhead={playhead.timeline}
            selected={selectedItem}
            actions={{
              onSeek: (f) => ctl.current?.seekTimeline(f),
              onSelect: setSelectedItem,
              onTrack: (patch) => void act(() => api.op(id, 'tracks', { update: [patch] })),
              onMain: (patch) => void act(() => api.op(id, 'tracks', { mainAudio: patch })),
              onCaptions: (enabled) => void act(() => api.op(id, 'captions', { enabled })),
              onAddTrack: (role) => void act(() => api.op(id, 'tracks', { add: [{ role }] })),
              onMoveItem: (item, frame) => void act(() => api.op(id, 'items', { update: [{ item, atFrame: frame }] })),
              onResizeItem: (item, frames) =>
                void act(() => api.op(id, 'items', { update: [{ item, durationMs: Math.round((frames / project.fps) * 1000), end: null }] })),
              onEditMusic: (item) => setMusicEdit(item),
            }}
          />
        </TimelinePane>
      )}

      {browsing && (
        <FileBrowser
          onClose={() => setBrowsing(false)}
          onPick={(path) => {
            setBrowsing(false);
            void act(() => api.importMedia(id, path));
          }}
        />
      )}
      {browsingMusic && (
        <FileBrowser
          accept="music"
          onClose={() => setBrowsingMusic(false)}
          onPick={(path) => {
            setBrowsingMusic(false);
            void act(async () => {
              const r = await api.importMusic(id, path);
              // 匯入後直接打開音樂剪輯器選段落
              setMusicEdit(r.item);
              return r;
            });
          }}
        />
      )}
      {musicEdit && (
        <MusicEditor
          project={id}
          item={musicEdit}
          flash={flash}
          onClose={() => setMusicEdit(null)}
          onApply={(fields) => {
            const item = musicEdit;
            setMusicEdit(null);
            void act(() => api.op(id, 'items', { update: [{ item, ...fields }] }));
          }}
        />
      )}
      {help && <HelpDialog onClose={() => setHelp(false)} />}
      {askDialog}
      {notice && (
        <div className={`notice ${notice.error ? 'error' : ''}`} role="status">
          {notice.text}
          {notice.href && (
            <a href={notice.href} target="_blank" rel="noreferrer">
              開啟
            </a>
          )}
          <button className="icon-btn" onClick={() => setNotice(null)} aria-label="關閉通知">
            <Icon name="close" size={14} />
          </button>
        </div>
      )}
    </div>
  );
}

function DurationHint({ seconds, target, max }: { seconds: number; target: [number, number]; max: number }) {
  const [lo, hi] = target;
  const state = seconds > max ? 'over' : seconds > hi || seconds < lo ? 'warn' : 'ok';
  const text = seconds > max ? `超過上限 ${max} 秒` : seconds > hi ? `比目標 ${lo}–${hi} 秒長` : seconds < lo ? `比目標 ${lo}–${hi} 秒短` : `在目標 ${lo}–${hi} 秒內`;
  return <span className={`badge ${state}`}>{text}</span>;
}

/** 時間軸區塊：上緣可以拖曳調整高度 */
function TimelinePane({ height, onHeight, children }: { height: number; onHeight: (h: number) => void; children: ReactNode }) {
  const [h, setH] = useState(height);
  const drag = useRef<{ y: number; h: number } | null>(null);
  useEffect(() => setH(height), [height]);
  const clamp = (v: number) => Math.round(Math.min(Math.max(v, 120), window.innerHeight * 0.7));
  return (
    <section className="timeline-pane" style={{ height: h }}>
      <div
        className="resizer"
        title="拖曳調整時間軸高度"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, h };
        }}
        onPointerMove={(e) => drag.current && setH(clamp(drag.current.h - (e.clientY - drag.current.y)))}
        onPointerUp={() => {
          drag.current = null;
          onHeight(h);
        }}
      />
      {children}
    </section>
  );
}

/** 「檢視」選單：簡易／完整，或逐一勾選要顯示的區塊、工具列按鈕、右側分頁 */
function ViewMenu({ prefs, update }: { prefs: LayoutPrefs; update: (fn: (p: LayoutPrefs) => Partial<LayoutPrefs>) => void }) {
  const check = (on: boolean, label: string, set: (v: boolean) => void) => (
    <label key={label} className="check-item">
      <input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} />
      {label}
    </label>
  );
  return (
    <div className="menu view-menu">
      <div className="menu-label">版面</div>
      <div className="seg full">
        <button className={prefs.mode === 'simple' ? 'on' : ''} onClick={() => update((p) => ({ ...PRESETS.simple, tab: p.tab }))}>
          簡易
        </button>
        <button className={prefs.mode === 'full' ? 'on' : ''} onClick={() => update((p) => ({ ...PRESETS.full, tab: p.tab }))}>
          完整
        </button>
        <button className={prefs.mode === 'custom' ? 'on' : ''} disabled>
          自訂
        </button>
      </div>
      <div className="menu-label">顯示區塊</div>
      <div className="check-grid">{BLOCKS.map(([k, l]) => check(prefs.blocks[k], l, (v) => update((p) => ({ mode: 'custom', blocks: { ...p.blocks, [k]: v } }))))}</div>
      <div className="menu-label">工具列按鈕</div>
      <div className="check-grid">{GROUPS.map(([k, l]) => check(prefs.groups[k], l, (v) => update((p) => ({ mode: 'custom', groups: { ...p.groups, [k]: v } }))))}</div>
      <div className="menu-label">右側面板分頁</div>
      <div className="check-grid">{TABS.map(([k, l]) => check(prefs.tabs[k], l, (v) => update((p) => ({ mode: 'custom', tabs: { ...p.tabs, [k]: v } }))))}</div>
      <p className="muted">設定只存在這台電腦的瀏覽器，不影響專案。</p>
    </div>
  );
}

const SHORTCUTS: [string, string][] = [
  ['點字', '跳到那個字'],
  ['Shift＋點字', '選一段'],
  ['⌫／Delete', '剪掉選取的字'],
  ['Enter', '還原選取的字'],
  ['空白鍵', '播放／暫停'],
  ['←／→', '上一格／下一格（加 Shift 一秒）'],
  ['＋／－／0', '時間軸放大／縮小／整支符合寬度'],
  ['⌘＋滾輪', '以游標為中心縮放時間軸（觸控板雙指也可以）'],
  ['H', '字幕強調色'],
  ['E', '改字幕'],
  ['B', '字幕從這裡換頁'],
  ['P', '設成爆字'],
  ['⌘Z／⌘⇧Z', '復原／重做'],
  ['Esc', '取消選取'],
  ['?', '打開這個說明'],
];

function HelpDialog({ onClose }: { onClose: () => void }) {
  return (
    <Modal title="怎麼用" onClose={onClose} wide>
      <div className="help">
        <Steps />
        <div>
          <div className="menu-label">快捷鍵</div>
          <table className="keys">
            <tbody>
              {SHORTCUTS.map(([k, v]) => (
                <tr key={k}>
                  <td>
                    <kbd>{k}</kbd>
                  </td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      <p className="muted">
        也可以直接在 Claude Code 說「幫我剪這支」「把第三句的『三個步驟』做成爆字」。你在這裡改的會標成綠色，Claude 改的是紫色；鎖定的片段 Claude 不會再動。
      </p>
    </Modal>
  );
}

/** 空專案：引導加入影片、轉逐字稿 */
function GettingStarted({ project, jobs, onAdd, onTranscribe }: { project: Project; jobs: JobView[]; onAdd: () => void; onTranscribe: (media: string) => void }) {
  const media = Object.values(project.media);
  const busy = jobs.find((j) => (j.type === 'transcribe' || j.type === 'import') && (j.status === 'running' || j.status === 'queued'));
  const untranscribed = media.filter((m) => m.status === 'ready' && (m.transcript === 'none' || m.transcript === 'error'));
  const step = !media.length ? 1 : 2;
  return (
    <div className="getting-started">
      <Steps at={step} />
      {busy ? (
        <div className="gs-card">
          <Icon name="spinner" size={28} className="spin" />
          <strong>
            {busy.label}…{Math.round(busy.progress * 100)}%
          </strong>
          <div className="progress">
            <div style={{ width: `${Math.round(busy.progress * 100)}%` }} />
          </div>
          <small className="muted">{busy.message || '完成後逐字稿會自動出現在這裡'}</small>
        </div>
      ) : !media.length ? (
        <div className="gs-card">
          <Icon name="film" size={32} />
          <strong>加入第一支影片</strong>
          <small className="muted">直式或橫式都可以，橫式會自動裁成直式。</small>
          <button className="primary big-btn" onClick={onAdd}>
            <Icon name="folder" /> 選擇影片
          </button>
        </div>
      ) : (
        <div className="gs-card">
          <Icon name="captions" size={32} />
          <strong>把影片轉成逐字稿</strong>
          <small className="muted">在這台電腦上辨識，不會上傳。一分鐘的影片大約十幾秒。</small>
          {untranscribed.map((m) => (
            <button key={m.id} className="primary big-btn" onClick={() => onTranscribe(m.id)}>
              轉錄 {m.name}
            </button>
          ))}
          {!untranscribed.length && <small className="muted">影片還在匯入中…</small>}
        </div>
      )}
    </div>
  );
}

// ── 播放器 ──────────────────────────────────────────────────
// 成品預覽：Remotion Player，跑的是和輸出相同的合成元件（字幕一模一樣）。
// 原始素材：一般影片播放器，用來看已剪掉的段落。
interface PlayerApi {
  seekTimeline(frame: number): void;
  seekSource(media: string, sec: number): void;
  toggle(): void;
  /** 暫停並前後移動幾格（逐格檢查） */
  step(frames: number): void;
}

function StagePlayer({
  project,
  props,
  safeZone,
  ctl,
  onTime,
  textEdit,
  layout,
  regionPick,
}: {
  project: Project;
  props: ShortProps | null;
  safeZone?: SafeZone;
  ctl: React.RefObject<PlayerApi | null>;
  onTime: (t: { media: string | null; sec: number; timeline: number | null }) => void;
  /** 在畫面上點選、拖曳字卡 */
  textEdit?: { selected: string | null; onSelect: (id: string) => void; onLive: (id: string, pos: TextPos) => void; onCommit: (id: string, pos: TextPos) => void };
  /** 發布平台（安全區）與版面問題 */
  layout?: { platform: Platform; onPlatform: (p: Platform) => void; issues: LayoutIssue[]; onIssue: (i: LayoutIssue) => void };
  /** 框選區域放大：有值時預覽進入框選模式 */
  regionPick?: { onPick: (r: { x: number; y: number; zoom: number }) => void; onCancel: () => void } | null;
}) {
  const player = useRef<PlayerRef>(null);
  const screen = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [mode, setMode] = useState<'cut' | 'source'>('cut');
  const [sourceMedia, setSourceMedia] = useState<string | null>(null);
  const [showSafe, setShowSafe] = useState(true);
  const projectRef = useRef(project);
  projectRef.current = project;
  const fps = project.fps;
  const total = props?.durationInFrames ?? 0;

  const report = useCallback(
    (frame: number) => {
      const hit = timelineToSource(projectRef.current, frame);
      onTime({ media: hit?.clip.media ?? null, sec: hit ? hit.frame / fps : 0, timeline: frame });
    },
    [fps, onTime],
  );

  // 成品預覽：播放頭移動時回報目前的字（逐字稿標示用）
  useEffect(() => {
    const p = player.current;
    if (!p || mode !== 'cut') return;
    let last = 0;
    const onFrame = ({ detail }: { detail: { frame: number } }) => {
      const now = performance.now();
      if (now - last < 80) return;
      last = now;
      report(detail.frame);
    };
    p.addEventListener('frameupdate', onFrame);
    p.addEventListener('seeked', onFrame);
    return () => {
      p.removeEventListener('frameupdate', onFrame);
      p.removeEventListener('seeked', onFrame);
    };
  }, [mode, report, props]);

  // 一次只播一個：主畫面開始播放時，素材庫試聽會停下來
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    const onPlay = () => claimPlayback('stage', () => p.pause());
    p.addEventListener('play', onPlay);
    return () => p.removeEventListener('play', onPlay);
  }, [props]);

  // 原始素材：回報素材時間
  useEffect(() => {
    const v = video.current;
    if (!v || mode !== 'source' || !sourceMedia) return;
    const onT = () => {
      const f = Math.round(v.currentTime * fps);
      onTime({ media: sourceMedia, sec: v.currentTime, timeline: sourceToTimeline(projectRef.current, sourceMedia, f) });
    };
    v.addEventListener('timeupdate', onT);
    v.addEventListener('seeked', onT);
    return () => {
      v.removeEventListener('timeupdate', onT);
      v.removeEventListener('seeked', onT);
    };
  }, [mode, sourceMedia, fps, onTime]);

  ctl.current = {
    seekTimeline(frame) {
      setMode('cut');
      player.current?.seekTo(frame);
      report(frame);
    },
    seekSource(media, sec) {
      // 進位：落在這個字開始的那一格，而不是前一個字的最後一格
      const timeline = sourceToTimeline(projectRef.current, media, Math.ceil(sec * fps));
      if (timeline !== null) return this.seekTimeline(timeline);
      // 已剪掉的字：切到原始素材看
      player.current?.pause();
      setMode('source');
      setSourceMedia(media);
      const v = video.current;
      if (!v) return;
      const src = api.mediaUrl(project.id, media);
      if (!v.src.endsWith(src)) {
        v.src = src;
        v.addEventListener('loadedmetadata', () => (v.currentTime = sec), { once: true });
      } else v.currentTime = sec;
      onTime({ media, sec, timeline: null });
    },
    toggle() {
      if (mode === 'cut') player.current?.toggle();
      else if (video.current) void (video.current.paused ? video.current.play() : video.current.pause());
    },
    step(frames) {
      if (mode === 'cut') {
        const p = player.current;
        if (!p) return;
        p.pause();
        const f = Math.min(Math.max(0, total - 1), Math.max(0, p.getCurrentFrame() + frames));
        p.seekTo(f);
        report(f);
      } else if (video.current) {
        video.current.pause();
        video.current.currentTime = Math.max(0, video.current.currentTime + frames / fps);
      }
    },
  };

  const empty = !props || props.durationInFrames < 1;
  return (
    <div className="player">
      <div className="viewer-head">
        <div className="seg" role="group" aria-label="預覽內容">
          <button className={mode === 'cut' ? 'on' : ''} onClick={() => setMode('cut')} title="剪好的成品（字幕、特效都在）">
            成品
          </button>
          <button className={mode === 'source' ? 'on' : ''} disabled={!sourceMedia} onClick={() => setMode('source')} title="原始影片（看已剪掉的段落）；在逐字稿點已剪掉的字會自動切過來">
            原始素材
          </button>
        </div>
        <div className="viewer-tools">
          {layout && layout.issues.length > 0 && (
            <Popover
              align="right"
              buttonClass="small issues-btn"
              title="字卡、字幕、爆字重疊，或放進平台介面會擋住的地方"
              button={
                <>
                  ⚠ 版面 {layout.issues.length}
                </>
              }
            >
              {(close) => (
                <div className="menu wide">
                  <div className="menu-label">版面問題（點一下跳過去）</div>
                  {layout.issues.map((iss, k) => (
                    <button
                      key={k}
                      className="menu-item"
                      onClick={() => {
                        close();
                        layout.onIssue(iss);
                      }}
                    >
                      <span>{timecode(iss.at, fps)}</span>
                      <small>{iss.message}</small>
                    </button>
                  ))}
                  <p className="muted menu-note">沒有指定位置的字卡、爆字會自動移開；這些是移不開、或手動放的位置。</p>
                </div>
              )}
            </Popover>
          )}
          <label className="safe-toggle" title="標出平台介面會擋住的區域（一般貼文；字幕和字卡不要放進去）">
            <input type="checkbox" checked={showSafe} onChange={(e) => setShowSafe(e.target.checked)} />
            安全區
          </label>
          {layout && (
            <select className="platform-select" value={layout.platform} onChange={(e) => layout.onPlatform(e.target.value as Platform)} title="要發的平台（決定安全區）">
              {PLATFORMS.map(([k, name]) => (
                <option key={k} value={k}>
                  {name}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>
      {/* 畫面在可用空間內等比例放到最大（寬、高取小的），比例才不會被壓扁，安全區參考線才對得準 */}
      <div className="screen-fit">
        <div ref={screen} className="screen" style={{ '--ratio': project.width / project.height } as React.CSSProperties}>
          <div className="layer" style={{ display: mode === 'cut' ? 'block' : 'none' }}>
            {!empty && props && (
              <RemotionPlayer
                ref={player}
                component={Short}
                inputProps={props}
                durationInFrames={props.durationInFrames}
                fps={props.fps}
                compositionWidth={props.width}
                compositionHeight={props.height}
                style={{ width: '100%', height: '100%' }}
                controls={false}
                clickToPlay
                spaceKeyToPlayOrPause={false}
                acknowledgeRemotionLicense
              />
            )}
          </div>
          <video
            ref={video}
            className="layer"
            playsInline
            onClick={() => ctl.current?.toggle()}
            onPlay={() => claimPlayback('source', () => video.current?.pause())}
            style={{ display: mode === 'source' ? 'block' : 'none', objectFit: project.settings.fit === 'fill' ? 'cover' : 'contain' }}
          />
          {showSafe && safeZone && <SafeZoneOverlay zone={safeZone} />}
          {textEdit && (
            <TextHandles
              screen={screen}
              enabled={mode === 'cut' && !empty}
              selected={textEdit.selected}
              zone={safeZone}
              onSelect={textEdit.onSelect}
              onLive={textEdit.onLive}
              onCommit={textEdit.onCommit}
            />
          )}
          {regionPick && mode === 'cut' && (
            <RegionPicker
              area={
                props?.frame
                  ? { x: props.frame.x / props.width, y: props.frame.y / props.height, w: props.frame.w / props.width, h: props.frame.h / props.height }
                  : { x: 0, y: 0, w: 1, h: 1 }
              }
              onPick={regionPick.onPick}
              onCancel={regionPick.onCancel}
            />
          )}
          {mode === 'source' && <div className="removed-tag">原始素材（含已剪掉的段落）</div>}
          {empty && <div className="screen-empty">時間軸是空的</div>}
        </div>
      </div>
      <Transport
        player={player}
        video={video}
        mode={mode}
        fps={fps}
        total={total}
        ready={props}
        onToggle={() => ctl.current?.toggle()}
        onStep={(n) => ctl.current?.step(n)}
        onSeek={(f) => (mode === 'cut' ? ctl.current?.seekTimeline(f) : video.current && (video.current.currentTime = f / fps))}
      />
    </div>
  );
}

/** 播放控制列：時間碼、到開頭／上一格／播放／下一格／到結尾、靜音、全螢幕 */
function Transport({
  player,
  video,
  mode,
  fps,
  total,
  ready,
  onToggle,
  onStep,
  onSeek,
}: {
  player: React.RefObject<PlayerRef | null>;
  video: React.RefObject<HTMLVideoElement | null>;
  mode: 'cut' | 'source';
  fps: number;
  total: number;
  /** 播放器重新建立時（內容變了）要重新掛事件 */
  ready: unknown;
  onToggle: () => void;
  onStep: (frames: number) => void;
  onSeek: (frame: number) => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [frame, setFrame] = useState(0);
  const [srcTotal, setSrcTotal] = useState(0);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    if (mode === 'cut') {
      const p = player.current;
      if (!p) return;
      const sync = () => setPlaying(p.isPlaying());
      const onFrame = ({ detail }: { detail: { frame: number } }) => setFrame(detail.frame);
      p.addEventListener('play', sync);
      p.addEventListener('pause', sync);
      p.addEventListener('ended', sync);
      p.addEventListener('frameupdate', onFrame);
      p.addEventListener('seeked', onFrame);
      sync();
      setFrame(p.getCurrentFrame());
      return () => {
        p.removeEventListener('play', sync);
        p.removeEventListener('pause', sync);
        p.removeEventListener('ended', sync);
        p.removeEventListener('frameupdate', onFrame);
        p.removeEventListener('seeked', onFrame);
      };
    }
    const v = video.current;
    if (!v) return;
    const sync = () => {
      setPlaying(!v.paused);
      setFrame(Math.round(v.currentTime * fps));
      if (Number.isFinite(v.duration)) setSrcTotal(Math.round(v.duration * fps));
    };
    const events = ['play', 'pause', 'timeupdate', 'seeked', 'loadedmetadata'] as const;
    for (const ev of events) v.addEventListener(ev, sync);
    sync();
    return () => {
      for (const ev of events) v.removeEventListener(ev, sync);
    };
  }, [mode, ready, fps, player, video]);

  const length = mode === 'cut' ? total : srcTotal;
  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    const p = player.current;
    if (p) {
      if (next) p.mute();
      else p.unmute();
    }
    if (video.current) video.current.muted = next;
  };
  const fullscreen = () => {
    if (mode === 'cut') player.current?.requestFullscreen();
    else void video.current?.requestFullscreen();
  };
  return (
    <div className="transport">
      <span className="tc" title="目前位置／總長度（分:秒:格）">
        <strong>{timecode(frame, fps)}</strong>
        <small> / {timecode(length, fps)}</small>
      </span>
      <div className="tp-buttons">
        <button className="icon-btn" onClick={() => onSeek(0)} title="回到開頭" aria-label="回到開頭">
          <Icon name="toStart" size={16} />
        </button>
        <button className="icon-btn" onClick={() => onStep(-1)} title="上一格（←，加 Shift 退一秒）" aria-label="上一格">
          <Icon name="prev" size={18} />
        </button>
        <button className="play-btn" onClick={onToggle} title={playing ? '暫停（空白鍵）' : '播放（空白鍵）'} aria-label={playing ? '暫停' : '播放'}>
          <Icon name={playing ? 'pause' : 'play'} size={18} />
        </button>
        <button className="icon-btn" onClick={() => onStep(1)} title="下一格（→，加 Shift 進一秒）" aria-label="下一格">
          <Icon name="next" size={18} />
        </button>
        <button className="icon-btn" onClick={() => onSeek(Math.max(0, length - 1))} title="跳到結尾" aria-label="跳到結尾">
          <Icon name="toEnd" size={16} />
        </button>
      </div>
      <div className="tp-right">
        <button className={`icon-btn${muted ? ' on' : ''}`} onClick={toggleMute} title={muted ? '取消靜音' : '靜音'} aria-label="靜音">
          <Icon name={muted ? 'mute' : 'sound'} size={16} />
        </button>
        <button className="icon-btn" onClick={fullscreen} title="全螢幕" aria-label="全螢幕">
          <Icon name="expand" size={16} />
        </button>
      </div>
    </div>
  );
}

/** 平台介面會擋住的地方：上方一條、下方一條、左右邊緣，加上右側按鈕欄（中間以下） */
function SafeZoneOverlay({ zone }: { zone: SafeZone }) {
  const pct = (n: number) => `${n * 100}%`;
  const col = zone.column;
  return (
    <div className="safe-zone" title="平台介面會擋住的區域（一般貼文），字幕和字卡不要放這裡">
      <div style={{ top: 0, left: 0, right: 0, height: pct(zone.top) }} />
      <div style={{ bottom: 0, left: 0, right: 0, height: pct(zone.bottom) }} />
      <div className="edge" style={{ top: pct(zone.top), bottom: pct(zone.bottom), left: 0, width: pct(zone.left) }} />
      <div className="edge" style={{ top: pct(zone.top), bottom: pct(col ? 1 - col.from : zone.bottom), right: 0, width: pct(zone.right) }} />
      {col && <div style={{ top: pct(col.from), bottom: pct(zone.bottom), right: 0, width: pct(col.width) }} />}
    </div>
  );
}

// ── 逐字稿 ──────────────────────────────────────────────────
function TranscriptEditor({
  project,
  transcripts,
  selection,
  currentWord,
  edits,
  popOfWord,
  onPick,
}: {
  project: Project;
  transcripts: UiTranscript[];
  selection: Selection | null;
  currentWord?: string;
  edits: Record<string, CaptionWordEdit>;
  popOfWord: Map<string, { id: string; first: boolean }>;
  onPick: (media: string, index: number, word: UiWord, extend: boolean) => void;
}) {
  return (
    <div className="sentences">
      {transcripts.map((t) => {
        let index = -1;
        const lo = selection?.media === t.media ? Math.min(selection.from, selection.to) : -1;
        const hi = selection?.media === t.media ? Math.max(selection.from, selection.to) : -2;
        return (
          <div key={t.media}>
            {transcripts.length > 1 && <h4>{project.media[t.media]?.name}</h4>}
            {t.sentences.map((s) => {
              const kept = s.words.filter((w) => w.kept).length;
              const state = kept === s.words.length ? 'all' : kept === 0 ? 'none' : 'part';
              const first = index + 1;
              return (
                <p key={s.id} className={`sentence ${state}`}>
                  <button
                    className="sid"
                    title="選取整句"
                    onClick={(e) => {
                      onPick(t.media, first, s.words[0]!, false);
                      onPick(t.media, first + s.words.length - 1, s.words.at(-1)!, true);
                      e.stopPropagation();
                    }}
                  >
                    {s.id}
                  </button>
                  {s.words.map((w) => {
                    index += 1;
                    const i = index;
                    const ed = edits[w.id];
                    const pop = popOfWord.get(w.id);
                    const cls = [
                      'word',
                      w.kept ? '' : 'removed',
                      i >= lo && i <= hi ? 'selected' : '',
                      w.id === currentWord ? 'current' : '',
                      ed?.highlight ? 'cap-hl' : '',
                      ed?.hidden ? 'cap-hidden' : '',
                      ed?.text !== undefined ? 'cap-edited' : '',
                      pop ? 'fx-pop' : '',
                    ].join(' ');
                    const tip = [`${w.id}・${fmt(w.start)}`, ed?.text !== undefined && `字幕：${ed.text}`, ed?.hidden && '字幕隱藏']
                      .filter(Boolean)
                      .join('・');
                    return (
                      <span key={w.id} className={cls} title={tip} onClick={(e) => onPick(t.media, i, w, e.shiftKey)}>
                        {ed?.break === 'before' && <span className="cap-break">⏎</span>}
                        {pop?.first && <span className="pop-tag">{pop.id}</span>}
                        {w.text}
                      </span>
                    );
                  })}
                </p>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function FileBrowser({ onClose, onPick, accept = 'video' }: { onClose: () => void; onPick: (path: string) => void; accept?: 'video' | 'music' }) {
  const [dir, setDir] = useState<{ path: string; parent: string | null; entries: FsEntry[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const open = useCallback((path?: string) => {
    api
      .fs(path, accept)
      .then((d) => {
        setDir(d);
        setError(null);
      })
      .catch((e) => setError(msg(e)));
  }, []);
  useEffect(() => open(), [open]);
  const music = accept === 'music';
  const size = (n?: number) => (n ? (n > 1e9 ? `${(n / 1e9).toFixed(1)} GB` : `${Math.round(n / 1e6)} MB`) : '');
  return (
    <Modal title={music ? '選擇音樂' : '選擇影片'} onClose={onClose} wide>
      <div className="path">
        {dir?.parent && (
          <button className="small" onClick={() => open(dir.parent!)}>
            ↑ 上一層
          </button>
        )}
        <code>{dir?.path}</code>
      </div>
      {error && <p className="error">{error}</p>}
      <ul className="files">
        {dir?.entries.map((e) => (
          <li key={e.path} className={e.type} onClick={() => (e.type === 'dir' ? open(e.path) : onPick(e.path))}>
            <Icon name={e.type === 'dir' ? 'folder' : e.type === 'audio' ? 'music' : 'film'} size={16} /> {e.name}
            <small>{size(e.size)}</small>
          </li>
        ))}
        {dir && !dir.entries.length && <li className="muted">{music ? '這個資料夾沒有音樂或影片' : '這個資料夾沒有影片'}</li>}
      </ul>
      <p className="muted">
        {music
          ? '列出音訊檔（mp3、m4a、wav…）和影片檔（會取出聲音）；會複製一份到素材庫，原檔不會被修改。授權請自行確認。'
          : '只列出影片檔；匯入時引用原檔，不會複製或修改。'}
      </p>
    </Modal>
  );
}

createRoot(document.getElementById('root')!).render(<App />);
