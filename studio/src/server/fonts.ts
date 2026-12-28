// 使用者匯入的字型：檢查、量字寬、存在這台電腦（library/fonts/，不進 GitHub）、給編輯台和輸出讀。
// 每款一個資料夾：字體檔＋font.json（名稱、有哪些字、量出來的寬度、授權）。ID 是內容的雜湊，同一個檔案匯入兩次是同一款。
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { basename, join } from 'node:path';
import { brotliDecompressSync, inflateSync } from 'node:zlib';
import { parse, parseDocument } from 'yaml';
import { captionSettings, textWidth } from '../model/captions.ts';
import { applyOp } from '../model/dispatch.ts';
import { extractFace, FontError, type FontInfo, fontFaces, fontKind, fontName, readFont, rangeSize, type Unpack, without } from '../model/fontfile.ts';
import { OpError } from '../model/ops.ts';
import {
  adjustOf, BUILTIN, commonChars, DRAW_ROLES, type DrawRole, evenLine, FONT_ID, FONT_ROLE_NAMES, FONT_ROLES, parsePick, type FontData, type FontMetrics, type FontPick, type FontRole, hasChar, lacks, LATIN, NOTO, type OwnFont, type OwnFonts, padFor, rangeCss, scaled, widthsOf,
} from '../model/ownfont.ts';
import type { Author } from '../model/types.ts';
import { BASE_URL, LIBRARY_DIR, PACKS_DIR, projectDir } from './paths.ts';
import { measureFont } from './remotion.ts';
import { loadBrand } from './style.ts';
import type { Studio } from './studio.ts';

/** 測試時可以換到別的資料夾 */
export const FONTS_DIR = process.env.STUDIO_FONTS_DIR ?? join(LIBRARY_DIR, 'fonts');
export const MAX_FONT_BYTES = 60 * 1024 * 1024;
const unpack: Unpack = { zlib: (b) => inflateSync(b), brotli: (b) => brotliDecompressSync(b) };

export interface FontRecord extends FontInfo {
  id: string;
  /** 檔案內容的雜湊；放在網址裡，換了內容就一定會重畫 */
  hash: string;
  file: string;
  /** 使用者給的檔名 */
  source: string;
  importedAt: string;
  metrics: FontMetrics;
  /** 使用者確認有權用在商業影片；沒有就只能做預覽 */
  license?: { by: Author; at: string; note?: string };
}

// ── 給瀏覽器讀 ──

let host: string | null = null;
/** 字體檔在哪裡：這台電腦，或使用者的手機（中繼服務只有名稱和寬度，沒有檔案） */
let home: 'desk' | 'phone' = 'desk';
/** 字體檔由編輯台的服務提供。沒有開服務的地方（單元測試）就不用自己的字型，用內建的 */
export const serveFonts = (base: string | null = BASE_URL) => {
  host = base;
  home = 'desk';
};
/** 手機剪片的中繼服務：排版要的寬度在這裡，畫的時候由 App 讀手機上的字體檔 */
export const phoneFonts = () => {
  host = 'phone:';
  home = 'phone';
};

const dirOf = (id: string) => join(FONTS_DIR, id);
const urlOf = (r: Pick<FontRecord, 'id' | 'hash' | 'file'>) => `/font-file/${r.id}/${r.hash}/${r.file}`;
const MIME: Record<string, string> = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };

/** 是字體檔的網址就處理掉。輸出時的網頁在另一個連接埠，要允許跨來源；只開放這台電腦自己的網頁 */
export function sendFont(req: IncomingMessage, res: ServerResponse, path: string): boolean {
  const m = /^\/font-file\/(f-[0-9a-f]{8})\/[0-9a-f]+\/(font\.(ttf|otf|woff2?))$/.exec(path);
  if (!m || req.method !== 'GET') return false;
  const file = join(dirOf(m[1]!), m[2]!);
  const origin = req.headers.origin;
  const local = !origin || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  if (!local || !existsSync(file)) {
    res.writeHead(local ? 404 : 403).end();
    return true;
  }
  res.writeHead(200, { 'content-type': MIME[m[3]!]!, 'content-length': statSync(file).size, 'cache-control': 'private, max-age=31536000, immutable', vary: 'origin', ...(origin && { 'access-control-allow-origin': origin }) });
  createReadStream(file).pipe(res);
  return true;
}

