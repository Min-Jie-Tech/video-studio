// 時間軸資料模型。時間一律用專案影格（整數）；逐字稿用素材的秒數。
import type { AnimIn, AnimSpec } from './anim.ts';
import type { CaptionAct, ToneId, WordFxAct } from './capfx.ts';
import type { FontPick } from './ownfont.ts';
import type { Platform } from './safezone.ts';
import type { Emphasis } from './textstyle.ts';

import type { StageArt, StageKind } from './stage.ts';

export type Author = 'you' | 'claude' | 'system';

export type MediaStatus = 'importing' | 'ready' | 'error';
export type TranscriptStatus = 'none' | 'running' | 'ready' | 'error';

/** 左右聲道差太多（channels.ts 判斷） */
export interface ChannelGap {
  louder: 'left' | 'right';
  /** 大聲的那一邊比另一邊大多少 dB */
  diffDb: number;
  /** 左右內容不同（真的立體聲、兩支麥克風分開收）：輸出時不處理 */
  stereo?: true;
}

export interface Media {
  id: string;
  /** 原始素材的絕對路徑（唯讀，不複製、不修改） */
  path: string;
  name: string;
  /** 以專案 fps 計算的長度 */
  durationFrames: number;
  srcFps: number;
  width: number;
  height: number;
  hasAudio: boolean;
  status: MediaStatus;
  transcript: TranscriptStatus;
  /** 主體追蹤（人臉／顯著區）資料 */
  tracked?: TranscriptStatus;
  /** 音訊整合響度（LUFS）：背景音樂依人聲大小自動調音量用 */
  lufs?: number;
  /** 左右聲道差 3 dB 以上才有，匯入時量；以前匯入的素材沒有，維持原樣 */
  channels?: ChannelGap;
  error?: string;
}

export interface Clip {
  id: string;
  media: string;
  /** 素材內的起點（含） */
  in: number;
  /** 素材內的終點（不含） */
  out: number;
  by: Author;
  locked?: boolean;
  /** 手動指定的畫面縮放（覆蓋跳剪自動推近）；分割時兩段都會帶著 */
  zoom?: number;
  /** 播放速度（0.25–4，預設 1）：時間軸長度 = 素材長度 ÷ 速度 */
  speed?: number;
  /** 這一段的音量（dB）：調過順序的接點兩邊差太多時，arrange 自動拉平 */
  gainDb?: number;
  /** 調順序時從前一段切下來的：排回去就接起來，不留下多的剪接點 */
  split?: true;
}

/** 素材比例和專案不同時：fill 裁切填滿（直式短影音預設）、fit 完整顯示並補黑邊 */
export type Fit = 'fill' | 'fit';

export interface Settings {
  padHeadMs: number;
  padTailMs: number;
  /** 最後一個字講完後保留多久（字幕和最後一個字的動畫才不會被切掉） */
  endHoldMs?: number;
  maxGapMs: number;
  cutFadeMs: number;
  fit: Fit;
  /** 橫式素材轉直式：center 置中裁切（預設）、track 跟著人臉／主體 */
  reframe?: 'center' | 'track';
  /** 字幕壓到人臉時自動換高度（預設開啟） */
  avoidFaces?: boolean;
  /** 左右聲道不平均的素材，輸出時主軌把大聲的那一邊放到左右兩邊（預設開啟） */
  balanceVoice?: boolean;
  /** 營利頻道：輸出成品前檢查素材授權（不可商用或未記錄就擋下） */
  commercial?: boolean;
  /** 框式版型：畫面放在一個框裡（上標題、下字幕）；沒有就是全螢幕（依 fit 裁切或補黑邊） */
  layout?: FrameLayout;
  /** 要發的平台（決定安全區）；沒有就用 style.yaml 的 shorts.platform */
  platform?: Platform;
  /** 品牌標記：角落 logo 浮水印、片尾的品牌結尾卡（樣子在 style.yaml 的 brand_kit） */
  brand?: { watermark?: boolean; outro?: boolean; cta?: BrandCta };
}

/** 結尾 CTA（每支片可以換）：keyword 填進 style.yaml 的 cta.text（例如「留言「{keyword}」」）；text、sub 可以整句換掉 */
export interface BrandCta {
  keyword?: string;
  text?: string;
  sub?: string;
}

