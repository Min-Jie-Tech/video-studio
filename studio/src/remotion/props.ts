// 合成元件的輸入資料。服務（輸出、預覽圖）和編輯台（Player）用同一份，畫面才會一致。
// 必須是可序列化成 JSON 的 type（不能用 interface，Remotion 要求 props 符合 Record<string, unknown>）。
import type { AnimSpec } from '../model/anim.ts';
import type { LayoutIssue } from '../model/arrange.ts';
import type { TextStyleSpec } from '../model/textstyle.ts';
import type { FocusSpan } from '../model/focus.ts';
import type { StageLook, StageView } from './stage/engine.ts';
import type { SafeZone } from '../model/safezone.ts';
import type { CaptionTrack } from '../model/captions.ts';
import type { WordFxAct } from '../model/capfx.ts';
import type { OwnFonts } from '../model/ownfont.ts';
import type { EndingAct, EndingAsk, EndingColors, EndingFont, EndingPart, EndingTimes } from '../model/ending.ts';
import type { FontSpec } from './fonts.ts';

export type VideoSegment = {
  /** 這一段的音量（dB）；沒有就是 0 */
  gainDb?: number;
  /** 時間軸起點（影格） */
  from: number;
  duration: number;
  src: string;
  /** 素材內起點（影格，代理檔與專案同 fps） */
  trimBefore: number;
  /** 播放速度，預設 1 */
  playbackRate?: number;
  /** 自動轉直式：關鍵點（素材秒數, 關注點 X）與可見寬度比例 */
  reframe?: { keys: [number, number][]; visible: number };
};

export type VideoSource =
  | { kind: 'segments'; segments: VideoSegment[] }
  | { kind: 'baked'; src: string }
  /** 封面：一張已經調色、裁好的畫面 */
  | { kind: 'still'; src: string }
  /** 透明疊層（匯出給剪輯軟體）：沒有影片、背景透明 */
  | { kind: 'none' };

export type CaptionLook = {
  fontFamily: string;
  /** 沒給就用合成元件內建的 staticFile 字型（輸出時）；編輯台給 /fonts/... */
  fontSrc?: string;
  fontWeight: number;
  size: number;
  color: string;
  strokeColor: string;
  strokeWidth: number;
  highlightColor: string;
  /** 底框顏色（開啟底框時用） */
  boxColor: string;
  /** 字幕中心的垂直位置（佔畫面高度比例） */
  positionY: number;
  /** 安全區左右邊界（比例），字幕只放在這中間 */
  safeLeft: number;
  safeRight: number;
  /** 按鈕欄上面的右邊界（比例）：開頭大字放在上面，可以用到這裡 */
  safeEdge?: number;
  /** 英文、數字另外用的字型（品牌字型）：family 名稱、remotion-public/fonts/ 的檔名；src 只有編輯台給（輸出時用 staticFile）。中文還是用 fontFamily */
  latin?: { family: string; file: string; src?: string };
};

/** 字型順序：英文字型（只涵蓋拉丁字母，中文會往後找）→ 字幕字型 → 系統字型 */
export const fontStack = (look: Pick<CaptionLook, 'fontFamily' | 'latin'>) =>
  `${look.latin ? `'${look.latin.family}', ` : ''}'${look.fontFamily}', 'Noto Sans TC', 'PingFang TC', sans-serif`;

/** 每段時間軸的基本縮放（跳剪交替推近） */
/** x：放大時左右不動的那一點（畫面比例），沒有就是正中間；人靠一邊時往臉那邊放大（model/face-room.ts） */
export type FramingSpan = { from: number; duration: number; scale: number; x?: number };
/** 爆字時鏡頭快速推近再拉回 */
export type Punch = { start: number; end: number; amount: number };
export type PopText = {
  id: string;
  start: number;
  end: number;
  text: string;
  /** 自動排版移開後的中心高度 */
  y?: number;
  /** 花字樣式；沒有就用 style.yaml 的爆字顏色、描邊 */
  styleSpec?: TextStyleSpec;
  /** 自己匯入的字型：每一行量好的寬度（em） */
  wide?: number[];
  /** 字的特效；keep：碎屑不能蓋到的地方 */
  fx?: WordFxAct;
  keep?: number[][];
};

export type EffectLook = {
  /** 推近的中心（畫面高度比例） */
  anchorY: number;
  popSize: number;
  /** 爆字中心的垂直位置（畫面高度比例） */
  popY: number;
  popColor: string;
  popStrokeColor: string;
  popStrokeWidth: number;
};