// ── 匯入 ──

const cache = new Map<string, FontRecord>();
export function getFont(id: string): FontRecord | undefined {
  if (!FONT_ID.test(id)) return undefined;
  const file = join(dirOf(id), 'font.json');
  if (!existsSync(file)) {
    cache.delete(id);
    return undefined;
  }
  if (!cache.has(id)) cache.set(id, JSON.parse(readFileSync(file, 'utf8')) as FontRecord);
  return cache.get(id);
}
function save(r: FontRecord) {
  writeFileSync(join(dirOf(r.id), 'font.json'), JSON.stringify(r));
  cache.set(r.id, r);
}
const need = (id: string): FontRecord => {
  const r = getFont(id);
  if (!r) throw new OpError(`這台電腦沒有字型 ${id}，先匯入字體檔`);
  return r;
};
export const listFonts = (): FontRecord[] =>
  existsSync(FONTS_DIR) ? readdirSync(FONTS_DIR).flatMap((id) => getFont(id) ?? []).sort((a, b) => b.importedAt.localeCompare(a.importedAt)) : [];

export { fontName };

export type ImportResult = { font: FontRecord } | { choose: { face: number; name: string }[] };

/** 檢查字體檔、量每個字多寬、存起來。合集（TTC）有好幾款時先回清單讓使用者選 */
export async function importFont(input: Uint8Array, source: string, face?: number): Promise<ImportResult> {
  if (input.length > MAX_FONT_BYTES) throw new OpError(`字體檔最大 ${MAX_FONT_BYTES / 1024 / 1024} MB，這個有 ${Math.round(input.length / 1024 / 1024)} MB`);
  let info: FontInfo;
  let bytes = input;
  try {
    const faces = fontKind(input) === 'ttc' ? fontFaces(input, unpack) : [];
    if (faces.length > 1 && face === undefined) return { choose: faces.map((f, i) => ({ face: i, name: fontName(f) })) };
    if (faces.length) bytes = extractFace(input, face ?? 0);
    info = readFont(bytes, unpack);
  } catch (err) {
    if (err instanceof FontError) throw new OpError(err.message);
    throw err;
  }
  if (!host || home === 'phone') throw new OpError('Studio 服務沒有開，不能匯入字型');
  const hash = createHash('sha1').update(bytes).digest('hex').slice(0, 16);
  const id = `f-${hash.slice(0, 8)}`;
  const known = getFont(id);
  if (known) return { font: known };
  const file = `font.${info.kind}`;
  mkdirSync(dirOf(id), { recursive: true });
  try {
    writeFileSync(join(dirOf(id), file), bytes);
    const got = await measureFont({ src: `${host}${urlOf({ id, hash, file })}`, cover: info.cover, weights: info.weights[0] < info.weights[1] ? [400, 900] : [400] });
    if (!got.metrics) throw new OpError(`瀏覽器打不開這款字型，不能用在影片：${got.error ?? ''}`);
    const drawn = rangeSize(info.cover) - [...got.metrics.blank].length;
    if (drawn < 10) throw new OpError('這款字型幾乎沒有字畫得出來，不能用');
    const record: FontRecord = { id, hash, file, source: basename(source), importedAt: new Date().toISOString(), ...info, metrics: got.metrics };
    save(record);
    return { font: record };
  } catch (err) {
    rmSync(dirOf(id), { recursive: true, force: true });
    throw err;
  }
}

