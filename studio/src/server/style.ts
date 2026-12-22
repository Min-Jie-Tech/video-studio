// 讀取 brand/ 裡的風格與詞彙表（每次都讀，改了檔案馬上生效）。
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parse } from 'yaml';
import { type CaptionRules, DEFAULT_RULES } from '../model/captions.ts';
import type { CaptionStyle } from '../model/types.ts';
import { DEFAULT_EFFECT_RULES, type EffectRules } from '../model/effects.ts';
import {
  type CaptionLook,
  DEFAULT_EFFECT_LOOK,
  DEFAULT_LOOK,
  DEFAULT_TEXT_LOOK,
  type EffectLook,
  type TextLook,
} from '../remotion/props.ts';
import { ANIM_IN, ANIM_LOOP, ANIM_OUT, type AnimIn, type AnimSpec } from '../model/anim.ts';
import { type Platform, PLATFORMS, type SafeZone, zoneFor } from '../model/safezone.ts';
import { EMPHASIS, type Emphasis, mergeTextStyles, type TextStyleSpec } from '../model/textstyle.ts';
import { BRAND_DIR, projectDir, ROOT } from './paths.ts';

export type { SafeZone } from '../model/safezone.ts';

export interface Brand {
  pacing: { maxGapMs?: number; padHeadMs?: number; padTailMs?: number; endHoldMs?: number; cutFadeMs?: number };
  fillers: string[];
  terms: string[];
  corrections: Record<string, string>;
  /** platform：要發的平台（一般貼文的介面遮擋）；customZone：style.yaml 手動寫的安全區（優先）；safeZone：依上面兩者算出來的 */
  shorts: { targetSeconds: [number, number]; maxSeconds: number; platform: Platform; customZone?: SafeZone; safeZone: SafeZone };
  /** textStyle：預設花字樣式；emphasis：強調字的強調方式；anim：每頁進場動畫 */
  captions: { style: CaptionStyle; rules: CaptionRules; look: CaptionLook; textStyle?: string; emphasis: Emphasis; anim?: AnimIn };
  /** popStyle：爆字預設的花字樣式 */
  effects: { jumpZoom: boolean; rules: EffectRules; look: EffectLook; maxPopsPer10s: number; popStyle?: string };
  audio: {
    loudnessLufs: number;
    truePeakDb: number;
    bgm: { gainDb: number; duckDb: number; rampMs: number; fadeInMs: number; fadeOutMs: number };
    sfxGainDb: number;
    voiceGainDb: number;
    /** 每種事件用的音效：role:xxx（素材庫同用途輪流挑）或 lib:…；gainDb 各事件的音量；gainJitterDb 非招牌音的隨機音量 */
    sfxAuto: { hook?: string; title?: string; pop?: string; tap?: string; gainDb: Partial<Record<'hook' | 'title' | 'pop' | 'tap', number>>; gainJitterDb: number; maxPerMinute: number };
    cleanVersion: boolean;
  };
  voice: { voice: string; rate: number };
  pronunciation: Record<string, string>;
  /** 組合技（brand 加上風格包的） */
  recipes: Record<string, Recipe>;
  /** 音效調色盤：組合技裡用 @palette.xxx 指向這裡，換風格包就換音效 */
  sfxPalette: Record<string, string[]>;
  /** 專案套用的風格包 */
  pack?: { name: string; description?: string; era?: string };
  textLook: TextLook;
  /** 花字樣式（內建加上 style.yaml、風格包的 text_styles） */
  textStyles: Record<string, TextStyleSpec>;
  /** 品牌：色票、英文字型、logo、框式背景、閃白顏色、浮水印、結尾卡（沒寫 brand_kit 就沒有） */
  kit?: BrandKit;
  /** 各字卡範本預設的花字樣式和動畫（text_templates.<範本>.text_style／anim） */
  textDefaults: Partial<Record<keyof TextLook, { style?: string; anim?: AnimSpec }>>;
}

