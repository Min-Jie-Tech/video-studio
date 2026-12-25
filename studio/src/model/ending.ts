// 片尾：演法、品牌、這一支的話，三層分開（DESIGN.md 14.17）。
//   演法（ENDING_ACTS）做一次，每個品牌都能用；品牌（風格包的 ending:）選定後鎖住；這一支只換留言關鍵字和小字。
// 這裡是純資料和純函式；畫圖在 remotion/ending/engine.ts，讀檔、算圖在 server/ending.ts。
import type { ToneId } from './capfx.ts';
import { contrast, mix, push, vivid } from './color.ts';
import type { BrandCta } from './types.ts';

export type EndingFont = 'sans' | 'round' | 'serif' | 'hand';
export const ENDING_FONTS: readonly EndingFont[] = ['sans', 'round', 'serif', 'hand'];
/** 要分開檢查的字：logo、那句話、行動、小字、客人說的話 */
export type EndingPart = 'logo' | 'say' | 'ask' | 'sub' | 'lead';
export const PART_NAME: Record<EndingPart, string> = { logo: '片尾 logo', say: '片尾那句話', ask: '片尾行動', sub: '片尾小字', lead: '片尾客人的話' };

/** 片尾開始後第幾秒，logo、那句話、行動站定（之後就不動、看得完） */
export type EndingTimes = { logo: number; say: number; ask: number };
/** 音效：第幾秒、素材、音量；mark 是 logo 亮相那一下，品牌有自己的聲音（ending.sound）就換成它 */
export type EndingSfx = { at: number; src: string; gainDb: number; mark?: true
  /** 只放前面幾秒（沒寫就放完） */
  len?: number;
};

export interface EndingActInfo {
  name: string;
  feel: string;
  fit: string;
  font: EndingFont;
  at: EndingTimes;
  sfx: EndingSfx[];
  /** 要 logo 去背；mono：logo 變成單一顏色（蓋章、霓虹、燙金）；solid：logo 要有一塊面積；person：最後一格要有人 */
  needs: readonly ('alpha' | 'solid' | 'person')[];
  mono?: true;
  /** 適合哪些調性（字幕的調性同一套） */
  tones: readonly ToneId[];
}

/**
 * 音量上限：素材峰值都是 -6 dB，成片整體大約再加 6 dB；超過 -2（快門這種很尖的 -6）會撞到限幅，
 * AAC 壓縮後衝過頭，整支片被迫壓小（2026-12-25「人留下來」的快門發生過）。
 */
export const ENDING_SFX_MAX_DB = -2;
/** 表裡寫的是各音之間的高低；整體 +4 dB 才和片子裡其他音效一樣大聲（素材峰值都是 -6 dBFS） */
const oc = (at: number, name: string, db: number, mark?: true): EndingSfx => ({ at, src: `lib:sfx/oc/${name}.wav`, gainDb: db + 4, ...(mark && { mark }) });