/** 手機量好的一款字型：只有名稱、有哪些字、寬度，沒有字體檔。欄位不對就不收 */
export function keepRecord(id: string, x: unknown): FontRecord {
  const r = (x ?? {}) as Partial<FontRecord>;
  const text = (v: unknown, most: number) => typeof v === 'string' && v.length <= most;
  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const m = (r.metrics ?? {}) as Partial<FontMetrics>;
  const good =
    FONT_ID.test(id) && typeof r.hash === 'string' && /^[0-9a-f]{16}$/.test(r.hash) && id === `f-${r.hash.slice(0, 8)}` && (r.kind === 'ttf' || r.kind === 'otf') &&
    text(r.family, 200) && text(r.style, 200) && text(r.source, 300) &&
    Array.isArray(r.weights) && r.weights.length === 2 && r.weights.every(num) &&
    Array.isArray(r.cover) && r.cover.length > 0 && r.cover.length < 70_000 && r.cover.every((c) => Array.isArray(c) && c.length === 2 && c.every((v) => Number.isInteger(v) && v >= 0 && v <= 0x10ffff) && c[0]! <= c[1]!) &&
    [m.cjk, m.mid, m.up, m.down].every(num) && text(m.blank, 200_000) &&
    m.odd !== null && typeof m.odd === 'object' && Object.entries(m.odd).every(([ch, v]) => ch.length <= 2 && Array.isArray(v) && v.length === 3 && v.every(num));
  if (!good) throw new OpError('字型的資料不完整，重新匯入一次');
  const { hash, kind, family, style, weights, cover, source } = r as FontRecord;
  const { cjk, mid, up, down, odd, blank } = r.metrics as FontMetrics;
  const record: FontRecord = { id, hash, file: `font.${kind}`, source: basename(source), importedAt: new Date().toISOString(), kind, family, style, weights, cover, restricted: r.restricted === true, metrics: { cjk, mid, up, down, odd, blank } };
  mkdirSync(dirOf(id), { recursive: true });
  save(record);
  return record;
}
/** 手機上已經沒有的字型：只有紀錄，刪掉就好（同一個檔案再匯入一次就會回來） */
export function dropRecord(id: string) {
  if (home !== 'phone' || !getFont(id)) return;
  rmSync(dirOf(id), { recursive: true, force: true });
  cache.delete(id);
}

/** 使用者確認有沒有權利用在商業影片 */
export function setFontLicense(id: string, ok: boolean, by: Author, note?: string): FontRecord {
  const { license: _old, ...r } = need(id);
  const next: FontRecord = ok ? { ...r, license: { by, at: new Date().toISOString(), ...(note && { note }) } } : r;
  save(next);
  return next;
}
/** 從清單拿掉：搬到 .trash，還找得回來 */
export function removeFont(studio: Studio, id: string): string {
  const r = need(id);
  // 還有人在用就不移除：不然以後打開那支片，字型會不見
  const packs = existsSync(PACKS_DIR) ? readdirSync(PACKS_DIR).filter((d) => existsSync(join(PACKS_DIR, d, 'pack.yaml')) && readFileSync(join(PACKS_DIR, d, 'pack.yaml'), 'utf8').includes(id)) : [];
  const users = [...studio.store.list().filter((p) => Object.values(studio.fontPicks(p)).includes(id)).map((p) => `「${p.name}」`), ...packs.map((d) => `品牌「${packName(d)}」`)];
  if (users.length) throw new OpError(`「${fontName(r)}」還有人在用：${users.slice(0, 5).join('、')}${users.length > 5 ? ` 等 ${users.length} 個` : ''}。先換掉才能移除`);
  mkdirSync(join(FONTS_DIR, '.trash'), { recursive: true });
  renameSync(dirOf(id), join(FONTS_DIR, '.trash', `${id}-${Date.now()}`));
  cache.delete(id);
  return `已移除「${fontName(r)}」（檔案搬到 library/fonts/.trash，還找得回來）`;
}

// ── 用在影片上 ──

/** 專案選的優先，沒選的用風格包的；選「內建」就都不用 */
export function pickFonts(project: FontPick | undefined, pack: FontPick | undefined): FontPick {
  const out: FontPick = {};
  for (const role of FONT_ROLES) {
    const id = project?.[role] ?? pack?.[role];
    if (id && id !== BUILTIN) out[role] = id;
  }
  return out;
}
/** 大字（開頭大字、字卡、爆字）用哪一款：沒有另外選就跟重點字、主字幕，整支片看起來才是同一個品牌 */
export function pickTitle(project: FontPick | undefined, pack: FontPick | undefined): Pick<FontPick, 'main' | 'latin'> {
  const all = pickFonts(project, pack);
  const main = (project?.title ?? pack?.title) === BUILTIN ? undefined : (all.title ?? all.key ?? all.main);
  return { ...(main && { main }), ...(all.latin && { latin: all.latin }) };
}

