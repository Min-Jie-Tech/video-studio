// 字幕「隨內容變化」（style: smart）：內容決定一個詞怎麼演（演法），產業調性決定用什麼質感演（畫圖在 remotion/capfx/engine.ts）。
// 這裡決定每一頁：哪個詞是重點、怎麼演、排成幾行。順序：使用者改過的 → Claude 指定的 → 規則備援 → 平講。純函式。
import { awkwardAfter, breakableAfter, type CaptionPage, type CaptionWord, splitPhrase, textWidth } from './captions.ts';

export interface ActInfo {
  name: string;
  /** 什麼時候用（給 Claude 和編輯台看） */
  hint: string;
  /** 字級（平講＝1） */
  size: number;
  /** 0 平講、1 重點、2 大效果（整支片要省著用） */
  weight: 0 | 1 | 2;
  /** 自己一行 */
  own?: boolean;
  /** 搭配的音效：素材庫用途、音量（dB）；at end＝講完那一刻、turn＝特效開始變的那一刻 */
  sfx?: { role: string; gainDb: number; at?: 'end' | 'turn' }[];
  /** 字的特效（碎裂、燒掉…，remotion/capfx/wordfx.ts）：gone 講完才開始、最後字會不見；stay 先看清楚再變、變完停住；now 一出現就演。takes 演完要幾秒，core 換頁前至少要演幾秒 */
  fx?: { ends: 'gone' | 'stay' | 'now'; takes: number; core: number };
}

export const ACTS = {
  calm: { name: '平講', hint: '大部分句子：安靜出現', size: 1, weight: 0 },
  mark: { name: '重點詞', hint: '一頁最多一個，鋪品牌色底', size: 1.38, weight: 1, sfx: [{ role: 'tap', gainDb: -7 }] },
  big: { name: '放大', hint: '只放大、不鋪底，比重點詞低調', size: 1.45, weight: 1 },
  term: { name: '名詞', hint: '第一次出現的專有名詞，四角框起來', size: 1.45, weight: 1, own: true, sfx: [{ role: 'tap', gainDb: -8 }] },
  alert: { name: '警示詞', hint: '危險的東西本身，例如「強酸通管劑」', size: 1.6, weight: 1, own: true, sfx: [{ role: 'tap', gainDb: -6 }] },
  ask: { name: '提問', hint: '問句的最後一段，問號自己晃', size: 1.3, weight: 1, own: true },
  strike: { name: '劃掉', hint: '被否定的說法、迷思，講完才劃掉', size: 1.7, weight: 1, own: true, sfx: [{ role: 'swipe', gainDb: -8, at: 'end' }] },
  stamp: { name: '警告', hint: '千萬別做的事，重重蓋下去', size: 1.8, weight: 2, own: true, sfx: [{ role: 'impact', gainDb: -7 }] },
  count: { name: '數字', hint: '金額、數量、百分比，滾上來再框住', size: 1.95, weight: 1, own: true, sfx: [{ role: 'pop', gainDb: -8 }] },
  step: { name: '條列', hint: '「第一點」：大徽章，縮到左上角留著（title 是角落的標題）', size: 1, weight: 1, own: true, sfx: [{ role: 'tap', gainDb: -5 }] },
  versus: { name: '對比', hint: '標在前面那個（甲），下一頁講乙時甲縮小變淡讓開', size: 1.55, weight: 1, own: true },
  bubble: { name: '冒泡', hint: '冒泡、沸騰、發酵：泡泡從字裡冒出來', size: 2.3, weight: 2, own: true, sfx: [{ role: 'pop', gainDb: -8 }] },
  flood: { name: '淹水', hint: '倒灌、漏水、積水、裝滿：水從字底淹上來', size: 2.3, weight: 2, own: true, sfx: [{ role: 'whoosh', gainDb: -8 }] },
  crack: { name: '破壞', hint: '咬壞、破裂、掉漆：字一口一口缺角', size: 2.5, weight: 2, own: true, sfx: [{ role: 'glitch', gainDb: -10 }] },
  grow: { name: '越來越', hint: '越來越嚴重、越來越貴：一個字比一個字大', size: 1.95, weight: 2, own: true, sfx: [{ role: 'riser', gainDb: -14 }] },
  list: { name: '累加', hint: '連續列舉的每一項，講一個出一個、打勾', size: 1.2, weight: 1, own: true, sfx: [{ role: 'tap', gainDb: -7 }] },
  quote: { name: '引述', hint: '別人講的話：對話框＋手寫字', size: 1.05, weight: 1, own: true, sfx: [{ role: 'pop', gainDb: -9 }] },
  mood: { name: '語氣', hint: '唉、哇、天啊：小小的手寫字', size: 1.15, weight: 0 },
  relief: { name: '安心', hint: '解法、好結果：光慢慢亮、打勾', size: 2, weight: 1, own: true, sfx: [{ role: 'ding', gainDb: -9 }] },
  cta: { name: '留言', hint: '要觀眾留言的關鍵字：示範打字送出', size: 1.05, weight: 1, own: true, sfx: [{ role: 'type', gainDb: -8 }, { role: 'notify', gainDb: -9, at: 'end' }] },
  name: { name: '人名', hint: '自我介紹、頻道名稱，從旁邊滑進來', size: 1.9, weight: 1, sfx: [{ role: 'whoosh', gainDb: -9 }] },
  behind: { name: '人後大字', hint: '四個字以內的關鍵數字、金句，放在人後面（一支片最多兩次；畫面要有人）', size: 2.2, weight: 2, own: true, sfx: [{ role: 'impact', gainDb: -7 }] },
  shatter: { name: '碎裂', hint: '崩盤、破局、爆掉：敲兩下裂開，講完炸成碎片，字會不見', size: 2.2, weight: 2, own: true, fx: { ends: 'gone', takes: 1.15, core: 0.42 }, sfx: [{ role: 'impact', gainDb: -6, at: 'turn' }] },
  fracture: { name: '裂痕', hint: '破口、風險、信任有裂痕：敲一下裂開，字留著', size: 2.1, weight: 2, own: true, fx: { ends: 'stay', takes: 0.5, core: 0.3 }, sfx: [{ role: 'impact', gainDb: -9, at: 'turn' }] },
  impact: { name: '砸裂', hint: '最重的一句結論：字砸下來，後面的畫面裂開', size: 2.2, weight: 2, own: true, fx: { ends: 'now', takes: 0.8, core: 0.4 }, sfx: [{ role: 'impact', gainDb: -5 }] },
  slice: { name: '切開', hint: '砍半、對折、斷掉、分開：斜斜一刀錯開，字留著', size: 2.1, weight: 2, own: true, fx: { ends: 'stay', takes: 0.4, core: 0.25 }, sfx: [{ role: 'swipe', gainDb: -5, at: 'turn' }] },
  burn: { name: '燒掉', hint: '燒錢、過勞、火燒屁股：講完從下面燒上來，字會不見', size: 2.1, weight: 2, own: true, fx: { ends: 'gone', takes: 1.35, core: 0.6 }, sfx: [{ role: 'whoosh', gainDb: -9, at: 'turn' }] },
  dust: { name: '化成沙', hint: '消失、沒了、白費：講完被風吹散，字會不見', size: 2.1, weight: 2, own: true, fx: { ends: 'gone', takes: 1.4, core: 0.55 }, sfx: [{ role: 'whoosh', gainDb: -11, at: 'turn' }] },
  freeze: { name: '結冰', hint: '凍漲、卡住、冷場、冷到不行：從下面凍上來，字留著', size: 2.1, weight: 2, own: true, fx: { ends: 'stay', takes: 0.7, core: 0.45 }, sfx: [{ role: 'whoosh', gainDb: -12, at: 'turn' }] },
  glitch: { name: '故障', hint: '當機、出錯、系統掛了：畫面撕裂、紅藍錯位', size: 2, weight: 2, own: true, fx: { ends: 'now', takes: 0.5, core: 0.4 }, sfx: [{ role: 'glitch', gainDb: -8 }] },
  metal: { name: '液態金屬', hint: '頂級、高規格、最強：水銀流過來變成字，表面一直在流', size: 2.2, weight: 2, own: true, fx: { ends: 'now', takes: 0.75, core: 0.8 }, sfx: [{ role: 'whoosh', gainDb: -10 }] },
} as const satisfies Record<string, ActInfo>;

