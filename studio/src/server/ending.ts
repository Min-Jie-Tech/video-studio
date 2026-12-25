// 片尾的讀檔和算圖：風格包的 ending: → 合成要用的資料、指紋（選定後有沒有被改過）、logo 形狀、選三款、上鎖、品檢。
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { type Document, parseDocument } from 'yaml';
import { TONE_FONTS } from '../model/capfx.ts';
import {
  actColors, actInfo, actProblem, ENDING_ACT_IDS, ENDING_ACTS, ENDING_RULES, type EndingAct, type EndingFont, type EndingPart, endingName, endingSounds,
  type EndingSfx, type LogoShape, PART_NAME, resolveAsk,
} from '../model/ending.ts';
import { OpError } from '../model/ops.ts';
import type { SafeZone } from '../model/safezone.ts';
import type { BrandCta } from '../model/types.ts';
import type { AudioLayer, EndingProps, ShortProps } from '../remotion/props.ts';
import type { FontSpec } from '../remotion/fonts.ts';
import { cachedAsset } from './library.ts';
import { BRAND_DIR, PACKS_DIR, ROOT, STUDIO_DIR } from './paths.ts';
import { type Brand, type BrandEnding, loadBrand, packBrand } from './style.ts';

const run = promisify(execFile);
const sha = (v: string | Buffer) => createHash('sha1').update(v).digest('hex').slice(0, 10);
const fileHash = (f: string | undefined) => (f && existsSync(f) ? sha(readFileSync(f)) : null);

/** 只給 OneClick 用的片尾；別的品牌沒選片尾時不能跑出 OneClick 的 */
export const OWNER = 'OneClick';

/** 選定時記下的指紋：演法、logo、顏色、話、聲音有一樣不同就對不上 */
export function endingSeal(brand: Brand): string | null {
  const [e, kit] = [brand.ending, brand.kit];
  if (!e || !kit) return null;
  const logos = [fileHash(kit.logo.dark), fileHash(kit.logo.light)];
  if (e.act === 'dot') {
    const o = kit.outro; // OneClick 的幾個風格包長度、CTA 不同，固定的是 logo 動畫、顏色、slogan
    return sha(JSON.stringify([o.style, o.dot, o.ink, o.slogan, fileHash(o.logoParts)]));
  }
  const { act, seconds, say, ask, sub, line, lead, font, colors, sound, fallback, at, sfx } = e;
  return sha(JSON.stringify([act, seconds, say, ask, sub, line, lead, font, colors, sound, fallback, at, sfx, logos, fileHash(e.script)]));
}

export interface EndingInfo {
  act: string;
  name: string;
  seconds: number;
  say?: string;
  ask?: string;
  sub?: string;
  line?: string;
  locked?: string;
  /** 選定之後被改過 */
  changed: boolean;
  /** 每支片可以改的 */
  edits: ('keyword' | 'sub')[];
  problems: string[];
}

export function endingInfo(brand: Brand): EndingInfo | null {
  const [e, kit] = [brand.ending, brand.kit];
  if (!kit) return null;
  if (!e || (e.act === 'dot' && kit.name !== OWNER)) return { act: 'none', name: '還沒選', seconds: kit.outro.seconds, changed: false, edits: [], problems: [`${kit.name} 還沒選固定的片尾`] };
  const now = endingSeal(brand);
  const base = { act: e.act, name: e.name ?? endingName(e.act), ...(e.locked && { locked: e.locked }), changed: Boolean(e.seal && e.seal !== now), problems: [...e.problems] };
  if (e.act === 'dot') {
    const o = kit.outro;
    return { ...base, seconds: o.seconds, ...(o.slogan && { say: o.slogan }), ...(o.cta && { ask: o.cta.text, ...(o.cta.sub && { sub: o.cta.sub }) }), ...(o.line && { line: o.line.id }), edits: o.cta ? ['keyword', 'sub'] : [] };
  }
  if (!e.locked) base.problems.push('片尾還沒選定（ending.locked 沒有日期）');
  return {
    ...base,
    seconds: e.seconds,
    ...(e.say && { say: e.say }),
    ...(e.ask && { ask: e.ask }),
    ...(e.sub && { sub: e.sub }),
    ...(e.line && { line: e.line }),
    edits: [...(e.ask?.includes('{keyword}') ? (['keyword'] as const) : []), ...(e.act !== 'own' || e.sub ? (['sub'] as const) : [])],
  };
}

