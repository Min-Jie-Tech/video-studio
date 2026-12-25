// 字幕「隨內容變化」（style: smart）：內容決定一個詞怎麼演（演法），產業調性決定用什麼質感演（畫圖在 remotion/capfx/engine.ts）。
// 這裡決定每一頁：哪個詞是重點、怎麼演、排成幾行。順序：使用者改過的 → Claude 指定的 → 規則備援 → 平講。純函式。
import { type CaptionPage, type CaptionWord, splitPhrase, textWidth } from './captions.ts';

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
  /** 搭配的音效：素材庫用途、音量（dB）；at end＝講完那一刻 */
  sfx?: { role: string; gainDb: number; at?: 'end' }[];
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
} as const satisfies Record<string, ActInfo>;

export type CaptionAct = keyof typeof ACTS;
export const ACT_IDS = Object.keys(ACTS) as [CaptionAct, ...CaptionAct[]];
const info = (a: CaptionAct): ActInfo => ACTS[a];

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
const ROOM: Partial<Record<CaptionAct, number>> = { stamp: 1.95, mark: 1.5, alert: 1.65, crack: 1.35, grow: 1.7, term: 1.75, count: 1.62, quote: 2.85, cta: 2, list: 1.3, bubble: 1.5, relief: 1.4, ask: 1.35, versus: 1.3 };
/** 有底框的演法：左右要留間距；促銷的爆炸框要更多上下空間 */
export const PLATED: ReadonlySet<CaptionAct> = new Set(['mark', 'alert', 'count', 'stamp']);
/** 左右多出來的寬度（字級的幾倍） */
export const SIDE: Partial<Record<CaptionAct, readonly [number, number]>> = { quote: [0.55, 0.55], cta: [1.75, 2.15], list: [1.1, 0], ask: [0, 0.35], relief: [0, 0.3], mark: [0.34, 0.34], mood: [0.7, 0], alert: [0.46, 0.28], count: [0.24, 0.24], stamp: [0.35, 0.35], term: [0.3, 0.3] };
/** 重點詞的字比較大、描邊比較厚的調性，一行要更高 */
const TALL: Partial<Record<ToneId, number>> = { food: 1.24, promo: 1.2, edu: 1.08 };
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
};
/** 條列徽章：start 出現、land 縮到左上角、end 消失 */
export type FxChip = { id: string; n: string; title?: string; start: number; land: number; end: number };
/** 放在人後面的大字；mask 是去背遮罩（一格一張 PNG），還沒做好就當一般大字演 */
export type FxBehind = { token: FxToken; end: number; y: number; mask?: { base: string; first: number; count: number } };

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
};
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
  { act: 'relief', re: /(安心|放心|搞定|就好了|解決了)[！!]?$/, group: 0, rank: 5 },
  { act: 'quote', re: /[「『](.{3,12})[」』]/, group: 1, rank: 5 },
  { act: 'big', re: /([一二三四五六七八九十兩]+[萬億倍成])(?!為)/, group: 1, rank: 4 },
  { act: 'ask', re: /[？?]$/, group: 0, rank: 3 },
  { act: 'mood', re: /^(唉|哎呀?|哇|蛤|天啊|糟糕|完了)[，！!…]*$/, group: 1, rank: 2 },
];
/** 大效果太密時，改用同一個意思、比較輕的演法 */
const LIGHTER: Partial<Record<CaptionAct, CaptionAct>> = { stamp: 'alert', flood: 'big', bubble: 'big', crack: 'big', grow: 'big', behind: 'big' };

type Run = { from: number; to: number; act: CaptionAct };
type Draft = { page: CaptionPage; runs: Run[]; explicit: boolean; auto: boolean };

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
    if (info(act).weight === 2 && taken.some((x) => info(x.act).weight === 2 && Math.abs(x.t - t) < limits.bigGap)) act = LIGHTER[act] ?? act;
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
const units = (k: FxToken) => textWidth(k.text) * k.size;
const rowUnits = (r: readonly FxToken[]) => r.reduce((n, k) => n + units(k) + (info(k.act).weight ? 0.4 : 0), 0);