export type CaptionAct = keyof typeof ACTS;
export const ACT_IDS = Object.keys(ACTS) as [CaptionAct, ...CaptionAct[]];
const info = (a: CaptionAct): ActInfo => ACTS[a];
/** 字的特效：演法的一種，畫法在 remotion/capfx/wordfx.ts */
export type WordFxAct = { [K in CaptionAct]: (typeof ACTS)[K] extends { fx: object } ? K : never }[CaptionAct];
export const isWordFx = (a: CaptionAct): a is WordFxAct => info(a).fx !== undefined;
/** 最多演多快 */
const MAX_RUSH = 1.9;
/** 字還沒變之前至少看多久（秒） */
const READ = { least: 0.4, good: 0.6 };
/**
 * 特效什麼時候開始變（這個詞開始講之後幾秒）、要加快幾倍；dur 講這個詞花幾秒、left 離這一頁結束還有幾秒。
 * 會不見的：講完再留一下才開始；時間不夠就演快一點，再不夠才提早開始。
 */
export function turnAt(act: WordFxAct, dur: number, left: number): { at: number; rush: number } {
  const { ends, takes, core } = info(act).fx!;
  if (ends === 'now') return { at: 0, rush: 1 };
  if (ends === 'stay') return { at: Math.max(0.3, Math.min(dur, left - takes - 0.3)), rush: 1 };
  const at = Math.max(READ.least, Math.min(dur + 0.2, Math.max(READ.good, left - takes), left - core));
  return { at, rush: Math.min(MAX_RUSH, Math.max(1, takes / Math.max(0.1, left - at))) };
}
/** 字卡、爆字：一出現就全部看得到，先留時間讀（一個字 0.1 秒），再開始變；會不見的在收掉的時候演完，字多停得短就演快一點 */
export function cardTurn(act: WordFxAct, text: string, left: number): { at: number; rush: number } {
  const { ends, takes, core } = info(act).fx!;
  const read = Math.min(1.2, Math.max(READ.good, [...text.replace(/[【】\s]/g, '')].length * 0.1));
  if (ends !== 'gone') return turnAt(act, read, left);
  const at = Math.max(READ.least, Math.min(left - core, Math.max(read, left - takes)));
  return { at, rush: Math.min(MAX_RUSH, Math.max(1, takes / Math.max(0.1, left - at))) };
}
/** 字卡、爆字放特效時，至少要停多久才看得到（秒） */
export const cardNeeds = (act: WordFxAct) => Math.round((info(act).fx!.core + READ.good) * 10) / 10;
/** 這個詞停在畫面上的時間，夠不夠把特效演完 */
export const fitsFx = (act: CaptionAct, left: number) => !isWordFx(act) || left >= info(act).fx!.core + (info(act).fx!.ends === 'now' ? 0 : READ.least);
/** 換頁之後，碎片、火星、沙子在下一頁字幕後面再飛幾格；要比 picture-keys.ts 的 MARGIN 少，不然只重算有變的片段時會漏畫 */
export const TRAIL = 14;

export const TONES = {
  craft: { name: '工程・職人', hint: '膠帶、噴漆、警示斜紋、螺帽', words: /水電|管線|裝潢|施工|工程|師傅|修繕|防水|漏水|馬桶|排水|油漆|木作|鐵工|冷氣|配電/g },
  tech: { name: '系統・科技', hint: '游標框選、滑出、01', words: /系統|軟體|App|app|AI|自動|雲端|後台|資料庫|手機版|流程|數位|報表|上傳/g },
  food: { name: '餐飲・美食', hint: '圓體＋手寫、筆刷、瓶蓋', words: /好吃|餐廳|湯|料理|食材|咖啡|甜點|菜單|外送|便當|早餐|口感|醬|烤|炒/g },
  beauty: { name: '美業・保養', hint: '宋體、細線、柔焦', words: /保養|肌膚|皮膚|美甲|美睫|髮|妝|精華|毛孔|保濕|美容|香氛/g },
  medical: { name: '醫療・健康', hint: '圓潤膠囊、柔和', words: /醫師|醫生|症狀|過敏|感冒|治療|藥|診所|血壓|血糖|牙齒|健康|復健|睡眠/g },
  realty: { name: '房產・金融', hint: '宋體金線、印章', words: /房價|買房|地段|總價|建案|貸款|利率|投資|保險|稅|謄本|實價|頭期款/g },
  edu: { name: '教育・科普', hint: '手寫、螢光筆、紅筆', words: /原理|為什麼|其實|分子|科學|研究|實驗|公式|考試|老師|學生|知識|發現/g },
  promo: { name: '零售・促銷', hint: '雙描邊、爆炸框', words: /特價|優惠|折扣|限時|買一送一|出清|週年慶|免運|檔期|現省|下殺/g },
} as const;
export type ToneId = keyof typeof TONES;
export const TONE_IDS = Object.keys(TONES) as [ToneId, ...ToneId[]];

/** 風格包沒寫調性時，從整支片講的內容猜（哪一類的詞最多）；看不出來就用 tech（最中性） */
export function guessTone(text: string): ToneId {
  let best: ToneId = 'tech';
  let top = 1;
  for (const id of TONE_IDS) {
    const n = text.match(TONES[id].words)?.length ?? 0;
    if (n > top) [best, top] = [id, n];
  }
  return best;
}

/** ink 品牌深色、paper 淺色、accent 重點、alert 警示；onLight：字幕放在淺色背景上（框式版型的框外，或畫面本身就很亮），字改用深色 */
export type FxColors = { ink: string; paper: string; accent: string; alert: string; onLight?: boolean };

/** 每種質感的警示色（品牌沒有指定時用） */
export const TONE_ALERT: Record<ToneId, string> = { craft: '#FF7A59', tech: '#FF4D5E', food: '#E8483A', beauty: '#D9718A', medical: '#E5484D', realty: '#C9302C', edu: '#E8413A', promo: '#E8252B' };

/**
 * 質感用的字型：前面是專案附的開源字型（remotion-public/fonts/ 有檔案才載入），沒有就用這台電腦內建的（發布前要換掉，品檢會提醒）。
 * 黑體用字幕字型，不在這裡。
 */
export const TONE_FONTS: Partial<Record<ToneId, { family: string; file: string; weight: string; name: string }[]>> = (() => {
  const round = { family: 'Studio Round', file: 'StudioRound.ttf', weight: '700', name: '圓體' };
  const serif = { family: 'Studio Serif', file: 'StudioSerif.ttf', weight: '200 900', name: '宋體' };
  const hand = { family: 'Studio Hand', file: 'StudioHand.ttf', weight: '700', name: '手寫' };
  return { food: [round, hand], beauty: [serif], medical: [round], realty: [serif], edu: [round, hand] };
})();
/** 不管哪個調性，引述、語氣都用手寫字 */
export const HAND_FONT = { family: 'Studio Hand', file: 'StudioHand.ttf', weight: '700', name: '手寫' };

/** 有外加裝飾的詞要多留上下空間（字級的幾倍） */
const ROOM: Partial<Record<CaptionAct, number>> = { stamp: 1.95, mark: 1.5, alert: 1.65, crack: 1.35, grow: 1.7, term: 1.75, count: 1.62, quote: 2.85, cta: 2, list: 1.3, bubble: 1.5, relief: 1.4, ask: 1.35, versus: 1.3, shatter: 1.42, fracture: 1.42, impact: 1.4, slice: 1.42, burn: 1.35, dust: 1.35, freeze: 1.62, glitch: 1.35, metal: 1.4 };
/** 有底框的演法：左右要留間距；促銷的爆炸框要更多上下空間 */
export const PLATED: ReadonlySet<CaptionAct> = new Set(['mark', 'alert', 'count', 'stamp']);
/** 左右多出來的寬度（字級的幾倍） */
export const SIDE: Partial<Record<CaptionAct, readonly [number, number]>> = { quote: [0.55, 0.55], cta: [1.75, 2.15], list: [1.1, 0], ask: [0, 0.35], relief: [0, 0.3], mark: [0.34, 0.34], mood: [0.7, 0], alert: [0.46, 0.28], count: [0.24, 0.24], stamp: [0.35, 0.35], term: [0.3, 0.3], fracture: [0.12, 0.12], slice: [0.16, 0.16], glitch: [0.2, 0.2], metal: [0.06, 0.06] };
/** 重點詞的字比較大、描邊比較厚的調性，一行要更高 */
const TALL: Partial<Record<ToneId, number>> = { food: 1.24, promo: 1.2, edu: 1.08 };
/** 字本身照樣擺著的演法：還沒唸到時可以先用平常的樣子站著，唸到才鋪底、放大 */
const STANDS: ReadonlySet<CaptionAct> = new Set(['mark', 'big', 'alert', 'versus', 'strike']);
/**
 * 同一行每個詞第幾格出現。平講的字一行一起出現，重點詞唸到才演；重點詞後面還有字時，中間不能空一塊，不然像掉字：
 * 能先站著的（重點詞、放大…）跟著整行一起出現（stands）；要唸到才能出現的（數字、人名…），它後面的字等它一起出來。
 */