const FONT_DIR = join(STUDIO_DIR, 'remotion-public', 'fonts');
const FONT_FILE = new Map(Object.values(TONE_FONTS).flat().map((f) => [f!.name, f!]));
const FONT_NAME: Partial<Record<EndingFont, string>> = { round: '圓體', serif: '宋體', hand: '手寫' };

/** 專案附的開源字型有檔案才載入；沒有就用這台電腦的（換電腦會不一樣） */
function endingFonts(font: EndingFont, forPlayer: boolean): { fonts: FontSpec[]; lacking?: string } {
  const name = FONT_NAME[font];
  const f = name && FONT_FILE.get(name);
  if (!f) return { fonts: [] };
  if (!existsSync(join(FONT_DIR, f.file))) return { fonts: [], lacking: name };
  return { fonts: [{ family: f.family, file: f.file, weight: f.weight, ...(forPlayer && { src: `/fonts/${f.file}` }) }] };
}

export interface EndingBuild {
  ending: EndingProps;
  frames: number;
  sounds: EndingSfx[];
  /** 要處理的（品檢會擋） */
  issues: string[];
  /** 提醒：自動換了什麼、發布前要注意什麼 */
  notes: string[];
}

/** 這一支片的片尾：品牌固定的部分＋這支的關鍵字、小字。person 是最後一格的人（沒有人是 null，還沒算是 undefined） */
export function buildEnding(brand: Brand, cta: BrandCta | undefined, o: { fps: number; url: (file: string) => string | undefined; forPlayer?: boolean; person?: EndingProps['person'] | null }): EndingBuild | null {
  const [e, kit] = [brand.ending, brand.kit];
  if (!e || !kit || e.act === 'dot') return null;
  const issues = [...e.problems];
  const notes: string[] = [];
  const act: EndingAct | 'own' = e.act === 'stay' && o.person === null ? (e.fallback ?? 'card') : e.act;
  if (act !== e.act) notes.push(`最後一格沒有人，「${endingName(e.act)}」改用備用的「${endingName(act)}」`);
  const { ask, missing } = resolveAsk(e, cta);
  if (missing && ask) notes.push('這支片沒有留言關鍵字，行動改成加 LINE');
  if (missing && !ask) issues.push('這支片還沒填留言關鍵字，片尾沒有叫觀眾做什麼');
  if (cta?.text) notes.push('片尾的行動句是品牌固定的，這支片只能換關鍵字和小字（整句換掉的設定沒有作用）');
  const font = act !== e.act && act !== 'own' ? actInfo(act).font : e.font;
  const { fonts, lacking } = endingFonts(font, Boolean(o.forPlayer));
  if (lacking) notes.push(`片尾的${lacking}用的是這台電腦內建的字型，別台電腦會不一樣，發布前要換成開源字型`);
  const [dark, light] = [kit.logo.dark ?? kit.logo.light, kit.logo.light ?? kit.logo.dark].map((f) => (f ? o.url(f) : undefined));
  if (act !== 'own' && !(dark && light)) issues.push('片尾沒有 logo 圖（風格包的 brand_kit.logo）');
  const sounds = endingSounds(act === 'own' ? (e.sfx ?? []) : actInfo(act).sfx, e.sound);
  const lost = [...new Set(sounds.filter((x) => !cachedAsset(x.src.slice(4))).map((x) => x.src))];
  if (lost.length) issues.push(`片尾的音效不在素材庫：${lost.join('、')}`);
  return {
    ending: {
      act,
      font,
      colors: act === 'own' ? { ...e.colors } : actColors(act, e.colors),
      at: act === 'own' ? (e.at ?? { logo: 1.5, say: 2, ask: 3 }) : actInfo(act).at,
      ...(e.say && { say: e.say }),
      ...(ask && { ask }),
      ...(e.lead && { lead: e.lead }),
      ...(dark && light && { logo: { dark, light } }),
      ...(o.person && act === 'stay' && { person: o.person }),
      ...(fonts.length && { fonts }),
      ...(act === 'own' && e.script && existsSync(e.script) && { code: readFileSync(e.script, 'utf8') }),
    },
    frames: Math.round(e.seconds * o.fps),
    sounds,
    issues,
    notes,
  };
}