export interface BrandKit {
  name: string;
  colors: Record<string, string>;
  /** 英文、數字用的字型（studio/remotion-public/fonts/ 裡的檔案） */
  latinFont?: { family: string; file: string };
  /** logo 檔（絕對路徑）：light 白色版放在影片上，dark 深色版放在亮色背景上；icon 是只有圖形的版本 */
  logo: { light?: string; dark?: string; iconLight?: string; iconDark?: string };
  /** 框式版型選「品牌色」背景時用（色碼或 linear-gradient） */
  frameBackground: string;
  /** 閃白轉場、卡點閃白的顏色 */
  flash?: string;
  watermark: { logo: 'icon' | 'full'; corner: 'top-left' | 'top-right'; size: number; opacity: number };
  outro: {
    seconds: number;
    title: string;
    subtitle?: string;
    background: string;
    color: string;
    accent: string;
    /** logo：logo 動畫＋slogan＋CTA；card：舊的結尾卡（logo 圖＋一句話＋追蹤按鈕） */
    style: 'logo' | 'card';
    /** logo 零件（brand/logo/parts/parts.json，絕對路徑） */
    logoParts?: string;
    /** 結尾卡背景的大圓圈和圓點（OneClick 的圖形）；別的品牌寫 false */
    shapes: boolean;
    /** logo 圓點、O 的顏色 */
    dot?: string;
    ink?: string;
    slogan?: string;
    /** 主 CTA 句型與小字（{keyword} 由每支片的專案設定填） */
    cta?: { text: string; sub?: string };
    /** 追蹤按鈕的字 */
    follow?: string;
    /** 第二個 CTA：加 LINE 官方帳號（說明文字、帳號） */
    line?: { label: string; id: string };
    /** 結尾的音效（素材庫 id，例如 lib:sfx/oc/sting-01.wav）：放在結尾第一格，和 logo 動畫一起；gainDb 音量 */
    sound?: { src: string; gainDb: number };
  };
}

function parseKit(raw: unknown): BrandKit | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const k = raw as Record<string, unknown>;
  const colors = Object.fromEntries(Object.entries((k.colors ?? {}) as Record<string, unknown>).filter(([, v]) => typeof v === 'string')) as Record<string, string>;
  const logo = (k.logo ?? {}) as Record<string, unknown>;
  const file = (v: unknown) => (typeof v === 'string' && v ? resolve(ROOT, v) : undefined);
  const font = (k.font_latin ?? null) as Record<string, unknown> | null;
  const wm = (k.watermark ?? {}) as Record<string, unknown>;
  const outro = (k.outro ?? {}) as Record<string, unknown>;
  const c = (name: string, fallback: string) => colors[name] ?? fallback;
  return {
    name: str(k.name, 'Brand'),
    colors,
    ...(font && typeof font.family === 'string' && typeof font.file === 'string' && { latinFont: { family: font.family, file: font.file } }),
    logo: { light: file(logo.light), dark: file(logo.dark), iconLight: file(logo.icon_light), iconDark: file(logo.icon_dark) },
    frameBackground: str(k.frame_background, c('cloud', '#F5F8F9')),
    ...(typeof k.flash === 'string' && { flash: k.flash }),
    watermark: {
      logo: wm.logo === 'full' ? 'full' : 'icon',
      corner: wm.corner === 'top-right' ? 'top-right' : 'top-left',
      size: numOrUndef(wm.size) ?? 0.08,
      opacity: numOrUndef(wm.opacity) ?? 0.9,
    },
    outro: {
      seconds: numOrUndef(outro.seconds) ?? 1.6,
      title: str(outro.title, `追蹤 ${str(k.name, '')}`.trim()),
      ...(typeof outro.subtitle === 'string' && { subtitle: outro.subtitle }),
      background: str(outro.background, c('frost', '#EAF1F2')),
      color: str(outro.color, c('navy', '#12324A')),
      accent: str(outro.accent, c('teal', '#007C8A')),
      style: outro.style === 'card' ? 'card' : outro.logo_parts ? 'logo' : 'card',
      ...(file(outro.logo_parts) && { logoParts: file(outro.logo_parts) }),
      shapes: outro.shapes !== false,
      ...(typeof outro.dot === 'string' && { dot: outro.dot }),
      ...(typeof outro.ink === 'string' && { ink: outro.ink }),
      ...(typeof outro.slogan === 'string' && { slogan: outro.slogan }),
      ...(() => {
        const cta = (outro.cta ?? null) as Record<string, unknown> | null;
        return cta && typeof cta.text === 'string' ? { cta: { text: cta.text, ...(typeof cta.sub === 'string' && { sub: cta.sub }) } } : {};
      })(),
      ...(typeof outro.follow === 'string' && { follow: outro.follow }),
      ...(() => {
        const line = (outro.line ?? null) as Record<string, unknown> | null;
        return line && typeof line.id === 'string' && line.id.trim()
          ? { line: { label: typeof line.label === 'string' ? line.label : '加入 LINE 官方帳號', id: line.id.trim() } }
          : {};
      })(),
      ...(typeof outro.sound === 'string' && outro.sound.startsWith('lib:') && { sound: { src: outro.sound, gainDb: numOrUndef(outro.sound_gain_db) ?? 0 } }),
    },
  };
}