export interface OwnUse {
  own: OwnFonts;
  /** 一段字多寬（em）；spare 是缺字時照內建字型算 */
  em: (text: string, role: 'main' | 'key' | 'hand', spare?: (ch: string) => number) => number;
}

const fitted = new Map<string, { data: FontData; adjust: number }>();
function fit(r: FontRecord, latin: boolean) {
  const key = `${r.id}${latin}`;
  if (!fitted.has(key)) {
    const adjust = adjustOf(r.metrics, latin);
    fitted.set(key, { data: scaled(r, adjust), adjust });
  }
  return fitted.get(key)!;
}

/** 這支片用的字型 → 畫面和排版要的資料。chars 是這支片字幕用到的字；沒有自己的字型就回 null */
export function ownFonts(picks: Omit<FontPick, 'title'>, chars: string, forPlayer: boolean): OwnUse | null {
  if (!host) return null;
  const at = Object.fromEntries(DRAW_ROLES.flatMap((role) => {
    const r = picks[role] && getFont(picks[role]);
    return r ? [[role, r]] : [];
  })) as Partial<Record<DrawRole, FontRecord>>;
  // 重點字和主字幕同一款就不用載兩次
  if (at.key && at.key.id === at.main?.id) delete at.key;
  if (!Object.keys(at).length) return null;
  const used = [...new Set([...commonChars(), ...chars, ...'0123456789'])];
  const data = Object.fromEntries(DRAW_ROLES.flatMap((role) => (at[role] ? [[role, fit(at[role], role === 'latin').data]] : []))) as Partial<Record<DrawRole, FontData>>;
  const mid = data.main?.metrics.mid ?? NOTO.mid;
  const own: OwnFonts = {};
  for (const role of DRAW_ROLES) {
    const r = at[role];
    if (!r) continue;
    const { adjust } = fit(r, role === 'latin');
    const d = data[role]!;
    const only = without(role === 'latin' ? LATIN : [[0, 0x10ffff]], [...d.metrics.blank].map((ch) => ch.codePointAt(0)!));
    const font: OwnFont = {
      family: '',
      src: `${forPlayer ? '' : host}${urlOf(r)}`,
      mid: Math.round((role === 'latin' ? mid : d.metrics.mid) * 1000) / 1000,
      pad: padFor(d, role === 'latin' ? used.filter((ch) => /[A-Za-z0-9]/.test(ch)) : used),
      ...(adjust < 1 && { adjust }),
      line: evenLine(role === 'hand' ? d.metrics.mid : mid, adjust),
      ...((role === 'latin' || d.metrics.blank) && { range: rangeCss(only) }),
    };
    // 名字帶著設定：同一款字型在編輯台換了用法，瀏覽器才會重新載入
    font.family = `Own ${createHash('sha1').update(JSON.stringify([r.id, font.line, font.adjust, font.range])).digest('hex').slice(0, 8)}`;
    own[role] = font;
  }
  const em: OwnUse['em'] = (text, role, spare = textWidth) => {
    const latin = role === 'hand' ? undefined : data.latin;
    const f = role === 'key' ? (data.key ?? data.main) : data[role];
    if (!f && !latin) return [...text].reduce((n, ch) => n + spare(ch), 0);
    const font = role === 'key' ? (own.key ?? own.main) : own[role];
    return Math.round(widthsOf(f, Math.max(font?.pad ?? 0, latin ? own.latin!.pad : 0), spare, latin).em(text) * 1000) / 1000;
  };
  return { own, em };
}