/** 片尾的音效，換成合成用的音軌 */
export function endingAudio(sounds: readonly EndingSfx[], from: number, frames: number, fps: number, base: string): AudioLayer[] {
  return sounds.flatMap((x, i) => {
    const asset = cachedAsset(x.src.slice(4));
    if (!asset) return [];
    const start = Math.max(0, from + Math.round(x.at * fps));
    const len = x.len ? Math.round(x.len * fps) : asset.durationMs ? Math.max(1, Math.ceil((asset.durationMs / 1000) * fps)) : frames;
    return [{ id: `ending-${i}`, start, end: Math.min(from + frames, start + len), src: `${base}/library/${x.src.slice(4).split('/').map(encodeURIComponent).join('/')}`, trimBefore: 0, loop: false, gainDb: x.gainDb, fadeIn: 0, fadeOut: 0, duck: false }];
  });
}

// ── logo 的形狀 ──

const shapes = new Map<string, LogoShape | null>();
/** 縮成 240 寬，數有顏色的地方佔多少、夠粗的地方佔多少 */
export async function logoShape(file: string | undefined): Promise<LogoShape | null> {
  if (!file || !existsSync(file)) return null;
  const key = `${file}|${statSync(file).mtimeMs}`;
  if (shapes.has(key)) return shapes.get(key)!;
  const { stdout: info } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]);
  const [width, height] = info.trim().split(',').map(Number) as [number, number];
  const w = 240;
  const h = Math.max(1, Math.round((w * height) / width));
  const { stdout } = (await run('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${w}:${h},format=rgba`, '-frames:v', '1', '-f', 'rawvideo', '-'], { encoding: 'buffer', maxBuffer: 1 << 26 } as never)) as unknown as { stdout: Buffer };
  const shape = measureShape((i) => stdout[i * 4 + 3]!, w, h, width);
  shapes.set(key, shape);
  return shape;
}

export function measureShape(alphaAt: (i: number) => number, w: number, h: number, width = w): LogoShape {
  const on = Array.from({ length: w * h }, (_, i) => alphaAt(i) > 128);
  const [xs, ys] = [on.flatMap((v, i) => (v ? [i % w] : [])), on.flatMap((v, i) => (v ? [Math.floor(i / w)] : []))];
  if (!xs.length) return { alpha: true, cover: 0, solid: 0, ratio: w / h, width };
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const area = (x1 - x0 + 1) * (y1 - y0 + 1);
  const r = Math.max(2, Math.round(Math.min(x1 - x0, y1 - y0) * 0.03));
  // 夠粗：四面八方 r 格以內都還在 logo 裡
  const thick = on.filter((v, i) => {
    const [x, y] = [i % w, Math.floor(i / w)];
    return v && x >= r && x < w - r && y >= r && y < h - r && [[-r, 0], [r, 0], [0, -r], [0, r], [-r, -r], [r, r], [-r, r], [r, -r]].every(([a, b]) => on[(y + b!) * w + x + a!]);
  }).length;
  return { alpha: xs.length < w * h * 0.995, cover: xs.length / area, solid: thick / area, ratio: (x1 - x0 + 1) / (y1 - y0 + 1), width };
}

/** 每一種演法這個品牌能不能用 */
export async function endingChoices(brand: Brand): Promise<{ act: EndingAct; name: string; feel: string; fit: string; problem?: string }[]> {
  const logo = await logoShape(brand.kit?.logo.dark ?? brand.kit?.logo.light);
  return ENDING_ACT_IDS.map((act) => {
    const { name, feel, fit } = ENDING_ACTS[act];
    const problem = actProblem(act, logo);
    return { act, name, feel, fit, ...(problem && { problem }) };
  });
}

// ── 選定（寫進風格包） ──

export interface EndingPick {
  act: EndingAct | 'own';
  say?: string;
  ask?: string;
  sub?: string;
  line?: string;
  lead?: string;
  font?: EndingFont;
  seconds?: number;
  sound?: string;
  fallback?: EndingAct;
}
const FIELDS = ['act', 'seconds', 'font', 'say', 'lead', 'ask', 'sub', 'line', 'sound', 'fallback'] as const;

/** 套用風格包時跟著進專案的檔案 */
export const PACK_SCRIPT = 'ending.js';

/** 選好的內容填進風格包（只動 ending: 和 project.brand.outro，其他註解照留）。回傳文件，還沒寫檔 */
function withPick(pack: string, pick: EndingPick, locked?: string): Document {
  const file = join(PACKS_DIR, pack, 'pack.yaml');
  const doc = parseDocument(readFileSync(file, 'utf8'));
  const old = (doc.toJS() as { ending?: Record<string, unknown> }).ending ?? {};
  const kept = old.act === pick.act ? old : Object.fromEntries(Object.entries(old).filter(([k]) => ['say', 'ask', 'sub', 'line', 'lead', 'seconds', 'colors'].includes(k)));
  // 建品牌時給過的 slogan、LINE 直接帶進來，不用再問一次
  const o = packBrand(pack).kit?.outro;
  const next: Record<string, unknown> = { ...(pick.act !== 'own' && { ...(o?.slogan || o?.subtitle ? { say: o.slogan || o.subtitle } : {}), ...(o?.line && { line: o.line.id }) }), ...kept };
  for (const k of FIELDS) if (pick[k] !== undefined) next[k] = pick[k];
  for (const k of FIELDS) if (next[k] === '' || next[k] === null) delete next[k];
  delete next.locked;
  delete next.seal;
  doc.set('ending', doc.createNode({ ...next, ...(locked && { locked }) }));
  if (locked) doc.setIn(['project', 'brand', 'outro'], true);
  return doc;
}

export async function lockEnding(pack: string, pick: EndingPick, today: string): Promise<string> {
  const file = join(PACKS_DIR, pack, 'pack.yaml');
  if (!/^[\w.-]+$/.test(pack) || !existsSync(file)) throw new OpError(`找不到風格包 ${pack}`);
  const before = packBrand(pack);
  if (before.kit?.name === OWNER) throw new OpError('OneClick 的片尾是固定的（圓點長出 O），不能在這裡換');
  if (pick.act !== 'own') {
    if (!ENDING_ACT_IDS.includes(pick.act)) throw new OpError(`沒有這種片尾：${String(pick.act)}。可用：${ENDING_ACT_IDS.join('、')}`);
    const logo = await logoShape(before.kit?.logo.dark ?? before.kit?.logo.light);
    const problem = actProblem(pick.act, logo);
    if (problem) throw new OpError(`「${ENDING_ACTS[pick.act].name}」這個品牌不能用：${problem}`);
  } else if (!existsSync(join(PACKS_DIR, pack, PACK_SCRIPT))) throw new OpError(`品牌專屬的片尾要先有 packs/${pack}/${PACK_SCRIPT}`);
  const text = readFileSync(file, 'utf8');
  const doc = withPick(pack, pick, today);
  writeFileSync(file, doc.toString({ lineWidth: 0 }));
  try {
    const brand = packBrand(pack);
    const bad = brand.ending!.problems;
    if (bad.length) throw new OpError(bad.join('；'));
    if (pick.act !== 'own' && !brand.ending!.say) throw new OpError('要有一句品牌固定的話（say），每支片都一樣');
    if (pick.act !== 'own' && !brand.ending!.ask && !brand.ending!.line) throw new OpError('要有一個行動：ask（例如 留言「{keyword}」）或 line（LINE 帳號）');
    doc.setIn(['ending', 'seal'], endingSeal(brand));
    writeFileSync(file, doc.toString({ lineWidth: 0 }));
    return `片尾選定：${endingName(brand.ending!.act)}（${today}），之後每支片都用這一款；已經套用過這個風格包的專案要重新套用才會換`;
  } catch (err) {
    writeFileSync(file, text); // 沒過就還原
    throw err;
  }
}

/** 還沒選定，先套上某個演法（預覽用；不寫檔） */
export function brandWith(brand: Brand, pick: EndingPick): Brand {
  const e = brand.ending;
  const info = pick.act === 'own' ? null : actInfo(pick.act);
  const kit = brand.kit;
  const line = pick.line ?? e?.line ?? kit?.outro.line?.id;
  const ask = pick.ask ?? e?.ask;
  const sub = pick.sub ?? e?.sub;
  const say = pick.say ?? e?.say ?? kit?.outro.slogan ?? kit?.outro.subtitle;
  const lead = pick.lead ?? e?.lead;
  return {
    ...brand,
    ending: {
      problems: [],
      colors: e?.colors ?? { main: kit?.colors.teal ?? '#12324A', ink: kit?.colors.navy ?? '#12324A', accent: kit?.colors.sky ?? '#BFE5EC' },
      act: pick.act,
      seconds: pick.seconds ?? 5,
      font: pick.font ?? info?.font ?? 'sans',
      ...(say && { say }),
      ...(ask && { ask }),
      ...(sub && { sub }),
      ...(line && { line }),
      ...(lead && { lead }),
      ...(pick.act === 'own' && e?.script && { script: e.script, ...(e.at && { at: e.at }), ...(e.sfx && { sfx: e.sfx }) }),
    },
  };
}

/** 只有片尾的一支片（預覽、選三款用） */
export function endingOnly(brand: Brand, cta: BrandCta | undefined, size: { width: number; height: number; fps: number }, blank: ShortProps, base: string, lead = 0, person?: EndingProps['person'] | null): { props: ShortProps; issues: string[]; notes: string[] } | null {
  const url = (f: string) => (f.startsWith(`${BRAND_DIR}/`) && existsSync(f) ? `${base}/brand-file/${relative(BRAND_DIR, f).split('/').map(encodeURIComponent).join('/')}` : undefined);
  const b = buildEnding(brand, cta, { fps: size.fps, url, ...(person !== undefined && { person }) });
  if (!b) return null;
  const kit = brand.kit!;
  return {
    issues: b.issues,
    notes: b.notes,
    props: {
      ...blank,
      ...size,
      look: { ...brand.captions.look, ...(kit.latinFont && { latin: { family: `Studio ${kit.latinFont.family}`, file: kit.latinFont.file } }) },
      durationInFrames: lead + b.frames,
      audio: endingAudio(b.sounds, lead, b.frames, size.fps, base),
      outro: { from: lead, frames: b.frames, title: kit.name, background: kit.outro.background, color: kit.outro.color, accent: kit.outro.accent, kind: 'act', ending: b.ending },
    },
  };
}

// ── 品檢 ──

/** 量到的範圍：某一樣字在站定那格、最後一格的外框（像素）和面積 */
export interface PartBox {
  part: EndingPart;
  text: string;
  /** 站定那格的面積、最後一格的面積（像素） */
  first: number;
  last: number;
  /** 最後一格的外框（畫面比例 x0、y0、x1、y1） */
  box: [number, number, number, number] | null;
}

/** 片尾的規則（設計 四）：看得到、看得完、在安全區裡 */
export function endingIssues(boxes: readonly PartBox[], o: NonNullable<ShortProps['outro']>, fps: number, zone: SafeZone, tall: boolean): string[] {
  const e = o.ending!;
  const seconds = o.frames / fps;
  const out: string[] = [];
  if (e.act !== 'own') {
    if (seconds < ENDING_RULES.seconds[0] || seconds > ENDING_RULES.seconds[1]) out.push(`片尾 ${seconds} 秒，要在 ${ENDING_RULES.seconds.join('–')} 秒`);
    if (seconds - e.at.logo < ENDING_RULES.logoVisible) out.push(`logo 只看得到 ${(seconds - e.at.logo).toFixed(1)} 秒，要 ${ENDING_RULES.logoVisible} 秒以上`);
    if (e.ask && seconds - e.at.ask < ENDING_RULES.askHold) out.push(`行動那句只停 ${(seconds - e.at.ask).toFixed(1)} 秒，要 ${ENDING_RULES.askHold} 秒以上`);
    if (!e.ask) out.push('片尾沒有叫觀眾做什麼（留言關鍵字沒填，也沒有 LINE）');
  }
  for (const b of boxes) {
    const name = `${PART_NAME[b.part]}「${b.text}」`;
    if (!b.box || !b.last) {
      if (e.act !== 'own') out.push(`${name} 沒有出現在畫面上`);
      continue;
    }
    if (e.act !== 'own' && b.first < b.last * 0.9) out.push(`${name} 該站定的時候還沒出現完（只有 ${Math.round((b.first / b.last) * 100)}%）`);
    const [x0, y0, x1, y1] = b.box;
    const side = tall && zone.column && y1 > zone.column.from ? Math.max(zone.right, zone.column.width) : zone.right;
    const eps = 0.003;
    const bad = [y0 < zone.top - eps && '上面', y1 > 1 - zone.bottom + eps && '下面', x0 < zone.left - eps && '左邊', x1 > 1 - side + eps && '右邊'].filter(Boolean);
    if (bad.length) out.push(`${name} 超出安全區（${bad.join('、')}）`);
  }
  return out;
}

/** 算出來的檔案放哪裡：studio/.cache/endings/<風格包>/ */
export const endingDir = (pack: string) => join(STUDIO_DIR, '.cache', 'endings', pack);
export function cleanEndings(dir: string) {
  if (existsSync(dir)) for (const f of readdirSync(dir)) rmSync(join(dir, f), { force: true, recursive: true });
}
export const fromRoot = (f: string) => relative(ROOT, f);
export { loadBrand, packBrand };
export type { BrandEnding };