/** 框式版型（台灣口播、Podcast 常見：上方標題、中間畫面、下方字幕） */
export interface FrameLayout {
  /** 框裡畫面的比例（從素材中間裁）：source＝素材原本的比例 */
  aspect: 'source' | '16:9' | '4:3' | '1:1' | '4:5';
  /** 框的寬度（佔畫面寬度，0.6–1） */
  width: number;
  /** 框中心的高度（畫面比例） */
  y: number;
  /** 背景：blur（畫面模糊放大）、black、white、brand（style.yaml 的 brand_kit.frame_background），或色碼 #RRGGBB */
  background: string;
  /** 圓角（像素，以 1080 寬計） */
  radius?: number;
}

/** word_pop：逐字彈出；karaoke：整行顯示、正在講的字放大變色；static：整行靜態 */
/** word_pop 逐字彈跳｜karaoke 卡拉 OK｜static 靜態｜bold 大字幕（整句一次出現、字大、可加底框）｜smart 隨內容變化（capfx.ts） */
export type CaptionStyle = 'word_pop' | 'karaoke' | 'static' | 'bold' | 'smart';

/** 對某個字的字幕修改（以字 ID 記錄，重新剪輯也不會消失） */
export interface CaptionWordEdit {
  text?: string;
  highlight?: boolean;
  hidden?: boolean;
  /** before：在這個字前面強制換頁；join：不要自動在這裡換頁 */
  break?: 'before' | 'join';
  /** 隨內容變化：這個詞怎麼演（同一個演法的連續字算一個詞）；calm＝這一頁就是平講，不要自動加 */
  act?: CaptionAct;
  /** 演法從這個字開始（同一種演法的兩個詞相鄰時才分得開） */
  head?: boolean;
  /** 演法是誰指定的：使用者指定的，Claude 重新安排時不會動 */
  actBy?: Author;
  /** 條列徽章收到角落之後的標題 */
  title?: string;
  /** 這一頁的高度（畫面比例），避開畫面裡的標籤、手上的東西 */
  y?: number;
}

export interface CaptionSettings {
  enabled: boolean;
  style: CaptionStyle;
  edits: Record<string, CaptionWordEdit>;
  /** 字幕大小倍率（1＝style.yaml 的字級） */
  scale?: number;
  /** 加半透明底框（背景很花、字看不清楚時） */
  box?: boolean;
  /** 花字樣式 ID（style.yaml 的 text_styles 或內建）；沒有就用 style.yaml 的字幕樣式 */
  textStyle?: string;
  /** 強調字怎麼強調：color 變色、marker 螢光筆底、underline 底線、pop 放大彈出、stroke 描邊變色 */
  emphasis?: Emphasis;
  /** 每頁的進場動畫（static、bold、karaoke 用；word_pop 本身就逐字彈出） */
  anim?: AnimIn;
  /** 自己匯入的字型：每個用途用哪一款（字型 ID；builtin＝用內建的）；沒寫就用風格包的 */
  fonts?: FontPick;
  /** 隨內容變化：產業調性；沒有就用風格包的，風格包也沒有就從內容猜 */
  tone?: ToneId;
  /** Claude 已經整支看過並指定演法：沒指定的頁就是平講，不用規則補 */
  directed?: boolean;
  /** 照意思斷句、太短的頁合併（2026-12 之後的新專案）；舊專案沒有這個欄位，斷頁維持原樣 */
  phrasing?: boolean;
}

/** 爆字：講到這幾個字時，畫面中央彈出大字，可同時推近鏡頭。以字 ID 錨定。 */
export interface PopEffect {
  id: string;
  from: string;
  to: string;
  /** 沒給就用這幾個字的字幕文字 */
  text?: string;
  /** 同時推近鏡頭 */
  zoom: boolean;
  /** 花字樣式 ID；沒有就用 style.yaml 的爆字樣式 */
  style?: string;
  /** 字的特效（碎裂、燒掉…） */
  fx?: WordFxAct;
  /** 整個往前（負）或往後移幾格（對齊拍點用） */
  shift?: number;
}