/** 這支片選的字型有什麼問題：這台電腦沒有、還沒確認授權 */
export function fontProblems(ids: Iterable<string>): { missing: string[]; unlicensed: string[] } {
  const missing: string[] = [];
  const unlicensed: string[] = [];
  for (const id of new Set(ids)) {
    const r = getFont(id);
    const phone = home === 'phone';
    if (!r) missing.push(phone ? `品牌指定的字型，這支手機還沒有（${id}）：先用內建的字型。請使用者在 App「設定」的「字型」匯入同一個字體檔，就會換過去` : `字型 ${id}：這台電腦沒有這個字體檔，先用內建的字型；重新匯入同一個檔案就會恢復`);
    else if (!r.license) unlicensed.push(`字型「${fontName(r)}」：還沒確認可以用在商業影片，在${phone ? ' App「設定」的「字型」點它' : '編輯台「字幕」的「字型」'}打勾才能輸出成品`);
  }
  return { missing, unlicensed };
}

/** 編輯台、Claude 看的一款字型 */
export interface FontView {
  id: string;
  name: string;
  file: string;
  url: string;
  weights: string;
  licensed: boolean;
  restricted: boolean;
  /** 這支片（字幕、大字、字卡、爆字）缺哪些字（用思源黑體補） */
  lacksHere: string[];
  /** 常用字 5,401 個缺幾個、前幾個是什麼 */
  lacksCommon: number;
  lacksSample: string;
  /** 中文字多寬（1＝和內建的一樣） */
  wide: number;
  tips: string[];
}
export function viewFont(r: FontRecord, chars: string): FontView {
  const here = lacks(r, chars);
  const common = lacks(r, commonChars());
  const han = commonChars().some((ch) => hasChar(r, ch));
  const [a, z] = r.weights;
  const shown = new Set(chars.replace(/\s/g, '')).size;
  return {
    id: r.id,
    name: fontName(r),
    file: r.source,
    url: urlOf(r),
    weights: a < z ? `粗細 ${a}–${z} 都可以` : '只有一種粗細',
    licensed: Boolean(r.license),
    restricted: r.restricted,
    lacksHere: here,
    lacksCommon: common.length,
    lacksSample: common.slice(0, 12).join(''),
    wide: r.metrics.cjk,
    tips: [
      ...(!han ? ['這款沒有中文字，適合放在「英文、數字」'] : []),
      ...(han && here.length > Math.max(3, shown * 0.05) ? [`這支片缺 ${here.length} 個字，混著兩種字型會很明顯，建議換一款`] : []),
      ...(a === z && z < 600 ? ['只有細的一種，不會硬加粗；背景很花時字會比較不清楚'] : []),
      ...(r.restricted ? ['字體檔自己標示「不准嵌入」，用在發布的影片前請再確認授權'] : []),
    ],
  };
}

// ── 存進品牌 ──

/** 會上 GitHub 的風格包（.gitignore 的白名單）：字體檔只在這台電腦，不能寫進去 */
const SHARED_PACK = /^(oneclick-.*|framed-talk|2026-q4-kinetic)$/;

const writeFonts = (file: string, fonts: FontPick) => {
  const doc = parseDocument(readFileSync(file, 'utf8'));
  if (Object.keys(fonts).length) doc.set('fonts', doc.createNode(fonts));
  else doc.delete('fonts');
  writeFileSync(file, doc.toString({ lineWidth: 0 }));
};
/** 風格包現在的固定字型（專案裡的是套用那時候的副本） */
const packFonts = (pack: string): FontPick => parsePick((parse(readFileSync(join(PACKS_DIR, pack, 'pack.yaml'), 'utf8')) as { fonts?: unknown } | null)?.fonts);
/** 這支片換成品牌現在的固定字型：只動字型，風格包其他地方還是套用那時候的 */
export async function followBrandFonts(studio: Studio, id: string, summary = '換成品牌現在的固定字型'): Promise<string> {
  const pack = packOf(id);
  const copy = join(projectDir(id), 'pack.yaml');
  if (!pack || !existsSync(copy)) throw new OpError('這支片沒有套風格包');
  await studio.store.meta(id, 'pack', summary, () => writeFonts(copy, packFonts(pack)));
  return summary;
}
/** 直接改品牌的固定字型（每種用途選一款，null＝用內建的）；這支片跟著換 */
export async function setBrandFonts(studio: Studio, id: string, change: unknown): Promise<string> {
  const pack = packOf(id);
  if (!pack) throw new OpError('這支片沒有套風格包，字型只能用在這支片');
  const next: Record<string, string> = { ...packFonts(pack) };
  for (const [role, font] of Object.entries((change ?? {}) as Record<string, unknown>)) {
    if (!FONT_ROLES.includes(role as FontRole)) throw new OpError(`用途只能是 ${FONT_ROLES.join('、')}`);
    if (font === null || font === BUILTIN) delete next[role];
    else next[role] = need(String(font)).id;
  }
  return followBrandFonts(studio, id, savePackFonts(pack, next));
}

