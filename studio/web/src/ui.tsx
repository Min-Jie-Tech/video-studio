// 編輯台共用元件：圖示、下拉選單、對話框、版面設定（哪些區塊要顯示）。
import { type ReactNode, useCallback, useEffect, useRef, useState } from 'react';

// ── 圖示 ────────────────────────────────────────────────────
// 24×24 線條圖示，顏色跟著文字
const PATHS = {
  undo: ['M9 14 4 9l5-5', 'M4 9h10.5a5.5 5.5 0 0 1 0 11H11'],
  redo: ['m15 14 5-5-5-5', 'M20 9H9.5a5.5 5.5 0 0 0 0 11H13'],
  cut: ['M6 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 'M20 4 8.12 15.88', 'M14.47 14.48 20 20', 'M8.12 8.12 12 12'],
  restore: ['M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8', 'M3 3v5h5'],
  silence: ['M2 12h6', 'M22 12h-6', 'M12 2v2', 'M12 8v2', 'M12 14v2', 'M12 20v2', 'm19 9-3 3 3 3', 'm5 15 3-3-3-3'],
  highlight: ['m9 11-6 6v3h9l3-3', 'm22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4'],
  edit: ['M12 20h9', 'M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z'],
  wrap: ['M20 4v7a4 4 0 0 1-4 4H4', 'm9 10-5 5 5 5'],
  hide: [
    'M9.88 9.88a3 3 0 1 0 4.24 4.24',
    'M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68',
    'M6.61 6.61A13.53 13.53 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61',
    'M2 2l20 20',
  ],
  pop: ['M13 2 3 14h9l-1 8 10-12h-9l1-8z'],
  wand: ['M15 4V2', 'M15 16v-2', 'M8 9h2', 'M20 9h2', 'M17.8 11.8 19 13', 'M17.8 6.2 19 5', 'm3 21 9-9', 'M12.2 6.2 11 5'],
  text: ['M4 7V4h16v3', 'M9 20h6', 'M12 4v16'],
  mic: ['M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z', 'M19 10v2a7 7 0 0 1-14 0v-2', 'M12 19v3'],
  sound: ['M11 5 6 9H2v6h4l5 4V5z', 'M15.54 8.46a5 5 0 0 1 0 7.07', 'M19.07 4.93a10 10 0 0 1 0 14.14'],
  music: ['M9 18V5l12-2v13', 'M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6z', 'M18 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z'],
  film: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M7 3v18', 'M17 3v18', 'M3 8h4', 'M3 16h4', 'M17 8h4', 'M17 16h4'],
  library: ['M21 8v13H3V8', 'M1 3h22v5H1z', 'M10 12h4'],
  captions: [
    'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z',
    'M10.5 9.5H9A1.5 1.5 0 0 0 7.5 11v2A1.5 1.5 0 0 0 9 14.5h1.5',
    'M16.5 9.5H15a1.5 1.5 0 0 0-1.5 1.5v2a1.5 1.5 0 0 0 1.5 1.5h1.5',
  ],
  sparkles: ['M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z', 'M19 15v4', 'M17 17h4', 'M5 3v4', 'M3 5h4'],
  sun: [
    'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    'M12 2v2',
    'M12 20v2',
    'm4.93 4.93 1.41 1.41',
    'm17.66 17.66 1.41 1.41',
    'M2 12h2',
    'M20 12h2',
    'm6.34 17.66-1.41 1.41',
    'm19.07 4.93-1.41 1.41',
  ],
  palette: ['M12 22a10 10 0 1 1 10-10c0 2.2-1.8 3-3.5 3H16a2 2 0 0 0-1.5 3.3A1.9 1.9 0 0 1 12 22z', 'M7.5 10.5h.01', 'M10.5 7h.01', 'M15.5 7.5h.01'],
  image: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M9 10a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z', 'm21 15-5-5L5 21'],
  clock: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M12 7v5l3 2'],
  sliders: ['M4 21v-7', 'M4 10V3', 'M12 21v-9', 'M12 8V3', 'M20 21v-5', 'M20 12V3', 'M1 14h6', 'M9 8h6', 'M17 16h6'],
  export: ['M12 3v12', 'm7 8 5-5 5 5', 'M5 15v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4'],
  layout: ['M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z', 'M3 9h18', 'M9 21V9'],
  help: ['M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z', 'M9.1 9a3 3 0 0 1 5.8 1c0 2-3 3-3 3', 'M12 17h.01'],
  down: ['m6 9 6 6 6-6'],
  plus: ['M12 5v14', 'M5 12h14'],
  close: ['M18 6 6 18', 'M6 6l12 12'],
  check: ['M20 6 9 17l-5-5'],
  grid: ['M3 3h7v7H3z', 'M14 3h7v7h-7z', 'M14 14h7v7h-7z', 'M3 14h7v7H3z'],
  spinner: ['M21 12a9 9 0 1 1-6.22-8.56'],
  folder: ['M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13c0 1.1.9 2 2 2Z'],
  timeline: ['M3 6h18', 'M3 12h12', 'M3 18h8', 'M17 9v6', 'M13 15v6'],
  zoomIn: ['M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'm21 21-4.35-4.35', 'M11 8v6', 'M8 11h6'],
  zoomOut: ['M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16z', 'm21 21-4.35-4.35', 'M8 11h6'],
  fit: ['M8 3H5a2 2 0 0 0-2 2v3', 'M21 8V5a2 2 0 0 0-2-2h-3', 'M3 16v3a2 2 0 0 0 2 2h3', 'M16 21h3a2 2 0 0 0 2-2v-3'],
  toStart: ['M19 20 9 12l10-8v16z', 'M5 19V5'],
  toEnd: ['m5 4 10 8-10 8V4z', 'M19 5v14'],
  prev: ['m15 18-6-6 6-6'],
  next: ['m9 18 6-6-6-6'],
  mute: ['M11 5 6 9H2v6h4l5 4V5z', 'm22 9-6 6', 'm16 9 6 6'],
  expand: ['M15 3h6v6', 'M9 21H3v-6', 'M21 3l-7 7', 'M3 21l7-7'],
  play: ['M6 4v16l14-8z'],
  pause: ['M7 4h3v16H7z', 'M14 4h3v16h-3z'],
} as const;

export type IconName = keyof typeof PATHS;

export function Icon({ name, size = 18, className }: { name: IconName; size?: number; className?: string }) {
  const filled = name === 'play' || name === 'pause';
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={`icon${className ? ` ${className}` : ''}`}
      fill={filled ? 'currentColor' : 'none'}
      stroke="currentColor"
      strokeWidth={filled ? 0 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
    >
      {PATHS[name].map((d) => (
        <path key={d} d={d} />
      ))}
    </svg>
  );
}

// ── 下拉選單 ────────────────────────────────────────────────
/** 點按鈕打開、點外面或按 Esc 關閉 */
export function Popover({
  button,
  children,
  align = 'left',
  className,
  buttonClass,
  title,
  disabled,
}: {
  button: ReactNode;
  children: (close: () => void) => ReactNode;
  align?: 'left' | 'right';
  className?: string;
  buttonClass?: string;
  title?: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    addEventListener('pointerdown', onDown);
    addEventListener('keydown', onKey);
    return () => {
      removeEventListener('pointerdown', onDown);
      removeEventListener('keydown', onKey);
    };
  }, [open]);
  return (
    <div className={`popover-wrap${className ? ` ${className}` : ''}`} ref={ref}>
      <button className={`popover-btn${buttonClass ? ` ${buttonClass}` : ''}${open ? ' open' : ''}`} onClick={() => setOpen((o) => !o)} title={title} disabled={disabled} aria-expanded={open}>
        {button}
      </button>
      {open && <div className={`popover ${align}`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

// ── 對話框 ──────────────────────────────────────────────────
export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal" onPointerDown={onClose}>
      <div className={`dialog${wide ? ' wide' : ''}`} role="dialog" aria-label={title} onPointerDown={(e) => e.stopPropagation()}>
        <header>
          <h3>{title}</h3>
          <button className="icon-btn" onClick={onClose} title="關閉" aria-label="關閉">
            <Icon name="close" />
          </button>
        </header>
        {children}
      </div>
    </div>
  );
}

export interface AskOptions {
  title: string;
  label?: string;
  initial?: string;
  placeholder?: string;
  /** 多行輸入（配音稿） */
  multiline?: boolean;
  okText?: string;
  /** 允許空白送出（例如「留空＝還原原文」） */
  allowEmpty?: boolean;
  /** 只要確認、不用輸入文字（確定回傳空字串） */
  confirm?: boolean;
}

/** 取代瀏覽器的 prompt()：回傳 [ask, 對話框元素]；ask 會等使用者按確定（回傳文字）或取消（回傳 null） */
export function useAsk(): [(opts: AskOptions) => Promise<string | null>, ReactNode] {
  const [req, setReq] = useState<(AskOptions & { resolve: (v: string | null) => void }) | null>(null);
  const ask = useCallback((opts: AskOptions) => new Promise<string | null>((resolve) => setReq({ ...opts, resolve })), []);
  const done = (v: string | null) => {
    req?.resolve(v);
    setReq(null);
  };
  return [ask, req ? <AskDialog key={req.title} {...req} onDone={done} /> : null];
}

function AskDialog({ title, label, initial, placeholder, multiline, okText, allowEmpty, confirm, onDone }: AskOptions & { onDone: (v: string | null) => void }) {
  const [value, setValue] = useState(initial ?? '');
  const ok = confirm || allowEmpty || value.trim().length > 0;
  const submit = () => ok && onDone(value.trim());
  return (
    <Modal title={title} onClose={() => onDone(null)}>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        {label && <p className={confirm ? 'ask-message' : 'muted'}>{label}</p>}
        {confirm ? null : multiline ? (
          <textarea
            autoFocus
            rows={4}
            value={value}
            placeholder={placeholder}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && submit()}
          />
        ) : (
          <input autoFocus value={value} placeholder={placeholder} onChange={(e) => setValue(e.target.value)} />
        )}
        <div className="dialog-actions">
          <button type="button" onClick={() => onDone(null)}>
            取消
          </button>
          <button type="submit" className="primary" disabled={!ok}>
            {okText ?? '確定'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

// ── 版面設定 ────────────────────────────────────────────────
export type BlockId = 'toolbar' | 'player' | 'transcript' | 'timeline' | 'dock';
export type GroupId = 'edit' | 'caption' | 'effect' | 'insert';
export type TabId = 'inspect' | 'media' | 'sounds' | 'fx' | 'captions' | 'effects' | 'look' | 'style' | 'cover' | 'history';

export const BLOCKS: [BlockId, string][] = [
  ['toolbar', '工具列'],
  ['player', '預覽畫面'],
  ['transcript', '逐字稿'],
  ['timeline', '時間軸'],
  ['dock', '右側面板'],
];
export const GROUPS: [GroupId, string][] = [
  ['edit', '剪輯'],
  ['caption', '字幕'],
  ['effect', '特效'],
  ['insert', '加入'],
];
export const TABS: [TabId, string, IconName][] = [
  ['inspect', '屬性', 'sliders'],
  ['media', '素材', 'film'],
  ['sounds', '音效庫', 'sound'],
  ['fx', '特效庫', 'sparkles'],
  ['captions', '字幕', 'captions'],
  ['effects', '動態', 'pop'],
  ['look', '畫面', 'sun'],
  ['style', '風格', 'palette'],
  ['cover', '封面', 'image'],
  ['history', '紀錄', 'clock'],
];

export interface LayoutPrefs {
  mode: 'simple' | 'full' | 'custom';
  blocks: Record<BlockId, boolean>;
  groups: Record<GroupId, boolean>;
  tabs: Record<TabId, boolean>;
  /** 右側面板目前打開的分頁（null＝收起來，只剩圖示列） */
  tab: TabId | null;
  timelineHeight: number;
}

const all = <K extends string>(keys: readonly (readonly [K, ...unknown[]])[], on = true) =>
  Object.fromEntries(keys.map(([k]) => [k, on])) as Record<K, boolean>;

/** 簡易：一般使用者常用的就好；完整：全部打開 */
export const PRESETS: Record<'simple' | 'full', Omit<LayoutPrefs, 'tab' | 'timelineHeight'>> = {
  simple: {
    mode: 'simple',
    blocks: all(BLOCKS),
    groups: { edit: true, caption: true, effect: true, insert: true },
    tabs: { ...all(TABS), history: false },
  },
  full: { mode: 'full', blocks: all(BLOCKS), groups: all(GROUPS), tabs: all(TABS) },
};

const STORAGE_KEY = 'studio.layout.v1';
const DEFAULT: LayoutPrefs = { ...PRESETS.simple, tab: 'media', timelineHeight: 300 };

function loadPrefs(): LayoutPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT;
    const saved = JSON.parse(raw) as Partial<LayoutPrefs>;
    // 舊版的「素材庫」分頁拆成音效庫和特效庫
    if ((saved.tab as string) === 'library') saved.tab = 'sounds';
    // 簡易模式跟著預設走（新增分頁時才看得到）
    if (saved.mode === 'simple') saved.tabs = { ...PRESETS.simple.tabs };
    return {
      ...DEFAULT,
      ...saved,
      blocks: { ...DEFAULT.blocks, ...saved.blocks },
      groups: { ...DEFAULT.groups, ...saved.groups },
      tabs: { ...DEFAULT.tabs, ...saved.tabs },
    };
  } catch {
    return DEFAULT;
  }
}

/** 版面偏好：存在這台電腦的瀏覽器裡（每個人自己的習慣，不影響專案） */
export function useLayoutPrefs() {
  const [prefs, setPrefs] = useState<LayoutPrefs>(loadPrefs);
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
    } catch {
      // 無痕模式等情況存不了，就只在這次使用
    }
  }, [prefs]);
  const update = useCallback((fn: (p: LayoutPrefs) => Partial<LayoutPrefs>) => setPrefs((p) => ({ ...p, ...fn(p) })), []);
  return { prefs, update };
}