export function rowTimes(r: readonly Pick<FxToken, 'act' | 'start'>[]): { at: number; stands: boolean }[] {
  let from = Math.min(...r.map((k) => k.start));
  return r.map((k, i) => {
    if (k.act === 'calm') return { at: from, stands: false };
    if (k.start > from && STANDS.has(k.act) && r.slice(i + 1).some((x) => x.act === 'calm')) return { at: from, stands: true };
    from = Math.max(from, k.start);
    return { at: k.start, stands: false };
  });
}
/** 一行多高（px）；base 是平講的字級 */
export const rowHeight = (r: readonly FxToken[], base: number, tone: ToneId) =>
  Math.max(...r.map((k) => k.size * base * (k.act === 'calm' ? 1 : (TALL[tone] ?? 1)) * (tone === 'promo' && PLATED.has(k.act) ? 2.1 : (ROOM[k.act] ?? 1.24))));
/** 對比：上一頁留在上面時縮成幾倍 */
export const CARRY = 0.6;
/** 一整塊字幕的中心：放在想要的高度，超出安全區就往裡收 */
export const fitY = (want: number, h: number, top: number, bottom: number) => (h >= bottom - top ? (top + bottom) / 2 : Math.min(bottom - h / 2, Math.max(top + h / 2, want)));

export type FxToken = {
  id: string;
  text: string;
  act: CaptionAct;
  /** 時間軸影格：這個詞開始講、講完 */
  start: number;
  end: number;
  /** 每個字元開始講的時間（和 start 差幾格） */
  beats: number[];
  size: number;
  /** 自己匯入的字型：這個詞多寬（em）；沒有就用估的 */
  w?: number;
};
export type FxPage = {
  id: string;
  start: number;
  end: number;
  rows: FxToken[][];
  /** 指定高度（畫面比例），沒有就用預設 */
  y?: number;
  /** 這一頁最高多少 px：臉下面的空間不夠時整頁縮小，不要蓋到臉 */
  maxHeight?: number;
  /** 對比：上一頁的甲，縮小變淡留在上面 */
  carry?: FxToken[][];
  /** 這一頁有打光、有飛出去的碎屑時，臉在哪裡（畫面比例 [左, 上, 寬, 高]）：光不照到臉，碎屑不蓋到臉 */
  faces?: number[][];
};
/** 條列徽章：start 出現、land 縮到左上角、end 消失 */
export type FxChip = { id: string; n: string; title?: string; start: number; land: number; end: number };
/** 放在人後面的大字；mask 是去背遮罩（一格一張 PNG），還沒做好就當一般大字演 */
/** em：自己匯入的字型，每一塊多寬 */
export type FxBehind = { token: FxToken; end: number; y: number; em?: number[]; mask?: { base: string; first: number; count: number } };

/**
 * 審片檢查用：只畫這一頁的其中一行（carry＝對比時留下來的上一頁），或只看字本身：
 * 0／1＝單數／雙數的字（看相鄰的字有沒有黏在一起）；seen＝字是白的、描邊是黑的（看筆畫有沒有被旁邊的描邊蓋掉）
 */
export type InkProbe = 0 | 1 | 'seen';
export type CaptionProbe = { row?: number | 'carry' | undefined; ink?: InkProbe | undefined };

export type FxLimits = {
  /** 兩個重點至少隔幾秒、兩個大效果至少隔幾秒 */
  minGap: number;
  bigGap: number;
  /** 規則自動加的重點最多佔幾成的頁 */
  autoShare: number;
  /** 最多幾行（字幕位置很窄的版型用 1） */
  rows: 1 | 2;
  /** 一行最多幾個平講字寬 */
  capacity: number;
  /** 自己匯入的字型：一段字多寬（em，中文＝1 是思源黑體） */
  wide?: (text: string, role: 'main' | 'key' | 'hand') => number;
};
/** 這個演法用哪一款字：引述、語氣用手寫，平講用主字幕，其他是重點字 */
export const fontRole = (act: CaptionAct): 'main' | 'key' | 'hand' => (act === 'mood' || act === 'quote' ? 'hand' : act === 'calm' ? 'main' : 'key');
export const DEFAULT_LIMITS: FxLimits = { minGap: 2.5, bigGap: 8, autoShare: 0.35, rows: 2, capacity: 9.4 };

// ── 規則備援：從字面判斷。寧可漏掉也不要判斷錯，沒把握的都當平講 ──