/** 其他軌道解析後的項目（時間軸影格），依疊放順序排列 */
export type VisualLayer =
  | {
      kind: 'video';
      id: string;
      start: number;
      end: number;
      src: string;
      /** 圖片（png、jpg、webp、gif）用 Img，其他用影片 */
      image: boolean;
      trimBefore: number;
      box?: { x: number; y: number; w: number; h: number };
      mask?: 'none' | 'rounded' | 'circle';
      opacity?: number;
      blend?: 'normal' | 'screen' | 'multiply' | 'overlay' | 'lighten';
      backdrop?: 'blur';
      drift?: number;
      /** 疊層影片保留原音時的音量（dB）；undefined = 靜音 */
      gainDb?: number;
    }
  | {
      kind: 'text';
      id: string;
      start: number;
      end: number;
      text: string;
      template: 'hook' | 'title' | 'label' | 'subtitle' | 'headline';
      /** 自訂位置（中心點，畫面比例）；沒給用範本位置 */
      pos?: { x: number; y: number };
      /** 大小倍率 */
      scale?: number;
      /** 自動排版移開後的中心高度（沒有手動位置時才有） */
      y?: number;
      /** 花字樣式；沒有就用範本原本的樣子 */
      styleSpec?: TextStyleSpec;
      /** 框式版型：字被排到影片上時改用這個樣式（框外背景用的深色字壓在影片上會看不清楚） */
      videoSpec?: TextStyleSpec;
      /** 進出場、循環動畫；沒有就用範本預設 */
      anim?: AnimSpec;
      /** 自己匯入的字型：每一行量好的寬度（em） */
      wide?: number[];
      /** 字的特效（碎裂、燒掉…）；keep：碎屑不能蓋到的地方（畫面比例，第五個數字是 1 的是臉） */
      fx?: WordFxAct;
      keep?: number[][];
    }
  | {
      kind: 'lottie';
      id: string;
      start: number;
      end: number;
      /** Lottie 動畫資料（服務端讀檔放進來，算圖頁面不用跨來源抓檔） */
      animation: Record<string, unknown>;
      loop: boolean;
      box?: { x: number; y: number; w: number; h: number };
      opacity?: number;
    };

export type AudioLayer = {
  id: string;
  start: number;
  end: number;
  src: string;
  trimBefore: number;
  /** 素材本身長度（影格），循環播放時用 */
  length?: number;
  loop: boolean;
  gainDb: number;
  fadeIn: number;
  fadeOut: number;
  /** BGM：說話時自動壓低 */
  duck: boolean;
};

/** 文字範本：highlight 是【】包起來的關鍵字顏色 */
export type TextLook = {
  hook: { size: number; y: number; color: string; background: string; highlight: string };
  title: { size: number; y: number; color: string; highlight: string };
  label: { size: number; y: number; color: string; background: string; highlight: string };
  subtitle: { size: number; y: number; color: string; highlight: string };
  headline: { size: number; y: number; color: string; highlight: string };
};

export type ShortProps = {
  fps: number;
  width: number;
  height: number;
  durationInFrames: number;
  fit: 'fill' | 'fit';
  video: VideoSource;
  captions: CaptionTrack | null;
  look: CaptionLook;
  framing: FramingSpan[];
  punches: Punch[];
  pops: PopText[];
  effectLook: EffectLook;
  /** 開頭大字、字卡、爆字用的自己匯入的字型 */
  titleFonts?: OwnFonts;
  visuals: VisualLayer[];
  audio: AudioLayer[];
  /** 主軌原音音量（dB）；null = 靜音 */
  mainGainDb: number | null;
  /** 說話區間（時間軸影格），BGM 自動壓低用 */
  speech: [number, number][];
  /** BGM 在說話時壓低多少 dB、漸變幾格 */
  duck: { db: number; rampFrames: number };
  textLook: TextLook;
  /** 切點轉場（at = 切點影格，前後各 frames/2） */
  transitions: { at: number; type: 'flash' | 'zoom' | 'whip' | 'shake' | 'fade'; frames: number }[];
  /** 底片顆粒、暗角強度 0–1 */
  grain: number;
  vignette: number;
  /** 封面模式：只疊大標題（不放字幕、爆字、其他文字） */
  cover?: { title: string; subtitle?: string; spec?: TextStyleSpec; shade?: string } | null;
  /** 框式版型：畫面放在這個框裡（像素），框外是背景；沒有就是全螢幕 */
  frame?: FrameProps | null;
  /** 區域放大（螢幕錄影常用） */
  focus?: FocusSpan[];
  /** 示意動畫（手機 App 會畫；電腦版用 kit 算好的影片，這裡不畫） */
  stages?: { spans: StageView[]; look: StageLook };
  /** 閃白轉場、卡點閃白的顏色（品牌色）；沒有就是白色 */
  flashColor?: string;
  /** 角落 logo 浮水印（位置、寬度是畫面比例）；from：第幾格才出現（開頭大字先用最上面的位置），沒有就從頭到尾 */
  watermark?: { src: string; x: number; y: number; width: number; opacity: number; from?: number };
  /** 品牌結尾卡：接在內容後面（from 開始、frames 格），不蓋到內容 */
  outro?: {
    from: number;
    frames: number;
    title: string;
    subtitle?: string;
    background: string;
    color: string;
    accent: string;
    dot?: string;
    /** 結尾卡（kind 不是 logo）背景的大圓圈和圓點：OneClick 的圖形，別的品牌關掉（預設有） */
    shapes?: boolean;
    logo?: string;
    /** logo：OneClick 的 logo 動畫（要有 parts）；act：品牌片尾（要有 ending）；沒寫是舊的結尾卡 */
    kind?: 'logo' | 'card' | 'act';
    /** 品牌片尾：演法、logo、顏色、話（DESIGN.md 14.17） */
    ending?: EndingProps;
    /** 檢查用：只畫片尾的某一樣字 */
    probe?: EndingPart;
    /** logo 零件：座標是原始 logo 圖的像素（size） */
    parts?: { size: [number, number]; o: LogoPart; dot: { cx: number; cy: number; r: number }; letters: LogoPart[] };
    ink?: string;
    slogan?: string;
    cta?: { text: string; keyword?: string; sub?: string };
    follow?: string;
    /** 第二個 CTA：加 LINE 官方帳號 */
    line?: { label: string; id: string };
  };
  /** 卡點：背景音樂的拍點（時間軸影格，pos 0 是重拍；編輯台的標記、吸附用） */
  beats?: { frame: number; pos: number }[];
  /** 跟著拍子的特效（推近彈一下、閃白、震動） */
  beatHits?: { frame: number; kind: 'pulse' | 'flash' | 'shake'; amount: number }[];
  /** 只算聲音：不畫任何畫面，也不用等影片解碼（混音用，見 server/parts.ts） */
  soundOnly?: boolean;
  /** 編輯台用（合成不使用）：這個專案的安全區、版面問題 */
  safeZone?: SafeZone;
  layoutIssues?: LayoutIssue[];
};