export const ENDING_ACTS = {
  stay: {
    name: '人留下來', feel: '最後一格定住，人留著，背景換成品牌', fit: '真人口播', font: 'sans', needs: ['person'], tones: [],
    at: { logo: 1.05, say: 1.1, ask: 1.95 },
    sfx: [oc(0.02, 'shutter-01', -10), oc(0.2, 'whoosh-01', -8), oc(0.6, 'impact-02', -8, true), oc(0.66, 'whoosh-02', -11), oc(1.3, 'type-01', -8)],
  },
  stamp: {
    name: '蓋章', feel: '重重一下，有手感', fit: '職人、工程、食品', font: 'sans', needs: ['alpha'], mono: true, tones: ['craft', 'food'],
    at: { logo: 0.55, say: 1.7, ask: 2.1 },
    sfx: [oc(0, 'swipe-02', -10), oc(0.45, 'impact-01', -6, true), oc(1.08, 'type-01', -12), oc(1.98, 'impact-02', -6)],
  },
  shutter: {
    name: '開門營業', feel: '鐵捲門拉上去，燈亮了', fit: '店家、在地服務', font: 'sans', needs: [], tones: ['promo', 'food', 'craft'],
    at: { logo: 1.45, say: 2.2, ask: 2.75 },
    sfx: [oc(0.24, 'impact-02', -8), oc(0.45, 'riser-01', -9), oc(1.4, 'ding-01', -9, true), oc(1.78, 'pop-01', -7), oc(2.35, 'pop-02', -7)],
  },
  neon: {
    name: '霓虹招牌', feel: '閃兩下才亮，夜晚的味道', fit: '餐飲、夜間、娛樂', font: 'round', needs: ['alpha'], mono: true, tones: ['food', 'promo'],
    at: { logo: 0.75, say: 1.35, ask: 2 },
    sfx: [oc(0.35, 'glitch-01', -9), oc(0.6, 'ding-01', -10, true), oc(1, 'glitch-02', -11), oc(1.65, 'glitch-01', -11)],
  },
  fill: {
    name: '注滿', feel: '品牌色一路漲上來', fit: '飲料、水電、保養', font: 'sans', needs: ['alpha', 'solid'], tones: ['craft', 'food', 'beauty', 'medical'],
    at: { logo: 1.6, say: 2.05, ask: 3 },
    sfx: [oc(0, 'whoosh-02', -10), oc(0.32, 'riser-02', -10), oc(1.48, 'pop-01', -6, true), oc(2.12, 'pop-02', -7), oc(2.42, 'whoosh-03', -10)],
  },
  card: {
    name: '名片', feel: '慢慢翻過來，光掃過去', fit: '房產、顧問、專業服務', font: 'serif', needs: ['alpha'], mono: true, tones: ['realty', 'beauty', 'medical'],
    at: { logo: 1.25, say: 2.25, ask: 2.8 },
    sfx: [oc(0.3, 'swipe-01', -8), oc(1.25, 'ding-01', -10, true), oc(2.15, 'tap-01', -9)],
  },
  note: {
    name: '手帳', feel: '手寫、畫線、圈起來', fit: '教學、科普、親子', font: 'hand', needs: ['alpha'], tones: ['edu', 'medical'],
    at: { logo: 1.05, say: 2, ask: 2.45 },
    sfx: [oc(0, 'swipe-02', -9), oc(0.25, 'swipe-01', -8), oc(1.03, 'swipe-02', -8, true), oc(1.4, 'type-01', -13), oc(2.05, 'tap-03', -6), oc(2.5, 'swipe-01', -9)],
  },
  chat: {
    name: '對話', feel: '客人說一句，品牌回一句', fit: '軟體、客服、線上服務', font: 'sans', needs: [], tones: ['tech', 'medical', 'edu', 'promo'],
    at: { logo: 1.9, say: 2.2, ask: 2.65 },
    sfx: [oc(0.24, 'pop-01', -7), oc(0.4, 'type-01', -9), oc(1.45, 'notify-01', -7, true), oc(2.28, 'pop-02', -8), oc(3, 'tap-02', -6)],
  },
} as const satisfies Record<string, EndingActInfo>;

/** 八種共用的演法 */
export type EndingAct = keyof typeof ENDING_ACTS;
export const ENDING_ACT_IDS = Object.keys(ENDING_ACTS) as [EndingAct, ...EndingAct[]];
/** dot：OneClick 的「圓點點一下長出 O」（remotion/Brand.tsx，只給 OneClick）；own：風格包自己的 ending.js，只給那個品牌 */
export type EndingKind = EndingAct | 'dot' | 'own';
export const endingName = (act: EndingKind) => (act === 'dot' ? '圓點長出 O' : act === 'own' ? '品牌專屬' : ENDING_ACTS[act].name);
export const actInfo = (act: EndingAct): EndingActInfo => ENDING_ACTS[act];

/** 共用演法的規則（設計 三、四）；OneClick、客戶專屬的片尾是已經核准的長相，不套長度 */
/** 橫式（YouTube、投影片）的安全區：四邊留一點就好 */
export const WIDE_ZONE = { top: 0.05, bottom: 0.05, left: 0.04, right: 0.04 } as const;

export const ENDING_RULES = { seconds: [4, 6], logoVisible: 2.5, askHold: 1.5 } as const;

/** 品牌色：main 主色、ink 深色、accent 點綴（沒有就用主色） */
export interface EndingBrand {
  main: string;
  ink: string;
  accent: string;
}
export type EndingColors = Record<string, string>;

const [WHITE, BLACK] = ['#FFFFFF', '#000000'];
/** 對比要多少（WCAG）：這裡最小的字也有 32 px 粗體，算大字，3 就夠；調太深品牌色會變髒 */
const LARGE = 3;
const SMALL = 4.5;