/** 連著講的兩個大詞（冒泡、倒灌）排同一行，不要疊成兩行大字擋住畫面；有自己版面的（徽章、對話框、留言框）不行 */
const ALONE: ReadonlySet<CaptionAct> = new Set(['calm', 'step', 'cta', 'quote', 'list', 'behind', 'versus', 'stamp']);
const twins = (a: CaptionAct | undefined, b: CaptionAct) => a !== undefined && info(a).own === true && info(b).own === true && !ALONE.has(a) && !ALONE.has(b);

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
  if (limits.rows === 1) return [cells.map((c) => token(c.ws, c.act, c.act === 'calm' ? 1 : Math.min(1.25, info(c.act).size)))];

  const total = cells.reduce((n, c) => n + textWidth(joined(c.ws).text) * info(c.act).size, 0);
  const inline = total + 0.6 <= limits.capacity;
  const rows: FxToken[][] = [];
  let open = false;
  const calmRows = (ws: readonly CaptionWord[], size: number) =>
    (textWidth(joined(ws).text) * size <= limits.capacity ? [[...ws]] : splitPhrase(ws, Math.max(4, textWidth(joined(ws).text) / 2 + 1.2), true)).map((r) => [token(r, 'calm', size)]);
  cells.forEach((c, n) => {
    const a = info(c.act);
    if (c.act === 'calm') {
      const prev = cells[n - 1];
      const w = textWidth(joined(c.ws).text);
      const last = rows.at(-1);
      if (open && inline) last!.push(token(c.ws, 'calm', 1));
      else if (last && prev && info(prev.act).own && w <= 2.5 && !['step', 'cta', 'quote', 'list'].includes(prev.act) && rowUnits(last) + w * 0.72 <= limits.capacity) last.push(token(c.ws, 'calm', 0.72));
      else {
        rows.push(...calmRows(c.ws, runs.length ? 0.95 : 1));
        open = true;
      }
      return;
    }
    const k = token(c.ws, c.act, a.size);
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

  const plan: FxPlan = { pages: [], chips: [], behind: [], issues: rhythmIssues(drafts, limits, fps), acts: {} };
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
      plan.behind.push({ token: loudness(k, words), end: next && next.page.start - page.end < fps * 0.5 && textWidth(k.text) <= 3 ? next.page.end : page.end, y: opts.behindY ?? 0.335 });
    }
    const rows = layoutRows(words, runs, limits).map((r) => r.map((k) => loudness(k, words)));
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
/** 一頁最多縮到幾倍 */
const MIN_SHRINK = 0.62;
/**
 * 字幕避開人臉：faces 是這一頁期間出現過的臉（x、y、寬、高，畫面比例），h 是這一頁的高度。
 * 先放到臉下面；臉下面的空間不夠就整頁縮小；真的塞不下才放到臉上面。不用動回傳 null。
 */
export function placeByFace(faces: readonly (readonly number[])[], want: number, h: number, top: number, bottom: number): { y: number; shrink?: number } | null {
  const on = faces.filter((f) => f[0]! + f[2]! > 0.05 && f[0]! < 0.95);
  const cy = fitY(want, h, top, bottom);
  if (!on.some((f) => f[1]! < cy + h / 2 && f[1]! + f[3]! > cy - h / 2)) return null;
  const chin = Math.max(...on.map((f) => f[1]! + f[3]!)) + FACE_GAP;
  const below = bottom - chin;
  if (below >= h) return { y: Math.max(want, chin + h / 2) };
  if (below >= h * MIN_SHRINK) return { y: chin + below / 2, shrink: below / h };
  // 臉的框不含額頭以上的頭髮、帽子
  const head = Math.min(...on.map((f) => f[1]! - f[3]! * 0.45)) - FACE_GAP;
  const above = head - top;
  if (above >= h * MIN_SHRINK) return { y: Math.min(want, head - Math.min(h, above) / 2), ...(above < h && { shrink: above / h }) };
  return below > 0 ? { y: chin + below / 2, shrink: MIN_SHRINK } : null;
}

/** 兩行改排成一行：重點詞縮小到放得下為止（字太長時整行最多再縮到 0.72 倍）；有自己版面的演法不行，回傳 null */
export function oneRow(page: FxPage, size: number, tone: ToneId, capacity: number, maxH: number): FxPage | null {
  const all = page.rows.flat();
  if (page.rows.length < 2 || page.carry || all.some((k) => k.act !== 'calm' && ALONE.has(k.act))) return null;
  for (let z = 1; z >= 0.4; z -= 0.05) {
    const row = all.map((k) => ({ ...k, size: k.act === 'calm' ? 1 : Math.max(1.1, k.size * z) }));
    if (pageBox({ rows: [row] }, { size, tone }, Infinity).w <= (capacity * size) / (z > 0.45 ? 1 : 0.72) && rowHeight(row, size, tone) <= maxH) return { ...page, rows: [row] };
  }
  return null;
}

/** 這樣排的話，最大的那個詞在畫面上實際多大（字級的幾倍）：整行太寬、整頁太高都會再縮小 */
function keySize(g: FxPage, t: { size: number; tone: ToneId }, maxWidth: number, shrink = 1): number {
  const wide = pageBox({ rows: g.rows }, t, Infinity).w;
  return Math.max(...g.rows.flat().map((k) => k.size)) * Math.min(1, maxWidth / wide) * shrink;
}

/** 一頁字幕避開人臉：臉下面放得下就放下面；放不下就改一行或整頁縮小，選重點詞比較大的那個 */
export function avoidFaces(page: FxPage, faces: readonly (readonly number[])[], o: { want: number; H: number; top: number; bottom: number; size: number; tone: ToneId; maxHeight?: number; maxWidth: number }): FxPage {
  const place = (g: FxPage) => {
    const h = pageBox(g, o, o.maxWidth).h;
    return { h, at: placeByFace(faces, o.want, h / o.H, o.top, o.bottom) };
  };
  let g = page;
  let r = place(g);
  if (!r.at) return page;
  if (r.at.shrink || r.at.y < o.want - 0.1) {
    const chin = Math.max(...faces.map((f) => f[1]! + f[3]!)) + FACE_GAP;
    const flat = oneRow(g, o.size, o.tone, o.maxWidth / o.size, (o.bottom - chin) * o.H);
    if (flat) {
      const one = place(flat);
      const up = (q: typeof r) => !q.at || q.at.y >= o.want - 0.1;
      const size = (x: FxPage, q: typeof r) => keySize(x, o, o.maxWidth, q.at?.shrink);
      if (!up(r) || (up(one) && size(flat, one) >= size(g, r))) [g, r] = [flat, one];
    }
  }
  if (!r.at) return g;
  const ahead = r.h - pageBox({ rows: g.rows }, o, o.maxWidth).h;
  return { ...g, y: r.at.y, ...(r.at.shrink && { maxHeight: Math.round(r.h * r.at.shrink - ahead) }) };
}

/** 字幕那一帶每個取樣有多亮（0–1）→ 整支片要不要改用深色字。一支片只用一種，不會忽深忽淺 */
export function isBright(values: readonly number[]): boolean {
  const v = [...values].sort((a, b) => a - b);
  return v.length > 0 && v[Math.floor((v.length - 1) / 2)]! >= 0.68 && v[Math.floor(v.length / 4)]! >= 0.58;
}

/** 字幕和插入畫面裡的字至少隔這麼多（畫面比例）：標籤通常有底，要連底一起讓開 */
const LABEL_GAP = { x: 0.025, y: 0.018 };
/**
 * 一頁字幕避開臉，也避開插入畫面裡本來就有的字（labels：x、y、寬、高，畫面比例）。
 * 找離原本最近、兩樣都不碰的高度；沒有就改一行、再縮小；還是沒有，寧可壓到臉一點，也不能壓到字。真的沒地方就留在原處，讓品檢擋下來。
 */
export function settlePage(page: FxPage, faces: readonly (readonly number[])[], labels: readonly (readonly number[])[], o: Parameters<typeof avoidFaces>[2] & { W: number }): FxPage {
  const first = avoidFaces(page, faces, o);
  if (!labels.length) return first;
  const face = faces.filter((f) => f[0]! + f[2]! > 0.05 && f[0]! < 0.95);
  /** 這一頁放在 y：壓到幾個字、壓到臉多少 */
  const check = (g: FxPage, y: number) => {
    const b = pageBox(g, o, o.maxWidth);
    const [hw, hh] = [b.w / o.W / 2, b.h / o.H / 2];
    const on = labels.some((l) => l[0]! < 0.5 + hw + LABEL_GAP.x && l[0]! + l[2]! > 0.5 - hw - LABEL_GAP.x && l[1]! < y + hh + LABEL_GAP.y && l[1]! + l[3]! > y - hh - LABEL_GAP.y);
    return { on, face: Math.max(0, ...face.map((f) => Math.min(y + hh, f[1]! + f[3]!) - Math.max(y - hh, f[1]!))), hh };
  };
  const home = (g: FxPage) => g.y ?? fitY(o.want, pageBox(g, o, o.maxWidth).h / o.H, o.top, o.bottom);
  if (!check(first, home(first)).on) return first;
  const flat = oneRow(page, o.size, o.tone, o.maxWidth / o.size, Infinity);
  const full = pageBox(page, o, o.maxWidth).h;
  const tries: FxPage[] = [page, ...(flat ? [flat] : []), ...[0.85, 0.72, MIN_SHRINK].map((k) => ({ ...(flat ?? page), maxHeight: Math.round((flat ? pageBox(flat, o, o.maxWidth).h : full) * k) }))];
  for (const allowed of [0, 1]) {
    for (const g of tries) {
      let best: { y: number; cost: number } | null = null;
      const { hh } = check(g, 0.5);
      for (let y = o.top + hh; y <= o.bottom - hh + 1e-6; y += 0.005) {
        const c = check(g, y);
        if (c.on || (!allowed && c.face > 0)) continue;
        const cost = c.face * 20 + Math.abs(y - o.want);
        if (!best || cost < best.cost) best = { y, cost };
      }
      if (best) return { ...g, y: Math.round(best.y * 1e4) / 1e4 };
    }
  }
  return first;
}

/** 人後大字拆成幾塊：開頭的數字算一塊（一起滾） */
export function behindParts(text: string): string[] {
  const n = /^\d+/.exec(text)?.[0];
  return n ? [n, ...text.slice(n.length)] : [...text];
}
/** 每一塊的字級、中心（px）；兩塊分在頭的兩邊，三塊以上平均鋪滿 */
/** 左右留的空：平台的安全區是 60px（1080 寬） */
const EDGE = 60 / 1080;
export function behindLayout(text: string, W: number): { str: string; x: number; w: number; size: number }[] {
  const parts = behindParts(text);
  const size = Math.min(0.435 * W, (W * (1 - EDGE * 2)) / (textWidth(text) * 1.04));
  const boxes = parts.map((str, i) => {
    const s = parts.length === 2 && i ? size * 0.84 : size;
    return { str, w: textWidth(str) * s, size: s };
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
export function placeBehind(text: string, bands: readonly (readonly number[])[], W: number, H: number, top: number, bottom: number, column?: { from: number; width: number }, logo?: readonly [number, number, number, number]): number | null {
  const parts = behindLayout(text, W);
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
  const add = (k: FxToken) => {
    for (const x of info(k.act).sfx ?? []) {
      const offset = x.at === 'end' ? k.end - k.start : 0;
      out.push({ frame: k.start + offset, role: x.role, gainDb: x.gainDb, label: `${info(k.act).name}「${k.text}」`, word: k.id, offset });
    }
  };
  // 人後大字在兩邊都有（還沒去背時字幕這邊補位），只配一次
  const back = new Set(plan.behind.map((b) => b.token.id));
  for (const p of plan.pages) p.rows.flat().filter((k) => !back.has(k.id)).forEach(add);
  plan.behind.forEach((b) => add(b.token));
  for (const c of plan.chips) {
    out.push({ frame: c.start, role: 'tap', gainDb: -5, label: `第 ${c.n} 點`, word: c.id, offset: 0 });
    out.push({ frame: c.land, role: 'swipe', gainDb: -13, label: `第 ${c.n} 點收到角落`, word: c.id, offset: c.land - c.start });
  }
  return out.sort((a, b) => a.frame - b.frame).filter((x, i, all) => !i || x.frame - all[i - 1]!.frame > fps * 0.1);
}