/** 品牌片尾要畫的東西：固定的部分來自風格包，這一支的關鍵字、小字來自專案 */
export type EndingProps = {
  act: EndingAct | 'own';
  say?: string;
  ask?: EndingAsk;
  lead?: string;
  font: EndingFont;
  colors: EndingColors;
  /** 圖的網址：dark 放亮底、light 放深底 */
  logo?: { dark: string; light: string };
  person?: { src: string; box: [number, number, number, number]; cut: boolean };
  at: EndingTimes;
  /** 專案附的開源字型（有檔案才會有） */
  fonts?: FontSpec[];
  /** 專屬演法的程式（風格包的 ending.js） */
  code?: string;
};

export type FrameProps = { x: number; y: number; w: number; h: number; background: string; radius: number };

export const DEFAULT_LOOK: CaptionLook = {
  fontFamily: 'Studio Caption',
  fontWeight: 900,
  size: 76,
  color: '#FFFFFF',
  strokeColor: '#000000',
  strokeWidth: 10,
  highlightColor: '#FFD400',
  boxColor: 'rgba(0,0,0,0.62)',
  positionY: 0.66,
  safeLeft: 0.05,
  safeRight: 0.15,
};

export const DEFAULT_EFFECT_LOOK: EffectLook = {
  anchorY: 0.4,
  popSize: 150,
  popY: 0.36,
  popColor: '#FFD400',
  popStrokeColor: '#000000',
  popStrokeWidth: 16,
};

export const DEFAULT_TEXT_LOOK: TextLook = {
  hook: { size: 88, y: 0.2, color: '#111111', background: '#FFD400', highlight: '#D7261E' },
  title: { size: 80, y: 0.3, color: '#FFFFFF', highlight: '#FFD400' },
  label: { size: 46, y: 0.12, color: '#FFFFFF', background: 'rgba(0,0,0,0.6)', highlight: '#FFD400' },
  subtitle: { size: 50, y: 0.74, color: '#FFFFFF', highlight: '#FFD400' },
  headline: { size: 96, y: 0.15, color: '#FFFFFF', highlight: '#FFD400' },
};

export const DEFAULT_PROPS: ShortProps = {
  fps: 30,
  width: 1080,
  height: 1920,
  durationInFrames: 30,
  fit: 'fill',
  video: { kind: 'segments', segments: [] },
  captions: null,
  look: DEFAULT_LOOK,
  framing: [],
  punches: [],
  pops: [],
  effectLook: DEFAULT_EFFECT_LOOK,
  visuals: [],
  audio: [],
  mainGainDb: 0,
  speech: [],
  duck: { db: -14, rampFrames: 9 },
  textLook: DEFAULT_TEXT_LOOK,
  transitions: [],
  grain: 0,
  vignette: 0,
};

/** logo 零件：圖檔網址和它在原始 logo 圖裡的位置 */
export interface LogoPart {
  src: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