/** 調色（只套在主軌）：LUT 加上亮度、對比、飽和度 */
export interface Grade {
  /** 素材庫的 LUT，例如 lib:lut/warm.cube */
  lut?: string;
  /** LUT 強度 0–1，預設 1 */
  lutMix?: number;
  /** -0.3–0.3，預設 0 */
  brightness?: number;
  /** 0.5–1.5，預設 1 */
  contrast?: number;
  /** 0–2，預設 1 */
  saturation?: number;
}

export type TransitionType = 'flash' | 'zoom' | 'whip' | 'shake' | 'fade';

/** 切點轉場：掛在「切點後面那個片段」上，片段被刪掉就跟著消失 */
export interface Transition {
  clip: string;
  type: TransitionType;
  /** 轉場總長（影格），切點前後各一半 */
  frames: number;
}

export interface EffectSettings {
  /** 跳剪交替推近 */
  jumpZoom: boolean;
  pops: PopEffect[];
  transitions?: Transition[];
  /** 底片顆粒 0–1 */
  grain?: number;
  /** 暗角 0–1 */
  vignette?: number;
  /** 區域放大（螢幕錄影常用） */
  focus?: FocusZoom[];
  /** 示意動畫：講到具體的東西時，換成插圖演給觀眾看（src/model/stage.ts） */
  stages?: StageScene[];
  /** 卡點：跟著背景音樂的拍子推近、閃白、震動 */
  beats?: BeatEffect[];
}

/** 卡點特效：在背景音樂的拍點上做效果。from／to 是字 ID 範圍（沒有就是整支片） */
export interface BeatEffect {
  id: string;
  kind: 'pulse' | 'flash' | 'shake';
  /** 1 每拍、2 每兩拍、4 每小節（重拍） */
  every: 1 | 2 | 4;
  from?: string;
  to?: string;
  /** 強度：推近比例（0.06＝6%）、閃白透明度、震動倍率 */
  amount?: number;
}

/** 一段示意動畫：from–to 是蓋住哪幾個字，items 是講到哪個字時出現什麼 */
export interface StageScene {
  id: string;
  from: string;
  to: string;
  kind: StageKind;
  items: { word: string; art?: StageArt; text?: string; place?: string; ok?: boolean }[];
  /** 漲跌：往下掉 */
  down?: boolean;
}

/** 區域放大：講到這幾個字時，畫面平滑推近到某個區域，講完拉回。以字 ID 錨定，剪輯後跟著走。 */
export interface FocusZoom {
  id: string;
  from: string;
  to: string;
  /** 放大區域的中心（畫面比例；框式版型時是框裡畫面的比例） */
  x: number;
  y: number;
  /** 放大倍率（1.2–4） */
  zoom: number;
  /** 推近、拉回各花多久（毫秒，預設 400） */
  easeMs?: number;
  /** 慢慢推近：整段一直往 x、y 靠近（最重要的那一句用），不是推過去停住；x、y 是臉，推的時候臉留在原地 */
  push?: true;
}

// ── 多軌道（M2.5）：其他軌道的項目都掛在內容上，主軌怎麼剪都會跟著走 ──

export type TrackKind = 'video' | 'text' | 'audio';
export type TrackRole = 'broll' | 'sticker' | 'title' | 'caption' | 'voice' | 'sfx' | 'bgm';
/** hook 開頭字卡｜title 標題｜label 小標籤｜subtitle 第二字幕｜headline 常駐標題（大字兩行、【】關鍵字變色，整支都在） */
export type TextTemplate = 'hook' | 'title' | 'label' | 'subtitle' | 'headline';

export type Anchor =
  /** 某個字開始的地方 + 偏移影格 */
  | { type: 'word'; word: string; offset?: number }
  /** 某個主軌片段開始的地方 + 偏移影格 */
  | { type: 'clip'; clip: string; offset?: number }
  /** 整支片的開頭或結尾 + 偏移影格（結尾通常用負數） */
  | { type: 'start' | 'end'; offset?: number }
  /** 絕對時間（少用：主軌剪輯後可能錯位） */
  | { type: 'time'; frame: number };