/** 品牌色 → 這種演法每一處的顏色。字一定看得清楚：對比不夠就自動調深或調淺 */
export function actColors(act: EndingAct, b: EndingBrand): EndingColors {
  const dark = push(b.ink, BLACK, WHITE, 9);
  const button = push(b.main, BLACK, WHITE, LARGE);
  switch (act) {
    case 'stay':
      return { top: mix(dark, WHITE, 0.08), end: mix(dark, BLACK, 0.32), ring: b.accent, plate: WHITE, ink: dark, field: mix(WHITE, b.main, 0.08), soft: push(mix(dark, WHITE, 0.35), BLACK, WHITE, SMALL) };
    case 'stamp': {
      const [paper, cream] = ['#D8B98C', '#FBE9CF'];
      return { paper, print: push(b.ink, BLACK, paper, 5.5), seal: push(b.main, BLACK, cream, 3.6), cream };
    }
    case 'shutter':
      return { top: '#FFE9BE', end: '#F6C77B', wood: '#7A4A22', lit: '#FFFDF4', dim: '#D9CDB4', main: button, on: WHITE, onSoft: mix(WHITE, b.main, 0.1), pill: WHITE, ink: dark };
    case 'neon': {
      const wall = '#17141F';
      const [logo, frame] = [vivid(b.main), vivid(b.accent)];
      return { wall, logo, frame, core: mix(logo, WHITE, 0.86), off: '#4A3B48', say: push(mix(frame, WHITE, 0.62), WHITE, wall, 9), on: WHITE, floor: '#0B0910' };
    }
    case 'fill': {
      const bg = mix(WHITE, b.main, 0.09);
      const cta = push(b.accent, BLACK, WHITE, LARGE);
      return { bg, faint: mix(WHITE, b.main, 0.24), main: push(b.main, BLACK, bg, 3), ink: push(b.ink, BLACK, bg, 7), cta, ctaInk: cta, plate: WHITE, on: WHITE };
    }
    case 'card': {
      const front = mix(push(b.ink, BLACK, WHITE, 12), BLACK, 0.35);
      const foil = push(contrast(b.accent, front)! >= 3 ? b.accent : '#D9B46A', WHITE, front, 6);
      return { glow: mix(front, WHITE, 0.14), end: mix(front, BLACK, 0.45), front, back: '#E9E2D2', foil, say: '#F4ECD8', askInk: push(front, BLACK, foil, 6) };
    }
    case 'note': {
      const paper = '#FBF7EA';
      const sticky = contrast(b.accent, WHITE)! < 1.9 ? mix(b.accent, WHITE, 0.25) : mix(b.accent, WHITE, 0.68);
      return { paper, grid: mix(paper, b.main, 0.14), ink: push(b.ink, BLACK, sticky, 7), pen: push(b.main, BLACK, sticky, 3.2), sticky };
    }
    case 'chat':
      return { bg: mix(WHITE, b.main, 0.11), mine: button, on: WHITE, plate: WHITE, ink: dark, dot: mix(WHITE, dark, 0.35), blob: b.main };
  }
}

/** 字和它底下的顏色：[說明, 字, 底]。測試逐對檢查 */
export function textPairs(act: EndingAct, c: EndingColors): [string, string, string][] {
  const p = (name: string, fg: string, bg: string): [string, string, string] => [name, c[fg]!, c[bg]!];
  switch (act) {
    case 'stay': return [p('那句話', 'ink', 'plate'), p('行動', 'ink', 'field'), p('小字', 'soft', 'plate')];
    case 'stamp': return [p('那句話', 'print', 'paper'), p('行動', 'cream', 'seal')];
    case 'shutter': return [p('那句話', 'on', 'main'), p('行動', 'ink', 'pill')];
    case 'neon': return [p('那句話', 'say', 'wall'), p('行動', 'on', 'wall')];
    case 'fill': return [p('那句話', 'ink', 'bg'), p('行動（空的）', 'ctaInk', 'plate'), p('行動（滿了）', 'on', 'cta')];
    case 'card': return [p('那句話', 'say', 'glow'), p('行動', 'askInk', 'foil')];
    case 'note': return [p('那句話', 'ink', 'paper'), p('行動', 'ink', 'sticky')];
    case 'chat': return [p('客人', 'on', 'mine'), p('那句話', 'ink', 'plate'), p('行動', 'on', 'mine')];
  }
}

/** 行動：觀眾只做一件事。big 是主角（留言「…」，或 LINE 帳號），small 是下面的小字 */
export type EndingAsk = { big: string; small?: string; line?: true };