type Rule = { act: CaptionAct; re: RegExp; rank: number; /** 要標的那一段（擷取群組），0＝整段 */ group: number; skip?: RegExp };
const RULES: readonly Rule[] = [
  { act: 'step', re: /^(第[一二三四五六七八九十\d]+[點步招個件])/, group: 1, rank: 9 },
  { act: 'cta', re: /(?:留言|輸入|打上?|回覆)\s*[「『"]([^「」『』"]{1,6})[」』"]/, group: 1, rank: 9 },
  { act: 'count', re: /(?<![\d第])(\d[\d,.]*\s*(?:萬|億|千|百|元|塊錢?|%|％|成|倍|折|天|分鐘|秒|小時|個月|坪|度|張|顆|人|家|件|次)[元塊]?)/, group: 1, rank: 8, skip: /^1\s*[張顆人家件次]/ },
  { act: 'stamp', re: /(?:千萬不要|千萬別|絕對不要|絕對不能|先別再?|先不要|別再|(?<!要)不要再|小心|禁止)(.{2,6})$/, group: 1, rank: 8 },
  { act: 'alert', re: /(?<![要能會])(?:不可以|不能)(.{2,5})$/, group: 1, rank: 4 },
  { act: 'grow', re: /越.{1,5}(越.{1,4})$/, group: 1, rank: 7 },
  { act: 'grow', re: /(越來越.{1,3})$/, group: 1, rank: 7 },
  { act: 'strike', re: /(?<!是)(?:才不是|並不是|不是|不用再|不需要再)(.{2,6})$/, group: 1, rank: 7, skip: /^(說|很|因為|為了|只有?)/ },
  { act: 'flood', re: /(倒灌|淹水|積水)/, group: 1, rank: 6 },
  { act: 'bubble', re: /(冒泡|起泡)/, group: 1, rank: 6 },
  { act: 'crack', re: /(咬壞|裂開|破裂|爆管|破洞|碎掉|斷掉|壞光)/, group: 1, rank: 6 },
  // 字的特效：只認很明確的說法；「不會結冰」「避免當機」這種不算
  { act: 'shatter', re: /(?<!不|沒|別|不會|沒有|避免|防止)(崩盤|崩潰|粉碎|瓦解)/, group: 1, rank: 6 },
  { act: 'burn', re: /(?<!不|沒|別|不會|沒有|避免|防止)(燒掉|燒光|燒錢)/, group: 1, rank: 6 },
  { act: 'slice', re: /(?<!不|沒|別|不會|沒有|避免|防止)(砍半|腰斬|砍一半|砍掉一半)/, group: 1, rank: 6 },
  { act: 'dust', re: /(?<!不|沒|別|不會|沒有|避免|防止)(白費|化為烏有|泡湯)/, group: 1, rank: 6 },
  { act: 'freeze', re: /(?<!不|沒|別|不會|沒有|避免|防止)(結冰|凍漲|凍結)/, group: 1, rank: 6 },
  { act: 'glitch', re: /(?<!不|沒|別|不會|沒有|避免|防止)(當機|閃退)/, group: 1, rank: 6 },
  { act: 'relief', re: /(安心|放心|搞定|就好了|解決了)[！!]?$/, group: 0, rank: 5 },
  { act: 'quote', re: /[「『](.{3,12})[」』]/, group: 1, rank: 5 },
  { act: 'big', re: /([一二三四五六七八九十兩]+[萬億倍成])(?!為)/, group: 1, rank: 4 },
  { act: 'ask', re: /[？?]$/, group: 0, rank: 3 },
  { act: 'mood', re: /^(唉|哎呀?|哇|蛤|天啊|糟糕|完了)[，！!…]*$/, group: 1, rank: 2 },
];
/** 大效果太密時，改用同一個意思、比較輕的演法 */
const LIGHTER: Partial<Record<CaptionAct, CaptionAct>> = { stamp: 'alert', flood: 'big', bubble: 'big', crack: 'big', grow: 'big', behind: 'big' };
const lighter = (a: CaptionAct): CaptionAct => (isWordFx(a) ? 'big' : (LIGHTER[a] ?? a));
/** 字的特效一支片最多幾次（多了就不特別了）；規則自動加的最多兩次 */
export const MAX_WORD_FX = 3;
const AUTO_WORD_FX = 2;

type Run = { from: number; to: number; act: CaptionAct };
type Draft = { page: CaptionPage; runs: Run[]; explicit: boolean; auto: boolean; plain?: boolean };

const ascii = /[A-Za-z0-9]$/;
const asciiStart = /^[A-Za-z0-9]/;
/** 接成一段字；同時記每個字元屬於第幾個詞 */
function joined(words: readonly CaptionWord[]): { text: string; owner: number[] } {
  let text = '';
  const owner: number[] = [];
  words.forEach((w, i) => {
    if (ascii.test(text) && asciiStart.test(w.text)) {
      text += ' ';
      owner.push(i);
    }
    for (let k = 0; k < w.text.length; k++) owner.push(i);
    text += w.text;
  });
  return { text, owner };
}

/** 已經指定的演法；別的字幕樣式留下來的強調字，在 Claude 還沒整支指定之前當「重點詞」 */
function explicitRuns(words: readonly CaptionWord[], directed = false): Run[] {
  const runs: Run[] = [];
  words.forEach((w, i) => {
    const act = w.act ?? (w.highlight && !directed ? 'mark' : undefined);
    if (!act || act === 'calm') return;
    const last = runs.at(-1);
    if (last && last.to === i && last.act === act && !w.head) last.to = i + 1;
    else runs.push({ from: i, to: i + 1, act });
  });
  return runs;
}

/** 規則判斷：回傳這一頁最適合的一個演法 */
export function guessRun(words: readonly CaptionWord[]): (Run & { rank: number }) | null {
  const { text, owner } = joined(words);
  for (const r of [...RULES].sort((a, b) => b.rank - a.rank)) {
    const m = r.re.exec(text);
    if (!m) continue;
    const hit = m[r.group]!;
    if (r.skip?.test(hit)) continue;
    const at = r.group === 0 ? m.index : m.index + m[0].lastIndexOf(hit);
    let from = owner[at]!;
    let to = owner[at + hit.length - 1]! + 1;
    if (r.act === 'ask') {
      // 問句：短的整句一起問，長的只放大最後一段
      from = 0;
      to = words.length;
      if (textWidth(text) > 7) from = words.length - splitPhrase(words, Math.max(4.5, textWidth(text) / 2 + 1), true).at(-1)!.length;
    }
    // 詞從中間被切開（例如「不是你」是一個詞）就不套，免得把否定詞也劃掉
    if (r.group > 0 && r.act !== 'cta' && r.act !== 'quote' && at > 0 && owner[at - 1] === from) continue;
    return { from, to, act: r.act, rank: r.rank };
  }
  return null;
}

/** 規則備援要遵守節奏：重點之間隔夠久、大效果更久、同一種不連續、總數有上限 */
function autoFill(drafts: Draft[], limits: FxLimits, fps: number) {
  const at = (d: Draft, r: Run) => d.page.words[r.from]!.start / fps;
  const taken: { t: number; act: CaptionAct }[] = drafts.flatMap((d) => d.runs.map((r) => ({ t: at(d, r), act: r.act })));
  let budget = Math.ceil(drafts.length * limits.autoShare) - drafts.filter((d) => d.runs.length).length;
  const cands = drafts
    .filter((d) => !d.explicit)
    .flatMap((d) => {
      const g = guessRun(d.page.words);
      return g ? [{ d, g, t: at(d, g) }] : [];
    })
    .sort((a, b) => b.g.rank - a.g.rank || a.t - b.t);
  for (const { d, g, t } of cands) {
    if (budget <= 0) break;
    let act: CaptionAct = g.act;
    if (info(act).weight === 2 && taken.some((x) => info(x.act).weight === 2 && Math.abs(x.t - t) < limits.bigGap)) act = lighter(act);
    if (isWordFx(act) && (taken.filter((x) => isWordFx(x.act)).length >= AUTO_WORD_FX || !fitsFx(act, d.page.end / fps - t))) act = lighter(act);
    // 徽章、留言是資訊，不因為太密就拿掉
    const must = act === 'step' || act === 'cta';
    if (!must && taken.some((x) => info(x.act).weight > 0 && Math.abs(x.t - t) < limits.minGap)) continue;
    const before = taken.filter((x) => x.t < t).sort((a, b) => b.t - a.t)[0];
    const after = taken.filter((x) => x.t > t).sort((a, b) => a.t - b.t)[0];
    if (!must && (before?.act === act || after?.act === act)) continue;
    d.runs = [{ from: g.from, to: g.to, act }];
    d.auto = true;
    taken.push({ t, act });
    budget -= 1;
  }
}

// ── 排成幾行 ──

function token(words: readonly CaptionWord[], act: CaptionAct, size: number): FxToken {
  const { text: raw } = joined(words);
  const beats: number[] = [];
  let prev = '';
  for (const w of words) {
    if (ascii.test(prev) && asciiStart.test(w.text)) beats.push(w.start - words[0]!.start);
    const chars = [...w.text];
    chars.forEach((_, k) => beats.push(Math.round(w.start - words[0]!.start + ((w.end - w.start) * k) / chars.length)));
    prev = w.text;
  }
  // 對話框、留言框自己就是框，不用再放引號
  let text = raw;
  if (act === 'quote' || act === 'cta') {
    const keep = [...raw].map((ch) => !/[「」『』"]/.test(ch));
    text = [...raw].filter((_, i) => keep[i]).join('');
    return { id: words[0]!.id, text, act, start: words[0]!.start, end: words.at(-1)!.end, beats: beats.filter((_, i) => keep[i]), size };
  }
  return { id: words[0]!.id, text, act, start: words[0]!.start, end: words.at(-1)!.end, beats, size };
}
const units = (k: FxToken) => (k.w ?? textWidth(k.text)) * k.size;
const rowUnits = (r: readonly FxToken[]) => r.reduce((n, k) => n + units(k) + (info(k.act).weight ? 0.4 : 0), 0);

/** 連著講的兩個大詞（冒泡、倒灌）排同一行，不要疊成兩行大字擋住畫面；有自己版面的（徽章、對話框、留言框）不行 */
const ALONE: ReadonlySet<CaptionAct> = new Set(['calm', 'step', 'cta', 'quote', 'list', 'behind', 'versus', 'stamp']);
const twins = (a: CaptionAct | undefined, b: CaptionAct) => a !== undefined && info(a).own === true && info(b).own === true && !ALONE.has(a) && !ALONE.has(b);

/** 位置只夠兩行的時候（示意動畫的矮牆）：重點詞和旁邊的字排在同一行，太長就從中間、不拆開詞的地方分兩行 */
export function plainRows(words: readonly CaptionWord[], runs: readonly Run[], limits: FxLimits): FxToken[][] {
  const one = (a: number, b: number) => layoutRows(words.slice(a, b), runs.filter((r) => r.from >= a && r.to <= b).map((r) => ({ ...r, from: r.from - a, to: r.to - a })), { ...limits, rows: 1 })[0]!;
  const all = one(0, words.length);
  if (rowUnits(all) <= limits.capacity * 1.12) return [all];
  const ok = breakableAfter(words.map((w) => w.text)), bad = awkwardAfter(words.map((w) => w.text));
  const cuts = words.flatMap((_, i) => (i > 0 && ok[i - 1] && !runs.some((r) => i > r.from && i < r.to) ? [{ i, n: Math.max(rowUnits(one(0, i)), rowUnits(one(i, words.length))) + (bad[i - 1] ? 2 : 0) }] : []));
  const best = cuts.sort((a, b) => a.n - b.n)[0];
  return best ? [one(0, best.i), one(best.i, words.length)] : [all];
}

/** 一頁的字排成幾行：重點詞自己一行、配角的字小一點放上面；沒有重點就一行，太長依意思分兩行 */
export function layoutRows(words: readonly CaptionWord[], runs: readonly Run[], limits: FxLimits): FxToken[][] {
  const cells: { ws: readonly CaptionWord[]; act: CaptionAct }[] = [];
  let i = 0;
  for (const r of runs) {
    if (r.from > i) cells.push({ ws: words.slice(i, r.from), act: 'calm' });
    cells.push({ ws: words.slice(r.from, r.to), act: r.act });
    i = r.to;
  }
  if (i < words.length) cells.push({ ws: words.slice(i), act: 'calm' });
  // 自己匯入的字型：每個詞帶著量好的寬度
  const { wide } = limits;
  const span = (ws: readonly CaptionWord[], act: CaptionAct) => (wide ? wide(joined(ws).text, fontRole(act)) : textWidth(joined(ws).text));
  const make = (ws: readonly CaptionWord[], act: CaptionAct, size: number): FxToken => {
    const k = token(ws, act, size);
    return wide ? { ...k, w: wide(k.text, fontRole(act)) } : k;
  };
  if (limits.rows === 1) return [cells.map((c) => make(c.ws, c.act, c.act === 'calm' ? 1 : Math.min(1.25, info(c.act).size)))];

  const total = cells.reduce((n, c) => n + span(c.ws, c.act) * info(c.act).size, 0);
  const inline = total + 0.6 <= limits.capacity;
  const rows: FxToken[][] = [];
  let open = false;
  const calmRows = (ws: readonly CaptionWord[], size: number) =>
    (span(ws, 'calm') * size <= limits.capacity ? [[...ws]] : splitPhrase(ws, Math.max(4, span(ws, 'calm') / 2 + 1.2), true, wide && ((t) => wide(t, 'main')))).map((r) => [make(r, 'calm', size)]);
  cells.forEach((c, n) => {
    const a = info(c.act);
    if (c.act === 'calm') {
      const prev = cells[n - 1];
      const w = span(c.ws, 'calm');
      const last = rows.at(-1);
      if (open && inline) last!.push(make(c.ws, 'calm', 1));
      else if (last && prev && info(prev.act).own && w <= 2.5 && !['step', 'cta', 'quote', 'list'].includes(prev.act) && rowUnits(last) + w * 0.72 <= limits.capacity) last.push(make(c.ws, 'calm', 0.72));
      else {
        rows.push(...calmRows(c.ws, runs.length ? 0.95 : 1));
        open = true;
      }
      return;
    }
    const k = make(c.ws, c.act, a.size);
    if (!a.own && inline && open) rows.at(-1)!.push(k);
    else if (twins(cells[n - 1]?.act, c.act) && limits.capacity >= 0.7 * rowUnits([...rows.at(-1)!, k])) {
      const row = [...rows.at(-1)!, k];
      const z = Math.min(1, limits.capacity / rowUnits(row));
      rows[rows.length - 1] = row.map((q) => ({ ...q, size: q.size * z }));
    }
    else rows.push([k]);
    open = !a.own;
  });
  return rows;
}

// ── 整支片 ──

export interface FxPlan {
  pages: FxPage[];
  chips: FxChip[];
  behind: FxBehind[];
  /** 節奏、斷句的提醒（captions_get 和品檢會列出來） */
  issues: string[];
  /** 每頁用了什麼演法（captions_get 顯示） */
  acts: Record<string, { text: string; act: CaptionAct; auto: boolean }[]>;
}

export interface PlanOptions {
  fps: number;
  limits?: Partial<FxLimits>;
  /** Claude 已經整支看過、指定好：沒標的頁就是要平講，不再用規則補 */
  directed?: boolean;
  /** 左上角被別的東西佔住的時間（字卡、全螢幕插入畫面、結尾）：條列徽章讓開 */
  busy?: readonly (readonly [number, number])[];
  /** 畫面已經在演的時間（示意動畫）：字幕只換顏色，不搶戲、也不會長高蓋到人 */
  plain?: readonly (readonly [number, number])[];
  /** 每個詞的音量（和整支比，標準差）：講得重的重點詞大一點 */
  loud?: Readonly<Record<string, number>>;
  /** 人後大字的高度（畫面比例） */
  behindY?: number;
}

const NUMERAL = '一二三四五六七八九十';
export function stepNumber(text: string): string {
  const m = /第?([一二三四五六七八九十\d]+)/.exec(text)?.[1] ?? '1';
  if (/^\d+$/.test(m)) return m;
  if (m.length === 1) return String(NUMERAL.indexOf(m) + 1);
  if (m.startsWith('十')) return String(10 + NUMERAL.indexOf(m[1]!) + 1);
  return String((NUMERAL.indexOf(m[0]!) + 1) * 10 + (m[2] ? NUMERAL.indexOf(m[2]) + 1 : 0));
}

export function planFx(pages: readonly CaptionPage[], opts: PlanOptions): FxPlan {
  const { fps } = opts;
  const limits: FxLimits = { ...DEFAULT_LIMITS, ...opts.limits };
  const drafts: Draft[] = pages.map((page) => ({
    page,
    runs: explicitRuns(page.words, opts.directed),
    explicit: page.words.some((w) => w.act || w.highlight),
    auto: false,
  }));
  if (!opts.directed) autoFill(drafts, limits, fps);
  const lost: string[] = [];
  for (const d of drafts) {
    const mid = (d.page.start + d.page.end) / 2;
    if (!opts.plain?.some(([a, b]) => mid >= a && mid < b)) continue;
    d.plain = true;
    for (const r of d.runs) if (isWordFx(r.act)) lost.push(cramped(d.page.id, joined(d.page.words.slice(r.from, r.to)).text, r.act));
    d.runs = d.runs.map((r) => (r.act === 'term' ? r : { ...r, act: 'mark' as const }));
  }

  const plan: FxPlan = { pages: [], chips: [], behind: [], issues: [...rhythmIssues(drafts, limits, fps), ...lost], acts: {} };
  const loudness = (k: FxToken, ws: readonly CaptionWord[]) => {
    if (!opts.loud || !info(k.act).weight) return k;
    const v = ws.filter((w) => w.start >= k.start && w.start < k.end).map((w) => opts.loud![w.id] ?? 0);
    return v.length ? { ...k, size: k.size * (1 + 0.07 * Math.max(-1.4, Math.min(1.4, Math.max(...v)))) } : k;
  };
  let carry: FxToken[][] | undefined;
  drafts.forEach((d, n) => {
    const { page } = d;
    const next = drafts[n + 1];
    plan.acts[page.id] = d.runs.map((r) => ({ text: joined(page.words.slice(r.from, r.to)).text, act: r.act, auto: d.auto }));
    let words = page.words;
    let runs = d.runs;
    // 條列：「第一點」換成徽章，縮到左上角留到下一點
    const step = runs.find((r) => r.act === 'step');
    if (step) {
      const at = words[step.from]!.start;
      const rest = words.slice(step.to);
      const after = rest[0]?.start ?? next?.page.start ?? page.end;
      const land = Math.max(at + Math.round(fps * 0.45), Math.min(after, at + Math.round(fps * 1.2)));
      const nextStep = drafts.slice(n + 1).find((x) => x.runs.some((r) => r.act === 'step'));
      const lastEnd = pages.at(-1)!.end;
      const stop = Math.min(nextStep?.page.start ?? lastEnd, land + fps * 14, ...(opts.busy ?? []).filter(([, b]) => b > land).map(([a]) => Math.max(a, land)));
      const title = words.slice(step.from, step.to).find((w) => w.title)?.title;
      plan.chips.push({ id: words[step.from]!.id, n: stepNumber(joined(words.slice(step.from, step.to)).text), ...(title && { title }), start: at, land, end: Math.max(land + Math.round(fps * 0.3), stop) });
      words = [...words.slice(0, step.from), ...rest];
      runs = runs.filter((r) => r !== step).map((r) => (r.from >= step.to ? { ...r, from: r.from - (step.to - step.from), to: r.to - (step.to - step.from) } : r));
      if (!words.length) {
        carry = undefined;
        return;
      }
    }
    // 人後大字：從這一頁拿出來，放到人後面；其他字照常
    const back = runs.find((r) => r.act === 'behind');
    let start = step ? (words[0]?.start ?? page.start) : page.start;
    if (back) {
      const k = token(words.slice(back.from, back.to), 'behind', info('behind').size);
      plan.behind.push({ token: loudness(k, words), end: next && next.page.start - page.end < fps * 0.5 && textWidth(k.text) <= 3 ? next.page.end : page.end, y: opts.behindY ?? 0.335, ...(limits.wide && { em: behindParts(k.text).map((s) => limits.wide!(s, 'key')) }) });
    }
    const rows = (d.plain ? plainRows(words, runs, limits) : layoutRows(words, runs, limits)).map((r) => r.map((k) => loudness(k, words)));
    // 累加清單：連續幾頁都是清單就疊在一起，講一個出一個
    const isList = runs.some((r) => r.act === 'list');
    const last = plan.pages.at(-1);
    if (isList && last && drafts[n - 1]?.runs.some((r) => r.act === 'list') && last.rows.length + rows.length <= 5 && start - last.end < fps) {
      last.rows.push(...rows);
      last.end = page.end;
      return;
    }
    const y = page.words.find((w) => w.y !== undefined)?.y ?? page.y;
    const vs = runs.some((r) => r.act === 'versus') && next && next.page.start - page.end < fps;
    plan.pages.push({ id: page.id, start, end: vs ? next.page.start : page.end, rows, ...(y !== undefined && { y }), ...(carry && { carry }) });
    carry = vs ? rows : undefined;
  });
  return plan;
}

/** 效果太密、太多、重複：列給 Claude 改（規則補的已經照節奏走，不會出現在這裡） */
function rhythmIssues(drafts: readonly Draft[], limits: FxLimits, fps: number): string[] {
  const out: string[] = [];
  const s = (f: number) => (f / fps).toFixed(1);
  const hits = drafts.flatMap((d) => {
    const run = d.runs.filter((r) => info(r.act).weight).sort((a, b) => info(b.act).weight - info(a.act).weight)[0];
    return run ? [{ id: d.page.id, act: run.act, at: d.page.words[run.from]!.start, n: d.runs.filter((r) => info(r.act).weight).length, d }] : [];
  });
  const chain = (a: CaptionAct, b: CaptionAct) => a === 'step' || b === 'step' || a === 'versus' || (a === 'list' && b === 'list');
  hits.forEach((h, i) => {
    const p = hits[i - 1];
    if (!p || chain(p.act, h.act)) return;
    const gap = (h.at - p.at) / fps;
    if (gap < limits.minGap * 0.6) out.push(`${p.id}、${h.id} 的重點只差 ${gap.toFixed(1)} 秒，留一個就好`);
    else if (p.act === h.act && !['mark', 'big'].includes(h.act)) out.push(`${p.id}、${h.id} 連續用同一種演法（${info(h.act).name}），換一種`);
  });
  const big = hits.filter((h) => info(h.act).weight === 2);
  big.forEach((h, i) => {
    const p = big[i - 1];
    if (p && (h.at - p.at) / fps < limits.bigGap * 0.5) out.push(`${p.id}（${info(p.act).name}，${s(p.at)}s）和 ${h.id}（${info(h.act).name}，${s(h.at)}s）兩個大效果太近，其中一個換輕一點的`);
  });
  if (drafts.length >= 8 && hits.length / drafts.length > 0.45) out.push(`${drafts.length} 頁裡 ${hits.length} 頁有重點，太多了（三成左右最好）`);
  for (const h of hits) if (h.n > 2) out.push(`${h.id} 一頁有 ${h.n} 個重點，最多留一兩個`);
  const fancy = hits.filter((h) => isWordFx(h.act));
  if (fancy.length > MAX_WORD_FX) out.push(`字的特效用了 ${fancy.length} 次（${fancy.map((h) => `${h.id} ${info(h.act).name}`).join('、')}），一支片最多 ${MAX_WORD_FX} 次，留最重要的`);
  for (const { d } of hits)
    for (const r of d.runs) {
      const left = (d.page.end - d.page.words[r.from]!.start) / fps;
      if (!fitsFx(r.act, left)) out.push(`${d.page.id}「${joined(d.page.words.slice(r.from, r.to)).text}」只停 ${left.toFixed(1)} 秒，${info(r.act).name}來不及演：讓這一頁多放幾個字、停久一點，或換別的演法`);
    }
  const back = hits.filter((h) => h.act === 'behind').length;
  if (back > 2) out.push(`人後大字用了 ${back} 次，一支片最多 2 次`);
  return out;
}

/** 一頁在畫面上大約多大（px）：給版面檢查、自動排開用 */
export function pageBox(page: Pick<FxPage, 'rows' | 'carry' | 'maxHeight'>, t: { size: number; tone: ToneId; maxHeight?: number }, maxWidth: number): { w: number; h: number } {
  const h = page.rows.reduce((n, r) => n + rowHeight(r, t.size, t.tone), 0);
  const w = Math.max(0, ...page.rows.map((r) => (rowUnits(r) + (SIDE[r[0]!.act]?.[0] ?? 0) * r[0]!.size + (SIDE[r.at(-1)!.act]?.[1] ?? 0) * r.at(-1)!.size) * t.size));
  const ahead = (page.carry ?? []).reduce((n, r) => n + rowHeight(r, t.size, t.tone) * CARRY, 0);
  return { w: Math.min(maxWidth, w), h: Math.min(t.maxHeight ?? Infinity, page.maxHeight ?? Infinity, h) + ahead };
}

/** 臉旁邊留的空（畫面比例） */
const FACE_GAP = 0.008;
/** 放不下時整頁縮到幾倍，最多縮到最後一個 */
const SHRINKS = [1, 0.92, 0.85, 0.78, 0.72, 0.67, 0.62, 0.56];
/** 縮到比這個小，平常的字也開始看不清楚，代價加重 */
const SMALL = 0.75;
/** 一頁的高度裡，筆畫和底實際佔多少：上下留的空白碰到臉沒關係 */
const INK = 0.82;
/** 臉的框最下面這一段（臉高的幾倍）是下巴：重點字放大時可以碰到一點，再往上就是嘴，不行 */
const CHIN = 0.12;
/** 字的特效至少要多大（平講字的幾倍）才看得出來，再小就改成重點詞 */
const FX_LEAST = 1.5;
const cramped = (id: string, text: string, act: CaptionAct) => `${id}「${text}」旁邊有動畫或標籤，字放不大，${info(act).name}看不出來，先用重點詞：改放在只有人的畫面上`;
/** 位置不夠、特效被換成重點詞的頁：列給 Claude 改 */
export const lostFx = (before: readonly FxPage[], after: readonly FxPage[]): string[] =>
  before.flatMap((g, i) => {
    const now = new Set(after[i]?.rows.flat().filter((k) => isWordFx(k.act)).map((k) => k.id));
    return g.rows.flat().filter((k) => isWordFx(k.act) && !now.has(k.id)).map((k) => cramped(g.id, k.text, k.act));
  });
/** 兩行改排成一行：重點詞縮小到放得下為止（字太長時整行最多再縮到 0.72 倍）；有自己版面的演法不行，回傳 null */
export function oneRow(page: FxPage, size: number, tone: ToneId, capacity: number, maxH: number): FxPage | null {
  const all = page.rows.flat();
  if (page.rows.length < 2 || page.carry || all.some((k) => k.act !== 'calm' && ALONE.has(k.act))) return null;
  for (let z = 1; z >= 0.4; z -= 0.05) {
    const row = all.map((k) => {
      const s = k.act === 'calm' ? 1 : Math.max(1.1, k.size * z);
      return { ...k, size: s, ...(isWordFx(k.act) && s < FX_LEAST && { act: 'mark' as const }) };
    });
    if (pageBox({ rows: [row] }, { size, tone }, Infinity).w <= (capacity * size) / (z > 0.45 ? 1 : 0.72) && rowHeight(row, size, tone) <= maxH) return { ...page, rows: [row] };
  }
  return null;
}

/** 連續兩行都是平講的字就併成一行，高度省下來，重點字和平常字都不用縮那麼多；沒有可以併的回傳 null */
export function joinCalm(page: FxPage): FxPage | null {
  if (page.carry) return null;
  const calm = (r: readonly FxToken[] | undefined) => Boolean(r?.every((k) => k.act === 'calm'));
  const rows: FxToken[][] = [];
  for (const r of page.rows) {
    if (calm(r) && calm(rows.at(-1))) rows[rows.length - 1] = [...rows.at(-1)!, ...r];
    else rows.push(r);
  }
  return rows.length < page.rows.length ? { ...page, rows } : null;
}

/** 這樣排的話，最大的那個詞在畫面上實際多大（字級的幾倍）：整行太寬、整頁太高都會再縮小 */
function keySize(g: FxPage, t: { size: number; tone: ToneId }, maxWidth: number, shrink = 1): number {
  const wide = pageBox({ rows: g.rows }, t, Infinity).w;
  return Math.max(...g.rows.flat().map((k) => k.size)) * Math.min(1, maxWidth / wide) * shrink;
}

/** 字幕那一帶每個取樣有多亮（0–1）→ 整支片要不要改用深色字。一支片只用一種，不會忽深忽淺 */
export function isBright(values: readonly number[]): boolean {
  const v = [...values].sort((a, b) => a - b);
  return v.length > 0 && v[Math.floor((v.length - 1) / 2)]! >= 0.68 && v[Math.floor(v.length / 4)]! >= 0.58;
}

/** 字幕和插入畫面裡的字至少隔這麼多（畫面比例）：標籤通常有底，要連底一起讓開 */
const LABEL_GAP = { x: 0.025, y: 0.018 };

/** 一頁字幕，加上排高度要知道的事：在哪個鏡頭、這段時間的臉、畫面裡本來就有的字 */
export type ShotPage = { page: FxPage; shot: string; faces: readonly (readonly number[])[]; labels: readonly (readonly number[])[] };
/** 依鏡頭分組，順序照第一次出現 */
export function byShot<T extends { shot: string }>(items: readonly T[]): T[][] {
  const groups = new Map<string, T[]>();
  for (const x of items) groups.set(x.shot, [...(groups.get(x.shot) ?? []), x]);
  return [...groups.values()];
}
/**
 * 同一個鏡頭的字幕放同一個高度，換頁時字才不會上下跳。整個鏡頭一起找：每一頁都不碰臉、不碰畫面裡的字，字縮得最少、離原本的位置最近。
 * 有重點字的頁份量加重，大字才不會被縮成跟平常一樣大。先排最長的鏡頭，其他鏡頭盡量用已經用過的高度（整支片最好只有一兩種）。
 * 手動指定高度的頁照指定的放；同一個鏡頭的其他頁跟著它。
 */
/** 有打光、有碎屑的頁記下臉在哪裡（一張臉一塊，這一頁時間裡臉會動，取整個範圍） */
export function shadeFaces(page: FxPage, faces: readonly number[][]): FxPage {
  if (!faces.length || !page.rows.flat().some((k) => k.act === 'relief' || (k.act in ACTS && isWordFx(k.act)))) return page;
  return { ...page, faces: joinFaces(faces) };
}
/** 一段時間裡同一張臉走過的範圍 */
export function joinFaces(faces: readonly (readonly number[])[]): number[][] {
  const out: number[][] = [];
  for (const f of faces) {
    const hit = out.find((o) => Math.abs(o[0]! + o[2]! / 2 - f[0]! - f[2]! / 2) < Math.max(o[2]!, f[2]!) * 0.8);
    if (!hit) { out.push([...f]); continue; }
    const [x, y] = [Math.min(hit[0]!, f[0]!), Math.min(hit[1]!, f[1]!)], [r, b] = [Math.max(hit[0]! + hit[2]!, f[0]! + f[2]!), Math.max(hit[1]! + hit[3]!, f[1]! + f[3]!)];
    hit.splice(0, 4, x, y, r - x, b - y);
  }
  return out.map((o) => o.slice(0, 4).map((v) => Math.round(v * 1e4) / 1e4));
}

export function settleShots(items: readonly ShotPage[], o: { want: number; H: number; W: number; top: number; bottom: number; size: number; tone: ToneId; maxHeight?: number; maxWidth: number }): FxPage[] {
  const out = items.map((x) => x.page);
  const length = (g: readonly { long: number }[]) => g.reduce((n, x) => n + x.long, 0);
  const groups = byShot(items.map((x, i) => ({ ...x, i, long: (x.page.end - x.page.start) * (x.page.rows.flat().some((k) => k.act !== 'calm') ? 2.5 : 1) }))).sort((a, b) => length(b) - length(a));
  const used: number[] = [];
  for (const group of groups) {
    const fixed = group.flatMap((x) => (x.page.y === undefined ? [] : [x.page.y])).sort((a, b) => a - b);
    const free = group.filter((x) => x.page.y === undefined);
    if (fixed.length) used.push(...fixed.filter((y) => !used.includes(y)));
    if (!free.length) continue;
    const plans = free.map((x) => {
      const flat = oneRow(x.page, o.size, o.tone, o.maxWidth / o.size, Infinity), full = keySize(x.page, o, o.maxWidth);
      const make = (g: FxPage, shrink: number) => {
        const b = pageBox(g, o, o.maxWidth), page = shrink < 1 ? { ...g, maxHeight: Math.round(b.h * shrink) } : g;
        return { page, hw: b.w / o.W / 2, hh: (b.h * shrink) / o.H / 2, cost: Math.max(0, 1 - keySize(g, o, o.maxWidth, shrink) / full) + Math.max(0, SMALL - shrink) * 2 + (g === x.page ? 0 : 0.01) };
      };
      const joined = joinCalm(x.page);
      const tries = [x.page, ...(joined ? [joined] : []), ...(flat ? [flat] : [])].flatMap((g) => SHRINKS.map((k) => make(g, k)));
      const faces = x.faces.filter((f) => f[0]! + f[2]! > 0.05 && f[0]! < 0.95);
      /** 這一頁放在 y 的話，哪種排法最好、代價多少 */
      const at = (y: number) => {
        let best = { page: x.page, cost: Infinity };
        for (const t of tries) {
          const [a, b] = [y - t.hh, y + t.hh];
          const cover = (from: number, to: number) => Math.max(0, Math.min(b, to) - Math.max(a, from));
          const ink = t.hh * INK;
          const onFace = (from: number, to: number) => Math.max(0, Math.min(y + ink, to) - Math.max(y - ink, from));
          const face = Math.max(0, ...faces.map((f) => {
            const over = onFace(f[1]!, f[1]! + f[3]! + FACE_GAP);
            return over * 12 + Math.max(0, over - f[3]! * CHIN) * 60 + onFace(f[1]! - f[3]! * 0.45, f[1]!) * 5;
          }));
          const label = x.labels.some((l) => l[0]! < 0.5 + t.hw + LABEL_GAP.x && l[0]! + l[2]! > 0.5 - t.hw - LABEL_GAP.x && cover(l[1]! - LABEL_GAP.y, l[1]! + l[3]! + LABEL_GAP.y) > 0);
          const out = Math.max(0, o.top - a) + Math.max(0, b - o.bottom);
          const cost = t.cost + face + (label ? 100 : 0) + (out > 0.0003 ? 5 + out * 50 : 0);
          if (cost < best.cost - 1e-9) best = { page: t.page, cost };
        }
        return best;
      };
      return { ...x, at };
    });
    const want = fixed.length ? fixed[fixed.length >> 1]! : (used[0] ?? o.want), long = length(plans);
    const total = (y: number) => plans.reduce((n, x) => n + x.at(y).cost * x.long, 0) / long;
    const grid = Array.from({ length: Math.floor((o.bottom - o.top) / 0.005) + 1 }, (_, k) => Math.round((o.top + k * 0.005) * 1e4) / 1e4);
    // 往下讓一點沒關係；跑到臉上面離觀眾看慣的位置太遠，下面真的放不下才去
    const score = (y: number) => ({ y, cost: total(y) + Math.abs(y - want) * (y < want - 0.05 ? 4 : 1) });
    const best = [want, ...grid].map(score).reduce((a, b) => (b.cost < a.cost - 1e-9 ? b : a));
    // 用過的高度也放得下，就不要多一種
    const again = used.map((y) => ({ y, cost: total(y) })).sort((a, b) => a.cost - b.cost)[0];
    const y = again && again.cost <= total(best.y) + 0.06 ? again.y : best.y;
    for (const x of plans) out[x.i] = { ...x.at(y).page, y };
    if (!used.includes(y)) used.push(y);
  }
  return out;
}

/** 數字從小數到大：最久幾秒、每秒至少數幾個（數得夠快才會糊成殘影，不會停在某個假數字上） */
const COUNT = { seconds: 0.3, perSecond: 36, ghosts: 16 };
/** 停住的時間（秒）；底、框在這之後才上 */
export function countSettle(text: string): number {
  return Math.max(0, ...[...text.matchAll(/\d[\d,.]*/g)].map((m) => Math.min(COUNT.seconds, Number(m[0].replace(/\D/g, '')) / COUNT.perSecond)));
}
/**
 * 數字滾動的一格：從 0 往上數到講的那個數，不會超過；像里程表一樣一位一位轉。
 * 回傳每個數字字元要畫的殘影（這一格的時間裡每個瞬間轉到的位置，dy 是字級的幾倍，share 是佔這一格多少）；已經停住就回傳 null，照原本的字畫。
 * 每一格都是好幾個位置疊在一起，暫停、截圖不會看到一個清楚的錯數字。
 */
export function countGhosts(text: string, t: number, frame = 1 / 30): Map<number, { digit: string; dy: number; share: number }[]> | null {
  if (t >= countSettle(text)) return null;
  const out = new Map<number, { digit: string; dy: number; share: number }[]>();
  for (const m of text.matchAll(/\d[\d,.]*/g)) {
    const at = [...m[0]].flatMap((ch, i) => (/\d/.test(ch) ? [m.index + i] : []));
    const goal = Number(m[0].replace(/\D/g, ''));
    const settle = Math.min(COUNT.seconds, goal / COUNT.perSecond);
    if (t >= settle) continue;
    at.forEach((i, n) => {
      const unit = 10 ** (at.length - 1 - n);
      const marks: { digit: string; dy: number; share: number }[] = [];
      for (let k = 0; k < COUNT.ghosts; k++) {
        const v = goal * Math.min(1, Math.max(0, t + (frame * (k + 0.5)) / COUNT.ghosts) / settle);
        const whole = Math.floor(v / unit);
        // 個位一直轉；前面的位數等後一位從 9 轉到 0 時才跟著轉
        const turn = unit === 1 ? v - whole : Math.max(0, ((v % unit) / unit) * 10 - 9);
        for (const q of turn > 0 ? [0, 1] : [0]) {
          const d = whole + q;
          if (d || unit === 1) marks.push({ digit: String(d % 10), dy: (q - turn) * 1.15, share: 1 / COUNT.ghosts });
        }
      }
      out.set(i, marks);
    });
  }
  return out;
}

/** 人後大字拆成幾塊：開頭的數字算一塊（一起滾） */
export function behindParts(text: string): string[] {
  const n = /^\d+/.exec(text)?.[0];
  return n ? [n, ...text.slice(n.length)] : [...text];
}
/** 每一塊的字級、中心（px）；兩塊分在頭的兩邊，三塊以上平均鋪滿 */
/** 左右留的空：平台的安全區是 60px（1080 寬） */
const EDGE = 60 / 1080;
export function behindLayout(text: string, W: number, em?: readonly number[]): { str: string; x: number; w: number; size: number }[] {
  const parts = behindParts(text);
  const size = Math.min(0.435 * W, (W * (1 - EDGE * 2)) / ((em ? em.reduce((a, b) => a + b, 0) : textWidth(text)) * 1.04));
  const boxes = parts.map((str, i) => {
    const s = parts.length === 2 && i ? size * 0.84 : size;
    return { str, w: (em?.[i] ?? textWidth(str)) * s, size: s };
  });
  if (parts.length === 2) return boxes.map((b, i) => ({ ...b, x: Math.min(W * (1 - EDGE) - b.w / 2, Math.max(W * EDGE + b.w / 2, W * (i ? 0.795 : 0.2))) }));
  let x = (W - boxes.reduce((n, b) => n + b.w, 0)) / 2;
  return boxes.map((b) => {
    x += b.w;
    return { ...b, x: x - b.w / 2 };
  });
}
/**
 * 人後大字放哪個高度才看得懂：每一塊至少露出六成、整體在安全區裡，而且真的有一部分在人後面。
 * bands 是人在畫面裡由上到下每一條的左右範圍（整段取最大，kit/segment/cutout.py 量的）；放不下回傳 null（改放字幕的位置）。
 * logo 是角落 logo 的範圍，不能碰到。
 */
export function placeBehind(text: string, bands: readonly (readonly number[])[], W: number, H: number, top: number, bottom: number, column?: { from: number; width: number }, logo?: readonly [number, number, number, number], em?: readonly number[]): number | null {
  const parts = behindLayout(text, W, em);
  const h = Math.max(...parts.map((p) => p.size)) / H;
  const covered = (p: (typeof parts)[number], y: number) => {
    const x0 = (p.x - p.w / 2) / W;
    const x1 = (p.x + p.w / 2) / W;
    const y0 = y - (p.size * 0.45) / H;
    const y1 = y + (p.size * 0.45) / H;
    let hid = 0;
    for (const [a, b, l, r] of bands as readonly [number, number, number, number][]) hid += Math.max(0, Math.min(y1, b) - Math.max(y0, a)) * Math.max(0, Math.min(x1, r) - Math.max(x0, l));
    return hid / ((x1 - x0) * (y1 - y0));
  };
  const right = Math.max(...parts.map((p) => p.x + p.w / 2)) / W;
  let best: { y: number; score: number } | null = null;
  for (let y = top + h / 2; y <= Math.min(0.62, bottom - h / 2); y += 0.01) {
    // 右下是按讚、留言的按鈕
    if (column && right > 1 - column.width && y + h / 2 > column.from) break;
    // 角落 logo：碰到就換高度（字比字級高一點點，留 1% 的空）
    if (logo && parts.some((p) => {
      const [hw, hh] = [p.w / W / 2 + 0.01, p.size / H / 2 + 0.01];
      return p.x / W - hw < logo[0] + logo[2] && p.x / W + hw > logo[0] && y - hh < logo[1] + logo[3] && y + hh > logo[1];
    })) continue;
    const c = parts.map((p) => covered(p, y));
    const worst = Math.max(...c);
    const all = c.reduce((n, v) => n + v, 0) / c.length;
    // 被遮一點點才有前後的感覺；完全沒遮到就只是一般大字
    if (worst > 0.4 || all < 0.04) continue;
    const score = Math.abs(all - 0.16) + Math.abs(y - 0.3) * 0.4;
    if (!best || score < best.score) best = { y, score };
  }
  return best ? Math.round(best.y * 1000) / 1000 : null;
}

/** 要配的音效（sfx_auto 用）：影格、用途、音量、掛在哪個字上（offset 是離那個字開頭幾格） */
export function fxCues(plan: Pick<FxPlan, 'pages' | 'chips' | 'behind'>, fps: number): { frame: number; role: string; gainDb: number; label: string; word: string; offset: number }[] {
  const out: ReturnType<typeof fxCues> = [];
  const add = (k: FxToken, end: number) => {
    for (const x of info(k.act).sfx ?? []) {
      const turn = x.at === 'turn' && isWordFx(k.act) ? Math.round(turnAt(k.act, (k.end - k.start) / fps, (end - k.start) / fps).at * fps) : 0;
      const offset = x.at === 'end' ? k.end - k.start : turn;
      out.push({ frame: k.start + offset, role: x.role, gainDb: x.gainDb, label: `${info(k.act).name}「${k.text}」`, word: k.id, offset });
    }
  };
  // 人後大字在兩邊都有（還沒去背時字幕這邊補位），只配一次
  const back = new Set(plan.behind.map((b) => b.token.id));
  for (const p of plan.pages) p.rows.flat().filter((k) => !back.has(k.id)).forEach((k) => add(k, p.end));
  plan.behind.forEach((b) => add(b.token, b.end));
  for (const c of plan.chips) {
    out.push({ frame: c.start, role: 'tap', gainDb: -5, label: `第 ${c.n} 點`, word: c.id, offset: 0 });
    out.push({ frame: c.land, role: 'swipe', gainDb: -13, label: `第 ${c.n} 點收到角落`, word: c.id, offset: c.land - c.start });
  }
  return out.sort((a, b) => a.frame - b.frame).filter((x, i, all) => !i || x.frame - all[i - 1]!.frame > fps * 0.1);
}
