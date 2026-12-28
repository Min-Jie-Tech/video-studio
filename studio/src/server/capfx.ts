// 隨內容變化的字幕要的資料：顏色和質感（風格包）、每個字的音量、人後大字的去背遮罩。
// 音量、遮罩要先算好（音訊解碼、人像分割），算過就快取；還沒算好時照樣能預覽，好了編輯台會重新整理。
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { cutPerson, savedPerson } from '../../../kit/person.mjs';
import { timedPcm } from '../media/ffmpeg.ts';
import { DEFAULT_LIMITS, type FxColors, type FxLimits, type FxPlan, guessTone, HAND_FONT, isBright, placeBehind, planFx, TONE_ALERT, TONE_FONTS, TONES, type ToneId } from '../model/capfx.ts';
import type { CaptionPage, FxTrack } from '../model/captions.ts';
import { captionSettings } from '../model/captions.ts';
import type { SafeZone } from '../model/safezone.ts';
import type { Project, Transcript } from '../model/types.ts';
import type { FrameProps, ShortProps, VisualLayer } from '../remotion/props.ts';
import { ensureDir, projectDir, STUDIO_DIR } from './paths.ts';
import type { Brand } from './style.ts';

const HEX = /^#[0-9a-f]{6}$/i;
const hex = (...c: (string | undefined)[]) => c.find((x) => x !== undefined && HEX.test(x));

/** 背景是不是淺色（框式版型的框外；漸層看第一個顏色） */
function isLight(background: string): boolean {
  if (background === 'white') return true;
  const m = /#([0-9a-f]{6})/i.exec(background)?.[1];
  if (!m) return false;
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(m.slice(i, i + 2), 16)) as [number, number, number];
  return 0.299 * r + 0.587 * g + 0.114 * b > 150;
}

const FONT_DIR = join(STUDIO_DIR, 'remotion-public', 'fonts');

/** 主軌的影像（和 kit/person.mjs 用同一份：相對網址，才認得出剪輯沒變） */
type Track = Pick<ShortProps, 'fps' | 'width' | 'height'> & { video: { segments: { from: number; duration: number; src: string; trimBefore: number; playbackRate?: number }[] } };
const personDir = (id: string) => ensureDir(join(projectDir(id), 'work', 'person'));

export interface FxInput {
  p: Project;
  transcripts: readonly Transcript[];
  brand: Brand;
  pages: CaptionPage[];
  visuals: readonly VisualLayer[];
  frame: FrameProps | null;
  zone: SafeZone;
  /** 角落 logo 佔的範圍 [x, y, 寬, 高] */
  logo?: readonly [number, number, number, number];
  /** 示意動畫的時間：左上角的條列徽章讓開，字幕特效改簡單的 */
  staged?: readonly (readonly [number, number])[];
  captionY: number;
  track: Track;
  /** 網址開頭；編輯台是空的 */
  base: string;
  forPlayer: boolean;
  /** 自己匯入的字型：一段字多寬 */
  wide?: NonNullable<FxLimits['wide']>;
}