/** 把字型寫進風格包（fonts），變成這個品牌的固定字型：之後套這個風格包的片，字幕、大字、字卡、爆字都用它 */
export function savePackFonts(pack: string, picks: FontPick): string {
  const file = join(PACKS_DIR, pack, 'pack.yaml');
  if (!/^[\w.-]+$/.test(pack) || !existsSync(file)) throw new OpError(`找不到風格包 ${pack}`);
  if (SHARED_PACK.test(pack)) throw new OpError('這個風格包是大家共用的（OneClick 的字型由品牌設計系統固定），自己的字型只能用在單支片');
  // 原本就指定的，這裡沒有檔案也留著（換了電腦、手機，不能把品牌的設定弄丟）
  const was = packFonts(pack);
  const kept = Object.fromEntries(Object.entries(picks).filter(([role, id]) => id !== BUILTIN && (getFont(id) || was[role as FontRole] === id)));
  writeFonts(file, kept);
  const list = Object.entries(kept).map(([role, id]) => `${FONT_ROLE_NAMES[role as FontRole]}「${getFont(id) ? fontName(getFont(id)!) : id}」`);
  return list.length ? `品牌「${packName(pack)}」的固定字型：${list.join('、')}，之後套這個風格包的片，字幕、大字、字卡、爆字都會用` : `品牌「${packName(pack)}」改回內建的字型`;
}

const packName = (pack: string) => ((parse(readFileSync(join(PACKS_DIR, pack, 'pack.yaml'), 'utf8')) as { pack?: { name?: string } } | null)?.pack?.name ?? pack);

/** 這個專案套的風格包 */
function packOf(id: string): string | null {
  const lock = join(projectDir(id), 'pack.lock.json');
  const pack = existsSync(lock) ? (JSON.parse(readFileSync(lock, 'utf8')) as { pack?: string }).pack : undefined;
  return pack && existsSync(join(PACKS_DIR, pack, 'pack.yaml')) ? pack : null;
}

/** 編輯台「字型」：有哪些字型、這支片選了什麼、缺哪些字 */
export function fontsOf(studio: Studio, id: string) {
  const p = studio.store.get(id);
  const props = studio.shortProps(p, undefined, { forPlayer: true });
  const chars = [...(props.captions?.pages ?? []).flatMap((g) => g.words.map((w) => w.text)), ...props.visuals.flatMap((v) => (v.kind === 'text' ? [v.text.replace(/[【】\n]/g, '')] : [])), ...props.pops.map((x) => x.text)].join('');
  const project = captionSettings(p).fonts ?? {};
  const brand = loadBrand(id).fonts;
  const used = pickFonts(project, brand);
  const pack = packOf(id);
  // 品牌有固定字型，這支片卻換成別的：列出來提醒
  const off = FONT_ROLES.filter((r) => brand[r] && project[r] && project[r] !== brand[r]);
  const fixed = pack ? packFonts(pack) : {};
  return {
    chars,
    view: {
      fonts: listFonts().map((r) => viewFont(r, chars)), project, brand, used, off, ...fontProblems(Object.values(used)),
      pack: pack && !SHARED_PACK.test(pack) ? packName(pack) : null,
      /** 套的是大家共用的風格包（OneClick） */
      shared: Boolean(pack && SHARED_PACK.test(pack)),
      /** 品牌現在的固定字型；stale：這支片套用之後品牌又改過 */
      fixed,
      stale: FONT_ROLES.some((r) => fixed[r] !== brand[r]),
    },
  };
}