/** style.yaml 的 anim：{ in, out, loop }，不認得的值略過 */
export function parseAnim(v: unknown): AnimSpec | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const a = v as Record<string, unknown>;
  const spec: AnimSpec = {
    ...(ANIM_IN.includes(a.in as AnimIn) && { in: a.in as AnimIn }),
    ...(ANIM_OUT.includes(a.out as AnimSpec['out'] & string) && { out: a.out as AnimSpec['out'] }),
    ...(ANIM_LOOP.includes(a.loop as AnimSpec['loop'] & string) && { loop: a.loop as AnimSpec['loop'] }),
  };
  return Object.keys(spec).length ? spec : undefined;
}

/** style.yaml 的 text_styles：底框的 pad_x、pad_y 換成 padX、padY */
function parseTextStyles(raw: unknown): Record<string, Partial<TextStyleSpec>> {
  if (!raw || typeof raw !== 'object') return {};
  return Object.fromEntries(
    Object.entries(raw as Record<string, Record<string, unknown>>).map(([id, v]) => {
      const spec = { ...v } as Record<string, unknown>;
      if (v?.highlight_text !== undefined) {
        spec.highlightText = v.highlight_text;
        delete spec.highlight_text;
      }
      const box = v?.box as Record<string, unknown> | undefined;
      if (box && typeof box === 'object') {
        spec.box = { radius: 0.2, padX: 0.35, padY: 0.12, ...box, ...(box.pad_x !== undefined && { padX: box.pad_x }), ...(box.pad_y !== undefined && { padY: box.pad_y }) };
      }
      return [id, spec as Partial<TextStyleSpec>];
    }),
  );
}

const STYLES: readonly CaptionStyle[] = ['word_pop', 'karaoke', 'static', 'bold'];
const str = (v: unknown, fallback: string) => (typeof v === 'string' && v ? v : fallback);


function readYamlAt(path: string, label: string): Record<string, unknown> {
  if (!existsSync(path)) return {};
  try {
    return (parse(readFileSync(path, 'utf8')) as Record<string, unknown>) ?? {};
  } catch (err) {
    throw new Error(`${label} 格式錯誤：${err instanceof Error ? err.message : String(err)}`);
  }
}

const readYaml = (file: string) => readYamlAt(join(BRAND_DIR, file), `brand/${file}`);

/** 深層合併：物件逐層合併，陣列與數值直接取代 */
export function deepMerge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(over)) {
    const b = out[k];
    out[k] =
      v && typeof v === 'object' && !Array.isArray(v) && b && typeof b === 'object' && !Array.isArray(b)
        ? deepMerge(b as Record<string, unknown>, v as Record<string, unknown>)
        : v;
  }
  return out;
}

/**
 * 專案要用的風格：brand/style.yaml ＋ 專案套用的風格包（套用時複製進專案的 pack.yaml）；
 * framed：專案是框式版型時，再疊上 `framed:` 區塊（字在版型的背景上、不在影片上，顏色要另外配）。
 * 最後把 @名稱 換成 brand_kit.colors 的色碼。
 */
export function styleFor(projectId?: string, opts: { framed?: boolean } = {}): Record<string, unknown> {
  const base = readYaml('style.yaml');
  const pack = projectId ? readYamlAt(join(projectDir(projectId), 'pack.yaml'), `專案 ${projectId} 的 pack.yaml`) : {};
  return composeStyle(base, pack, opts.framed);
}