/** 這一支片的字幕演法：資料＋規則 → 每一頁怎麼排、怎麼演 */
export function buildFx(x: FxInput): { fx: FxTrack; plan: FxPlan } {
  const { p, brand, frame, zone } = x;
  const cs = captionSettings(p);
  const cfg = brand.captions.fx;
  const text = x.transcripts.map((t) => t.words.map((w) => w.text).join('')).join('');
  const tone: ToneId = cs.tone ?? cfg.tone ?? guessTone(text);
  const kit = brand.kit?.colors ?? {};
  const look = brand.captions.look;
  const colors: FxColors = {
    ink: hex(cfg.colors.ink, kit.navy, look.strokeColor)!,
    paper: hex(cfg.colors.paper) ?? '#FFFFFF',
    accent: hex(cfg.colors.accent, kit.sky, look.highlightColor) ?? '#FFD400',
    alert: hex(cfg.colors.alert, kit.alert) ?? TONE_ALERT[tone],
    ...((cfg.onLight ?? (frame ? isLight(frame.background) : (savedLight(p.id)?.bright ?? false))) && { onLight: true }),
  };
  // 平講的字比原本的字幕大一點（88/76），重點再往上放大
  const size = Math.round(look.size * (cs.scale ?? 1) * (88 / 76));
  // 框式版型的字幕在框下面，高度只有那麼多
  const room = frame ? (1 - zone.bottom) * p.height - (frame.y + frame.h) - 24 : Infinity;
  const maxHeight = Math.min(cfg.maxHeight ?? Infinity, room);
  const margin = Math.max(zone.left, zone.right, zone.column?.width ?? 0);
  // 左上角被佔住的時候條列徽章要讓開：上面的字卡、全螢幕插入畫面
  const busy = [...(x.staged ?? []), ...x.visuals
    .filter((v) => (v.kind === 'text' ? v.template !== 'subtitle' && (v.pos?.y ?? brand.textLook[v.template].y) < 0.34 : !v.box))
    .map((v) => [v.start, v.end] as const)];
  const plan = planFx(x.pages, {
    fps: p.fps,
    limits: { rows: cfg.rows ?? (maxHeight < size * 2.6 ? 1 : 2), capacity: ((1 - 2 * margin) * p.width) / size, ...(x.wide && { wide: x.wide }) },
    ...(cs.directed && { directed: true }),
    busy,
    ...(x.staged && { plain: x.staged }),
    loud: Object.assign({}, ...x.transcripts.map((t) => savedLoudness(p.id, t) ?? {})) as Record<string, number>,
  });
  const fonts = [...(TONE_FONTS[tone] ?? [])];
  if (plan.pages.some((g) => g.rows.flat().some((k) => k.act === 'quote' || k.act === 'mood')) && !fonts.some((f) => f.family === HAND_FONT.family)) fonts.push(HAND_FONT);
  const has = fonts.filter((f) => existsSync(join(FONT_DIR, f.file)));
  const lacking = fonts.filter((f) => !has.includes(f));
  if (lacking.length) plan.issues.push(`${lacking.map((f) => f.name).join('、')}用的是這台電腦內建的字型，別台電腦會不一樣，發布前要換成開源字型`);
  // 人後大字：量過人在哪裡、放得下才放到人後面，不然照一般大字放在字幕的位置
  const behind = plan.behind.map((b) => {
    if (!canCut(p, frame)) return b;
    const got = savedPerson(x.track, b.token.start, b.end - b.token.start, personDir(p.id));
    if (!got) return b;
    const y = got.bands ? placeBehind(b.token.text, got.bands, p.width, p.height, zone.top, 1 - zone.bottom, zone.column, x.logo, b.em) : null;
    if (y === null) {
      plan.issues.push(`「${b.token.text}」放在人後面會被擋住太多（或這段畫面沒有人、會壓到角落 logo），改成一般大字`);
      return b;
    }
    return { ...b, y, mask: { base: `${x.base}/person/${encodeURIComponent(p.id)}/${got.key}`, first: b.token.start, count: b.end - b.token.start } };
  });
  plan.behind = behind;
  return {
    plan,
    fx: {
      tone,
      colors,
      pages: plan.pages,
      chips: plan.chips,
      behind,
      size,
      ...(Number.isFinite(maxHeight) && { maxHeight: Math.round(maxHeight) }),
      ...(cfg.cursor === false && { cursor: false }),
      fonts: has.map(({ family, file, weight }) => ({ family, file, weight, ...(x.forPlayer && { src: `/fonts/${file}` }) })),
      issues: plan.issues,
    },
  };
}

export const toneName = (t: ToneId) => TONES[t].name;
export { DEFAULT_LIMITS };

/** 去背只支援全螢幕、填滿、不跟著人裁切的畫面 */
const canCut = (p: Project, frame: FrameProps | null) => !frame && p.settings.fit === 'fill' && p.settings.reframe !== 'track';

/** 還沒去背的人後大字：現在就做（一次一個，約十幾秒） */
export async function cutBehind(p: Project, track: Track, fx: Pick<FxTrack, 'behind'>, api: string, frames?: readonly number[]): Promise<number> {
  if (!canCut(p, null)) return 0;
  let n = 0;
  for (const b of fx.behind) {
    if (b.mask || (frames && !frames.some((f) => f >= b.token.start && f < b.end))) continue;
    const count = b.end - b.token.start;
    if (savedPerson(track, b.token.start, count, personDir(p.id))) continue;
    await cutPerson({ api, props: track, first: b.token.start, count, work: personDir(p.id) });
    n += 1;
  }
  return n;
}
/** 有沒有還沒去背的 */
export const needsCut = (p: Project, track: Track, fx: Pick<FxTrack, 'behind'>) =>
  canCut(p, null) && fx.behind.some((b) => !b.mask && !savedPerson(track, b.token.start, b.end - b.token.start, personDir(p.id)));