/** 位置與大小（畫面比例，0–1） */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface TrackItem {
  id: string;
  start: Anchor;
  /** 結束：另一個錨點，或固定長度（影格）；都沒有就用素材本身長度 */
  end?: Anchor;
  duration?: number;
  /** 錨定的字被剪掉時：drop 消失、snap 貼到下一個保留的字 */
  onCut?: 'drop' | 'snap';
  by: Author;
  locked?: boolean;
  /** 素材：m2（專案素材）或 lib:sfx/whoosh.wav（素材庫） */
  src?: string;
  /** 素材本身的長度（影格），新增時記錄 */
  srcFrames?: number;
  /** 從素材第幾格開始 */
  trimBefore?: number;
  text?: string;
  template?: TextTemplate;
  /** 文字項目的位置：中心點（畫面比例 0–1）；沒給就用範本的位置 */
  pos?: { x: number; y: number };
  /** 文字大小倍率（1＝範本大小） */
  scale?: number;
  /** 花字樣式 ID（內建或 style.yaml 的 text_styles）；沒有就用範本的樣子 */
  style?: string;
  /** 文字動畫：進場、出場、停留時的循環動作；沒有就用範本預設 */
  anim?: AnimSpec;
  /** 字的特效（碎裂、燒掉…）：開頭大字、字卡 */
  fx?: WordFxAct;
  box?: Box;
  mask?: 'none' | 'rounded' | 'circle';
  opacity?: number;
  /** 疊層混合模式：光斑這類黑底素材用 screen */
  blend?: 'normal' | 'screen' | 'multiply' | 'overlay' | 'lighten';
  /** 比例和框不同時完整顯示，後面墊自己的模糊放大（橫的照片放進直式） */
  backdrop?: 'blur';
  /** 照片慢慢放大多少（0.06 = 6%）：不動的照片看起來像當機 */
  drift?: number;
  gainDb?: number;
  fadeInMs?: number;
  fadeOutMs?: number;
  loop?: boolean;
}

export interface Track {
  id: string;
  kind: TrackKind;
  name: string;
  role?: TrackRole;
  hidden?: boolean;
  muted?: boolean;
  solo?: boolean;
  locked?: boolean;
  gainDb?: number;
  items: TrackItem[];
}

/** 主軌原音（虛擬軌 A1）的設定 */
export interface MainAudio {
  gainDb: number;
  muted: boolean;
}

export interface Project {
  id: string;
  name: string;
  version: number;
  createdAt: string;
  updatedAt: string;
  fps: number;
  width: number;
  height: number;
  media: Record<string, Media>;
  tracks: {
    /** 主軌：磁性時間軸，片段頭尾相接 */
    V1: Clip[];
  };
  settings: Settings;
  /** M1 建立的專案沒有這個欄位，用 captionSettings() 讀取預設值 */
  captions?: CaptionSettings;
  /** M2 前建立的專案沒有這個欄位，用 effectSettings() 讀取預設值 */
  effects?: EffectSettings;
  /** M2.5 前建立的專案沒有這兩個欄位 */
  layers?: Track[];
  mainAudio?: MainAudio;
  grade?: Grade;
  /** 封面：掛在哪個畫面、標題（【】包起來的字用強調色） */
  cover?: { at: Anchor; title: string; subtitle?: string };
  counters: { clip: number; media: number; word: number; sentence: number; effect?: number; item?: number };
}

export interface Word {
  id: string;
  text: string;
  /** 素材內的秒數 */
  start: number;
  end: number;
  p?: number;
  /** 可能是贅字，而且邊界量過（media_ai.edges）：head 在一句話的開頭、mid 在句子中間；rough 是量不出乾淨的邊界，剪了會聽到殘音 */
  filler?: 'head' | 'mid' | 'rough';
}

export interface Sentence {
  id: string;
  /** 這句包含的字，在 Transcript.words 裡的索引範圍 [from, to) */
  from: number;
  to: number;
}

export interface Transcript {
  media: string;
  model: string;
  language: string;
  words: Word[];
  sentences: Sentence[];
}

/** 片段在時間軸上的位置 */
export interface PlacedClip extends Clip {
  index: number;
  start: number;
  end: number;
}

/** 影格範圍 [start, end) */
export type Range = readonly [number, number];