/** style.yaml ＋ 風格包 →（框式版型時）疊上 framed 區塊 → 換掉色票引用 */
export function composeStyle(base: Record<string, unknown>, pack: Record<string, unknown>, framed = false): Record<string, unknown> {
  let style = deepMerge(base, pack);
  if (framed && style.framed && typeof style.framed === 'object') style = deepMerge(style, style.framed as Record<string, unknown>);
  return resolveColors(style);
}

/**
 * 色票引用：任何字串裡的 @名稱（例如 "@navy"、"linear-gradient(180deg, @sky, @cloud)"）換成 brand_kit.colors 的色碼。
 * 只換色票裡有的名稱（組合技的 @palette.xxx 不受影響）。
 */
export function resolveColors(style: Record<string, unknown>): Record<string, unknown> {
  const kit = (style.brand_kit ?? {}) as Record<string, unknown>;
  const colors = Object.fromEntries(
    Object.entries((kit.colors ?? {}) as Record<string, unknown>).filter(([, v]) => typeof v === 'string').map(([k, v]) => [k, v as string]),
  );
  if (!Object.keys(colors).length) return style;
  const sub = (v: unknown): unknown => {
    if (typeof v === 'string') return v.replace(/@([A-Za-z][\w-]*)(?![\w.-])/g, (m, name: string) => colors[name] ?? m);
    if (Array.isArray(v)) return v.map(sub);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, sub(x)]));
    return v;
  };
  return sub(style) as Record<string, unknown>;
}

export interface RecipeStep {
  pop?: { zoom?: boolean; text?: string } | true;
  highlight?: boolean;
  sfx?: string;
  title?: { template?: string; text?: string } | true;
  transition?: string;
}

export interface Recipe {
  description: string;
  steps: RecipeStep[];
}

const numOrUndef = (v: unknown) => (typeof v === 'number' ? v : undefined);

export function loadBrand(projectId?: string, opts: { framed?: boolean } = {}): Brand {
  return brandFrom(styleFor(projectId, opts), readYaml('glossary.yaml'));
}