/** 給 Claude 看的清單 */
export function fontsText(studio: Studio, id: string): string {
  const { view } = fontsOf(studio, id);
  const nameOf = (f: string) => view.fonts.find((x) => x.id === f)?.name ?? f;
  const now = FONT_ROLES.map((r) => `${FONT_ROLE_NAMES[r]}：${view.used[r] ? `${nameOf(view.used[r])}（${view.project[r] ? '這支片' : '品牌'}）` : r === 'key' && view.used.main ? '跟主字幕一樣' : r === 'title' && view.project.title !== BUILTIN && (view.used.key || view.used.main) ? '跟重點字一樣' : r === 'latin' && view.used.main ? '主字幕那款自己的英文' : '內建'}`);
  return [
    `現在用的：${now.join('｜')}`,
    ...(view.shared ? ['品牌的固定字型：OneClick 由品牌設計系統固定，不能換成匯入的'] : [`品牌的固定字型：${FONT_ROLES.flatMap((r) => (view.fixed[r] ? [`${FONT_ROLE_NAMES[r]} ${nameOf(view.fixed[r])}`] : [])).join('、') || '還沒指定（用 brand 指定）'}`]),
    ...(view.stale ? ['⚠ 品牌的固定字型後來改過，這支片還是舊的；用 follow 換成現在的'] : []),
    ...(view.off.length ? [`⚠ 這支片的${view.off.map((r) => FONT_ROLE_NAMES[r]).join('、')}沒有用品牌的固定字型；使用者沒有要求就用 use 設成 null 改回去`] : []),
    ...[...view.missing, ...view.unlicensed].map((x) => `⚠ ${x}`),
    view.fonts.length ? '匯入過的字型：' : '還沒有匯入過字型。用 import 給本機的字體檔路徑（TTF、OTF、TTC、WOFF2）',
    ...view.fonts.map((f) =>
      [`- ${f.id} ${f.name}`, f.licensed ? '已確認可商用' : '還沒確認授權（不能輸出成品）', f.lacksHere.length ? `這支片缺 ${f.lacksHere.length} 字：${f.lacksHere.slice(0, 30).join('')}` : '這支片的字都有', f.lacksCommon ? `常用字缺 ${f.lacksCommon}` : '常用字都有', f.weights, `字寬 ${f.wide}`, ...f.tips].join('｜'),
    ),
  ].join('\n');
}
export type FontsView = ReturnType<typeof fontsOf>['view'];

/** 這支片每個用途用哪一款；null＝跟品牌的，builtin＝內建的 */
export async function useFonts(studio: Studio, id: string, fonts: unknown, by: Author) {
  for (const f of Object.values((fonts ?? {}) as Record<string, unknown>)) if (typeof f === 'string' && f !== BUILTIN) need(f);
  const r = await studio.store.edit(id, by, 'captions', (p) => applyOp(p, studio.store.transcripts(id), 'captions', { fonts }, by));
  const names = Object.entries(pickFonts(captionSettings(r.project).fonts, loadBrand(id).fonts)).map(([role, f]) => `${FONT_ROLE_NAMES[role as FontRole]}「${getFont(f) ? fontName(getFont(f)!) : f}」`);
  return { summary: r.changed ? `這支片的字型：${names.join('、') || '全部用內建的'}` : r.summary, version: r.project.version };
}

/** 這支片現在用的字型存進品牌 */
/** 這支片現在用的字型變成品牌的固定字型；這支片自己的設定就不用留了，之後跟著品牌 */
export async function saveBrandFonts(studio: Studio, id: string, by: Author): Promise<string> {
  const pack = packOf(id);
  if (!pack) throw new OpError('這支片沒有套風格包，字型只能用在這支片');
  const summary = await followBrandFonts(studio, id, savePackFonts(pack, studio.fontPicks(studio.store.get(id))));
  if (captionSettings(studio.store.get(id)).fonts) await useFonts(studio, id, null, by);
  return summary;
}