/**
 * 這支片的行動。句型要關鍵字時用專案的關鍵字；沒給關鍵字，品牌有 LINE 就改成加 LINE，沒有就先空著（missing）。
 * 專案只能換關鍵字和小字，不能整句換掉（每支片才會一樣）。
 */
export function resolveAsk(brand: { ask?: string; sub?: string; line?: string }, project: BrandCta | undefined): { ask?: EndingAsk; keyword?: string; missing?: true } {
  const keyword = project?.keyword?.trim() || undefined;
  const small = project?.sub?.trim() || brand.sub;
  const wants = brand.ask?.includes('{keyword}') ?? false;
  if (brand.ask && (!wants || keyword) && !(brand.line && !wants)) {
    return { ask: { big: keyword ? brand.ask.replaceAll('{keyword}', keyword) : brand.ask, ...(small && { small }) }, ...(keyword && { keyword }) };
  }
  if (brand.line) {
    const say = small ?? (wants ? undefined : brand.ask) ?? '加 LINE 找我們';
    return { ask: { big: brand.line, small: say, line: true }, ...(wants && { missing: true as const }) };
  }
  return wants ? { missing: true } : {};
}

/** logo 的形狀（server 量的） */
export interface LogoShape {
  /** 有透明背景 */
  alpha: boolean;
  /** 有顏色的地方佔外框多少（0–1）；有多少是夠粗、裝得下水的 */
  cover: number;
  solid: number;
  /** 寬 ÷ 高、寬幾像素 */
  ratio: number;
  width: number;
}

/** 這個 logo 能不能用這種演法；不行就說原因 */
export function actProblem(act: EndingAct, logo: LogoShape | null, person = true): string | null {
  const needs: readonly string[] = ENDING_ACTS[act].needs;
  if (!logo) return '沒有 logo 圖';
  if (needs.includes('alpha') && !logo.alpha) return 'logo 沒有去背，會看到一塊底色';
  if (needs.includes('solid') && logo.solid < 0.08) return 'logo 線條太細，裝不滿';
  if (needs.includes('person') && !person) return '最後一格沒有人';
  return null;
}

/** 行業對不上時先用的：放在哪一行都不奇怪的排前面（鐵捲門、霓虹給事務所用就怪了） */
const NEUTRAL: readonly EndingAct[] = ['chat', 'stamp', 'card', 'note'];

/** 新品牌挑三款：先看行業，再看 logo 形狀；真人口播的品牌把「人留下來」放第一個 */
export function pickEndings(o: { tone: ToneId; logo: LogoShape | null; person?: boolean }, n = 3): EndingAct[] {
  const score = (id: EndingAct) => {
    const a: EndingActInfo = ENDING_ACTS[id];
    const rank = a.tones.indexOf(o.tone);
    return (id === 'stay' ? (o.person ? 100 : -100) : 0) + (rank < 0 ? (NEUTRAL.includes(id) ? 10 - NEUTRAL.indexOf(id) : 0) : 40 - rank * 6) + (id === 'fill' && (o.logo?.solid ?? 0) > 0.1 ? 8 : 0);
  };
  return ENDING_ACT_IDS.filter((id) => (id !== 'stay' || o.person) && !actProblem(id, o.logo)).toSorted((a, b) => score(b) - score(a)).slice(0, n);
}

/** 每一樣字什麼時候站定（影格，從片尾開始算） */
export function endingParts(e: { act: EndingKind; at: EndingTimes; say?: string; ask?: EndingAsk; lead?: string }, fps: number): { part: EndingPart; at: number; text: string }[] {
  const f = (t: number) => Math.ceil(t * fps);
  return [
    { part: 'logo', at: f(e.at.logo), text: 'logo' },
    ...(e.lead && e.act === 'chat' ? [{ part: 'lead' as const, at: f(0.9), text: e.lead }] : []),
    ...(e.say ? [{ part: 'say' as const, at: f(e.at.say), text: e.say }] : []),
    ...(e.ask ? [{ part: 'ask' as const, at: f(e.at.ask), text: e.ask.big }] : []),
    ...(e.ask?.small ? [{ part: 'sub' as const, at: f(e.at.ask), text: e.ask.small }] : []),
  ];
}

/** 要放哪些音：品牌有自己的聲音就換掉 logo 亮相那一下 */
export function endingSounds(sfx: readonly EndingSfx[], own?: { src: string; gainDb: number }): EndingSfx[] {
  return sfx.map((x) => (x.mark && own ? { ...x, ...own } : x));
}