/** 把 style.yaml（已疊上風格包）和詞彙表解析成程式用的設定 */
export function brandFrom(style: Record<string, unknown>, glossary: Record<string, unknown> = {}): Brand {
  const pacing = (style.pacing ?? {}) as Record<string, unknown>;
  const shorts = (style.shorts ?? {}) as Record<string, unknown>;
  const zone = (shorts.safe_zone ?? null) as Record<string, unknown> | null;
  const platform: Platform = PLATFORMS.some(([k]) => k === shorts.platform) ? (shorts.platform as Platform) : 'all';
  const col = (zone?.column ?? null) as Record<string, unknown> | null;
  const customZone: SafeZone | undefined =
    zone && numOrUndef(zone.top) !== undefined && numOrUndef(zone.bottom) !== undefined
      ? {
          top: numOrUndef(zone.top)!,
          bottom: numOrUndef(zone.bottom)!,
          left: numOrUndef(zone.left) ?? 0.04,
          right: numOrUndef(zone.right) ?? 0.04,
          ...(col && numOrUndef(col.from) !== undefined && numOrUndef(col.width) !== undefined && { column: { from: numOrUndef(col.from)!, width: numOrUndef(col.width)! } }),
        }
      : undefined;
  const safeZone = zoneFor(platform, customZone);
  const target = Array.isArray(shorts.target_seconds) ? shorts.target_seconds.map(Number) : [];
  const cap = (style.captions ?? {}) as Record<string, unknown>;
  const stroke = (cap.stroke ?? {}) as Record<string, unknown>;
  const highlight = (cap.highlight ?? {}) as Record<string, unknown>;
  // 文字左右邊界：右邊要避開按鈕欄（字幕通常在按鈕欄的高度）
  const safeLeft = safeZone.left;
  const safeRight = Math.max(safeZone.right, safeZone.column?.width ?? 0);
  const fx = (style.effects ?? {}) as Record<string, unknown>;
  const jz = (fx.jump_zoom ?? {}) as Record<string, unknown>;
  const pop = (fx.pop ?? {}) as Record<string, unknown>;
  const popStroke = (pop.stroke ?? {}) as Record<string, unknown>;
  const scales = Array.isArray(jz.scales) ? jz.scales.map(Number).filter((n) => n >= 1 && n <= 2) : [];
  const au = (style.audio ?? {}) as Record<string, unknown>;
  const sfxAuto = (au.sfx_auto ?? {}) as Record<string, unknown>;
  const voiceCfg = (style.voice ?? {}) as Record<string, unknown>;
  const bgm = (au.bgm ?? {}) as Record<string, unknown>;
  const tt = (style.text_templates ?? {}) as Record<string, Record<string, unknown>>;
  const tpl = <K extends keyof TextLook>(k: K): TextLook[K] => {
    const d = DEFAULT_TEXT_LOOK[k] as Record<string, unknown>;
    const v = tt[k] ?? {};
    return {
      ...d,
      size: numOrUndef(v.size) ?? d.size,
      y: numOrUndef(v.position_y) ?? d.y,
      color: str(v.color, d.color as string),
      highlight: str(v.highlight, d.highlight as string),
      ...('background' in d && { background: str(v.background, d.background as string) }),
    } as TextLook[K];
  };
  return {
    audio: {
      loudnessLufs: numOrUndef(au.loudness_lufs) ?? -14,
      truePeakDb: numOrUndef(au.true_peak_db) ?? -1,
      bgm: {
        gainDb: numOrUndef(bgm.gain_db) ?? -8,
        duckDb: numOrUndef(bgm.duck_db) ?? -14,
        rampMs: numOrUndef(bgm.ramp_ms) ?? 300,
        fadeInMs: numOrUndef(bgm.fade_in_ms) ?? 500,
        fadeOutMs: numOrUndef(bgm.fade_out_ms) ?? 1500,
      },
      sfxGainDb: numOrUndef(au.sfx_gain_db) ?? -4,
      voiceGainDb: numOrUndef(au.voice_gain_db) ?? 0,
      sfxAuto: {
        hook: typeof sfxAuto.hook === 'string' ? sfxAuto.hook : undefined,
        title: typeof sfxAuto.title === 'string' ? sfxAuto.title : undefined,
        pop: typeof sfxAuto.pop === 'string' ? sfxAuto.pop : undefined,
        tap: typeof sfxAuto.tap === 'string' ? sfxAuto.tap : undefined,
        gainDb: Object.fromEntries(
          Object.entries((sfxAuto.gain_db ?? {}) as Record<string, unknown>)
            .filter(([k, v]) => ['hook', 'title', 'pop', 'tap'].includes(k) && typeof v === 'number')
            .map(([k, v]) => [k, v as number]),
        ),
        gainJitterDb: numOrUndef(sfxAuto.gain_jitter_db) ?? 0,
        maxPerMinute: numOrUndef(sfxAuto.max_per_minute) ?? 6,
      },
      cleanVersion: au.clean_version !== false,
    },
    voice: { voice: str(voiceCfg.voice, 'Meijia'), rate: numOrUndef(voiceCfg.rate) ?? 190 },
    recipes: (style.recipes ?? {}) as Record<string, Recipe>,
    sfxPalette: Object.fromEntries(
      Object.entries((style.sfx_palette ?? {}) as Record<string, unknown>).map(([k, v]) => [k, (Array.isArray(v) ? v : [v]).map(String)]),
    ),
    ...(typeof style.pack === 'object' && style.pack !== null && { pack: style.pack as Brand['pack'] }),
    pronunciation: Object.fromEntries(
      Object.entries((glossary.pronunciation ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
    ),
    textLook: { hook: tpl('hook'), title: tpl('title'), label: tpl('label'), subtitle: tpl('subtitle'), headline: tpl('headline') },
    textStyles: mergeTextStyles(parseTextStyles(style.text_styles)),
    ...(parseKit(style.brand_kit) && { kit: parseKit(style.brand_kit) }),
    textDefaults: Object.fromEntries(
      (['hook', 'title', 'label', 'subtitle', 'headline'] as const).flatMap((k) => {
        const v = tt[k] ?? {};
        const style = typeof v.text_style === 'string' ? v.text_style : undefined;
        const anim = parseAnim(v.anim);
        return style || anim ? [[k, { ...(style && { style }), ...(anim && { anim }) }]] : [];
      }),
    ),
    effects: {
      jumpZoom: jz.enabled !== false,
      maxPopsPer10s: numOrUndef(pop.max_per_10s) ?? 1,
      ...(typeof pop.text_style === 'string' && { popStyle: pop.text_style }),
      rules: {
        zoomScales: scales.length === 2 ? [scales[0]!, scales[1]!] : DEFAULT_EFFECT_RULES.zoomScales,
        minClipMs: numOrUndef(jz.min_clip_ms) ?? DEFAULT_EFFECT_RULES.minClipMs,
        popMinMs: numOrUndef(pop.min_ms) ?? DEFAULT_EFFECT_RULES.popMinMs,
        popHoldMs: numOrUndef(pop.hold_ms) ?? DEFAULT_EFFECT_RULES.popHoldMs,
        punchAmount: numOrUndef(pop.punch) ?? DEFAULT_EFFECT_RULES.punchAmount,
      },
      look: {
        anchorY: numOrUndef(jz.anchor_y) ?? DEFAULT_EFFECT_LOOK.anchorY,
        popSize: numOrUndef(pop.size) ?? DEFAULT_EFFECT_LOOK.popSize,
        popY: numOrUndef(pop.position_y) ?? DEFAULT_EFFECT_LOOK.popY,
        popColor: str(pop.color, DEFAULT_EFFECT_LOOK.popColor),
        popStrokeColor: str(popStroke.color, DEFAULT_EFFECT_LOOK.popStrokeColor),
        popStrokeWidth: numOrUndef(popStroke.width) ?? DEFAULT_EFFECT_LOOK.popStrokeWidth,
      },
    },
    captions: {
      style: STYLES.includes(cap.style as CaptionStyle) ? (cap.style as CaptionStyle) : 'word_pop',
      ...(typeof cap.text_style === 'string' && { textStyle: cap.text_style }),
      emphasis: EMPHASIS.includes(highlight.emphasis as Emphasis) ? (highlight.emphasis as Emphasis) : 'color',
      ...(ANIM_IN.includes(cap.anim as AnimIn) && { anim: cap.anim as AnimIn }),
      rules: {
        maxChars: numOrUndef(cap.max_chars_per_line) ?? DEFAULT_RULES.maxChars,
        pauseBreakMs: numOrUndef(cap.pause_break_ms) ?? DEFAULT_RULES.pauseBreakMs,
        holdMs: numOrUndef(cap.hold_ms) ?? DEFAULT_RULES.holdMs,
      },
      look: {
        ...DEFAULT_LOOK,
        fontWeight: numOrUndef(cap.weight) ?? DEFAULT_LOOK.fontWeight,
        size: numOrUndef(cap.size) ?? DEFAULT_LOOK.size,
        color: str(cap.color, DEFAULT_LOOK.color),
        strokeColor: str(stroke.color, DEFAULT_LOOK.strokeColor),
        strokeWidth: numOrUndef(stroke.width) ?? DEFAULT_LOOK.strokeWidth,
        highlightColor: str(highlight.color, DEFAULT_LOOK.highlightColor),
        boxColor: str(cap.box_color, DEFAULT_LOOK.boxColor),
        positionY: numOrUndef(cap.position_y) ?? DEFAULT_LOOK.positionY,
        safeLeft,
        safeRight,
      },
    },
    shorts: {
      targetSeconds: [target[0] ?? 20, target[1] ?? 45],
      maxSeconds: numOrUndef(shorts.max_seconds) ?? 60,
      platform,
      ...(customZone && { customZone }),
      safeZone,
    },
    pacing: {
      maxGapMs: numOrUndef(pacing.max_gap_ms),
      padHeadMs: numOrUndef(pacing.pad_head_ms),
      padTailMs: numOrUndef(pacing.pad_tail_ms),
      endHoldMs: numOrUndef(pacing.end_hold_ms),
      cutFadeMs: numOrUndef(pacing.cut_fade_ms),
    },
    fillers: Array.isArray(pacing.fillers) ? pacing.fillers.map(String) : [],
    terms: Array.isArray(glossary.terms) ? glossary.terms.map(String) : [],
    corrections: Object.fromEntries(
      Object.entries((glossary.corrections ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
    ),
  };
}