// ── 字幕底下的畫面有多亮 ──

/** 一個取樣：哪個檔案的第幾秒 */
export type Spot = { file: string; at: number };
interface Light {
  key: string;
  bright: boolean;
  values: number[];
}
const lightCache = new Map<string, Light>();
const lightFile = (id: string) => join(projectDir(id), 'work', 'captions-light.json');
/** 剪接改了會重量；重量之前先沿用上一次的 */
export function savedLight(id: string): Light | null {
  const file = lightFile(id);
  if (!lightCache.has(file) && existsSync(file)) lightCache.set(file, JSON.parse(readFileSync(file, 'utf8')) as Light);
  return lightCache.get(file) ?? null;
}
export const lightKey = (spots: readonly Spot[], y: number) => createHash('sha1').update(JSON.stringify([spots, y.toFixed(3)])).digest('hex').slice(0, 12);

/** 量字幕那一帶（中心高度 y、中間七成寬）平均有多亮 */
export async function measureLight(id: string, spots: readonly Spot[], y: number): Promise<void> {
  const one = (s: Spot) =>
    new Promise<number>((done, fail) =>
      execFile(
        'ffmpeg',
        ['-v', 'error', '-ss', s.at.toFixed(3), '-i', s.file, '-frames:v', '1', '-vf', `crop=iw*0.7:ih*0.12:iw*0.15:ih*${Math.min(0.88, Math.max(0, y - 0.06)).toFixed(4)},scale=8:4:flags=area,format=gray`, '-f', 'rawvideo', '-'],
        { encoding: 'buffer' },
        (err, out) => (err ? fail(err) : done(out.reduce((n, v) => n + v, 0) / Math.max(1, out.length) / 255)),
      ),
    );
  const values: number[] = [];
  for (let i = 0; i < spots.length; i += 4) values.push(...(await Promise.all(spots.slice(i, i + 4).map(one))));
  const light: Light = { key: lightKey(spots, y), bright: isBright(values), values: values.map((v) => Math.round(v * 100) / 100) };
  ensureDir(join(projectDir(id), 'work'));
  writeFileSync(lightFile(id), JSON.stringify(light));
  lightCache.set(lightFile(id), light);
}

// ── 每個字講得多大聲 ──

const loudCache = new Map<string, Record<string, number>>();
const loudFile = (id: string, t: Transcript) => join(ensureDir(join(projectDir(id), 'work', 'loud')), `${t.media}-${t.words.length}.json`);

export function savedLoudness(id: string, t: Transcript): Record<string, number> | null {
  const file = loudFile(id, t);
  const hit = loudCache.get(file);
  if (hit) return hit;
  if (!existsSync(file)) return null;
  const data = JSON.parse(readFileSync(file, 'utf8')) as Record<string, number>;
  loudCache.set(file, data);
  return data;
}

/** 每個字的音量和整段平均差幾個標準差（一段聲音只解碼一次） */
export async function measureLoudness(id: string, t: Transcript, source: string): Promise<void> {
  const RATE = 8000;
  const s = await timedPcm(source, RATE);
  const db = t.words.map((w) => {
    let sum = 0;
    const a = Math.floor(w.start * RATE);
    const b = Math.min(s.length, Math.max(a + 1, Math.ceil(w.end * RATE)));
    for (let i = a; i < b; i++) sum += s[i]! ** 2;
    return 10 * Math.log10(sum / Math.max(1, b - a) + 1);
  });
  const mean = db.reduce((n, v) => n + v, 0) / Math.max(1, db.length);
  const sd = Math.sqrt(db.reduce((n, v) => n + (v - mean) ** 2, 0) / Math.max(1, db.length)) || 1;
  const out = Object.fromEntries(t.words.map((w, i) => [w.id, Math.round(((db[i]! - mean) / sd) * 100) / 100]));
  writeFileSync(loudFile(id, t), JSON.stringify(out));
  loudCache.delete(loudFile(id, t));
}
