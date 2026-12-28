// 素材庫：library/ 底下的音效、音樂、貼圖、疊層。每個檔案旁邊有一份 .asset.json（標籤、授權、分析結果）。
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import { OpError } from '../model/ops.ts';
import { run } from '../media/ffmpeg.ts';
import { LIBRARY_DIR, libraryFile } from './paths.ts';

export type AssetType = 'audio' | 'video' | 'image' | 'lottie' | 'lut';
export const CATEGORIES = ['sfx', 'music', 'sticker', 'overlay', 'transition', 'broll', 'lottie', 'lut'] as const;
export type Category = (typeof CATEGORIES)[number];

export interface License {
  /** 來源，例如「Freesound」「自製」 */
  source: string;
  /** 授權類型，例如 CC0、CC-BY 4.0、Pixabay Content License */
  type: string;
  /** 可以用在營利頻道 */
  commercial: boolean;
  /** 需要標註時的文字 */
  attribution?: string;
  url?: string;
  recordedAt?: string;
  /** 取消訂閱、停止付費後仍可用在新影片（音效包只收 true，見 brand/motion.yaml） */
  perpetual?: boolean;
  /** 可以用在付費廣告 */
  adsAllowed?: boolean;
  author?: string;
  downloadedAt?: string;
}

/** 音效的用途資訊（2026-11-23，音效研究第 0 階段；欄位說明見 brand/motion.yaml 的 sfx） */
export interface SfxInfo {
  /** 用途：tap pop whoosh swipe ding notify type impact riser glitch sting shutter（一個音可以有好幾個用途） */
  roles: string[];
  /** 同一組變體共用的名稱，自動配音效時輪流用 */
  variantGroup?: string;
  /** 招牌音：每次都用同一個檔、不加隨機變化 */
  signature?: boolean;
  /** old-way（痛點動畫）、system（真的系統畫面）、any */
  segment?: 'old-way' | 'system' | 'any';
  /** demo、talking-head、any */
  template?: 'demo' | 'talking-head' | 'any';
  /** 有音高（叮、上升音）：Content ID 風險較高、音高變化要收窄 */
  tonal?: boolean;
}

export interface Asset {
  /** lib:sfx/pop.wav */
  id: string;
  rel: string;
  category: string;
  type: AssetType;
  name: string;
  tags: string[];
  durationMs?: number;
  /** 整合響度（LUFS），0.5 秒以上的音訊才有（太短量不準） */
  lufs?: number;
  /** 峰值（dBFS），短音效用這個 */
  peakDb?: number;
  /** 最響的那一下在第幾毫秒（音效對齊用） */
  hitMs?: number;
  width?: number;
  height?: number;
  /** 影片或圖片有透明通道 */
  alpha?: boolean;
  license?: License;
  /** 只有音效（category sfx）有 */
  sfx?: SfxInfo;
  note?: string;
  addedAt: string;
}

const TYPE_BY_EXT: Record<string, AssetType> = {
  '.wav': 'audio', '.mp3': 'audio', '.m4a': 'audio', '.aac': 'audio', '.flac': 'audio', '.aiff': 'audio', '.ogg': 'audio',
  '.mp4': 'video', '.mov': 'video', '.webm': 'video', '.m4v': 'video',
  '.png': 'image', '.jpg': 'image', '.jpeg': 'image', '.webp': 'image', '.gif': 'image',
  '.json': 'lottie', '.lottie': 'lottie',
  '.cube': 'lut',
};

/** 英文檔名常見字 → 中文標籤，讓「咻」也能找到 whoosh */
const SYNONYMS: Record<string, string[]> = {
  whoosh: ['咻', '轉場', '快速'], swish: ['咻', '揮'], swoosh: ['咻', '轉場'],
  pop: ['啵', '彈出', '字卡'], click: ['點擊', '喀'], ding: ['叮', '提示'], bell: ['鈴', '叮'],
  boom: ['碰', '低音', '衝擊', '爆點'], impact: ['衝擊', '碰'], hit: ['打擊', '碰'], bass: ['低音'],
  riser: ['上升', '鋪陳', '緊張'], drop: ['落下', '爆點'], glitch: ['故障', '雜訊'],
  laugh: ['笑聲', '搞笑'], applause: ['掌聲'], cash: ['錢', '收銀'], camera: ['相機', '快門'],
  beat: ['節奏', '音樂'], chill: ['輕鬆', '放鬆'], happy: ['開心', '輕快'], epic: ['史詩', '熱血'],
  sad: ['難過', '感傷'], lofi: ['lo-fi', '輕鬆'], dot: ['圓點', '貼圖'], star: ['星星'], arrow: ['箭頭'],
  light: ['光', '光斑'], leak: ['光斑', '漏光'], film: ['底片', '膠片'], dust: ['灰塵', '顆粒'],
};

function sidecar(file: string) {
  return `${file}.asset.json`;
}

function walk(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    if (d.name.startsWith('.')) return [];
    const p = join(dir, d.name);
    if (d.isDirectory()) return walk(p);
    return d.name.endsWith('.asset.json') ? [] : [p];
  });
}

function autoTags(rel: string, category: string): string[] {
  const words = basename(rel, extname(rel))
    .toLowerCase()
    .split(/[^a-z0-9\u3400-\u9fff]+/)
    .filter((w) => w && !/^\d+$/.test(w));
  const tags = new Set<string>([category, ...words]);
  for (const w of words) for (const s of SYNONYMS[w] ?? []) tags.add(s);
  return [...tags];
}

/** 解碼成 8kHz 單聲道，找最響的 10 毫秒 */
function findHitMs(file: string): Promise<number | undefined> {
  return new Promise((resolve) => {
    const child = spawn('ffmpeg', ['-v', 'error', '-i', file, '-t', '30', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks: Buffer[] = [];
    child.stdout.on('data', (d: Buffer) => chunks.push(d));
    child.on('close', () => {
      const buf = Buffer.concat(chunks);
      const n = Math.floor(buf.length / 2);
      if (!n) return resolve(undefined);
      const win = 80; // 10 毫秒
      let best = 0;
      let at = 0;
      for (let i = 0; i < n; i += win) {
        let sum = 0;
        for (let j = i; j < Math.min(n, i + win); j++) sum += Math.abs(buf.readInt16LE(j * 2));
        if (sum > best) {
          best = sum;
          at = i;
        }
      }
      resolve(Math.round((at / 8000) * 1000));
    });
    child.on('error', () => resolve(undefined));
  });
}

async function analyze(file: string, type: AssetType): Promise<Partial<Asset>> {
  if (type === 'lut') return {};
  if (type === 'lottie') {
    try {
      const d = JSON.parse(readFileSync(file, 'utf8')) as { fr?: number; ip?: number; op?: number; w?: number; h?: number };
      if (!d.fr || d.op === undefined) throw new Error('缺少 fr／op');
      return { durationMs: Math.round((((d.op ?? 0) - (d.ip ?? 0)) / d.fr) * 1000), width: d.w, height: d.h, alpha: true };
    } catch (err) {
      throw new OpError(`不是有效的 Lottie 檔：${basename(file)}（${err instanceof Error ? err.message : String(err)}）`);
    }
  }
  const { stdout } = await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file]);
  const info = JSON.parse(stdout) as { format?: { duration?: string }; streams?: { codec_type: string; width?: number; height?: number; pix_fmt?: string }[] };
  const v = info.streams?.find((s) => s.codec_type === 'video');
  const a = info.streams?.find((s) => s.codec_type === 'audio');
  const out: Partial<Asset> = {};
  const duration = Number(info.format?.duration ?? 0);
  if (duration > 0 && type !== 'image') out.durationMs = Math.round(duration * 1000);
  if (v) {
    out.width = v.width;
    out.height = v.height;
    out.alpha = /a|yuva|rgba|bgra|argb/.test(v.pix_fmt ?? '') && v.pix_fmt !== 'gray';
  }
  if (a && type === 'audio') {
    const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=framelog=quiet,volumedetect', '-f', 'null', '-']);
    // 整合響度要 400 毫秒以上的音訊才量得準，短音效只記峰值
    const lufs = /I:\s+(-?\d+(?:\.\d+)?) LUFS/.exec(stderr);
    if (lufs && duration >= 0.5) out.lufs = Number(lufs[1]);
    const peak = /max_volume:\s+(-?\d+(?:\.\d+)?) dB/.exec(stderr);
    if (peak) out.peakDb = Number(peak[1]);
    out.hitMs = await findHitMs(file);
  }
  return out;
}

function readAsset(file: string): Asset | null {
  const path = sidecar(file);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Asset;
  } catch {
    return null;
  }
}

/** 只讀已分析過的素材資料（沒有就回傳 null，不觸發分析） */
export function cachedAsset(rel: string): Asset | null {
  const file = libraryFile(rel);
  return file && existsSync(file) ? readAsset(file) : null;
}

/** 讀取（沒有分析過就先分析並存檔） */
export async function getAsset(rel: string): Promise<Asset> {
  const file = libraryFile(rel);
  if (!file || !existsSync(file)) throw new OpError(`素材庫找不到 ${rel}`);
  const cached = readAsset(file);
  if (cached) return cached;
  const type = TYPE_BY_EXT[extname(file).toLowerCase()];
  if (!type) throw new OpError(`不支援的檔案類型：${basename(file)}`);
  const relPath = relative(LIBRARY_DIR, file);
  const category = relPath.split('/')[0] ?? 'other';
  const asset: Asset = {
    id: `lib:${relPath}`,
    rel: relPath,
    category,
    type,
    name: basename(file),
    tags: autoTags(relPath, category),
    addedAt: new Date(statSync(file).mtimeMs).toISOString(),
    ...(await analyze(file, type)),
  };
  writeFileSync(sidecar(file), JSON.stringify(asset, null, 1));
  return asset;
}

export async function listAssets(): Promise<Asset[]> {
  // 字型（library/fonts/）另外管，見 fonts.ts
  const files = walk(LIBRARY_DIR).filter((f) => !relative(LIBRARY_DIR, f).startsWith('fonts/') && TYPE_BY_EXT[extname(f).toLowerCase()]);
  const out: Asset[] = [];
  for (const f of files) out.push(await getAsset(relative(LIBRARY_DIR, f)));
  return out;
}

export async function searchAssets(opts: { query?: string; type?: AssetType; category?: string; commercialOnly?: boolean; limit?: number }): Promise<Asset[]> {
  const terms = (opts.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const scored = (await listAssets())
    .filter((a) => (!opts.type || a.type === opts.type) && (!opts.category || a.category === opts.category))
    .filter((a) => !opts.commercialOnly || a.license?.commercial === true)
    .map((a) => {
      const hay = [a.name, a.rel, ...a.tags].join(' ').toLowerCase();
      const score = terms.length ? terms.reduce((s, t) => s + (hay.includes(t) ? 1 : 0), 0) : 1;
      return { a, score };
    })
    .filter((x) => x.score > 0)
    .toSorted((x, y) => y.score - x.score || x.a.rel.localeCompare(y.a.rel));
  return scored.slice(0, opts.limit ?? 30).map((x) => x.a);
}

/** 匯入：複製進 library/<分類>/，分析並寫入標籤和授權 */
export async function importAsset(path: string, opts: { category?: Category; tags?: string[]; license?: License }): Promise<Asset> {
  if (!existsSync(path) || !statSync(path).isFile()) throw new OpError(`找不到檔案：${path}`);
  const type = TYPE_BY_EXT[extname(path).toLowerCase()];
  if (!type) throw new OpError(`不支援的檔案類型：${basename(path)}（支援音訊、影片、圖片、Lottie、.cube LUT）`);
  const category = opts.category ?? ({ audio: 'sfx', video: 'overlay', image: 'sticker', lottie: 'lottie', lut: 'lut' } as const)[type];
  if (!CATEGORIES.includes(category)) throw new OpError(`分類只能是 ${CATEGORIES.join('、')}`);
  const dir = join(LIBRARY_DIR, category);
  mkdirSync(dir, { recursive: true });
  let name = basename(path);
  for (let n = 2; existsSync(join(dir, name)); n++) name = `${basename(path, extname(path))}-${n}${extname(path)}`;
  const dest = join(dir, name);
  copyFileSync(path, dest);
  const asset = await getAsset(relative(LIBRARY_DIR, dest));
  if (opts.tags?.length) asset.tags = [...new Set([...asset.tags, ...opts.tags])];
  if (opts.license) asset.license = { ...opts.license, recordedAt: opts.license.recordedAt ?? new Date().toISOString().slice(0, 10) };
  writeFileSync(sidecar(dest), JSON.stringify(asset, null, 1));
  return asset;
}

/** 更新標籤或授權 */
export async function updateAsset(rel: string, patch: { tags?: string[]; license?: License }): Promise<Asset> {
  const asset = await getAsset(rel);
  if (patch.tags) asset.tags = [...new Set(patch.tags)];
  if (patch.license) asset.license = { ...patch.license, recordedAt: patch.license.recordedAt ?? new Date().toISOString().slice(0, 10) };
  writeFileSync(sidecar(libraryFile(rel)!), JSON.stringify(asset, null, 1));
  return asset;
}

export function assetLine(a: Asset): string {
  const parts = [
    a.id,
    a.type,
    a.durationMs !== undefined && `${(a.durationMs / 1000).toFixed(2)}s`,
    a.hitMs !== undefined && a.category === 'sfx' && `打點 ${a.hitMs}ms`,
    a.lufs !== undefined ? `${a.lufs} LUFS` : a.peakDb !== undefined && `峰值 ${a.peakDb} dB`,
    a.width && `${a.width}×${a.height}${a.alpha ? ' 透明' : ''}`,
    a.license ? `${a.license.type}${a.license.commercial ? '' : '（不可商用）'}` : '授權未記錄',
    `標籤：${a.tags.slice(0, 8).join('、')}`,
  ].filter(Boolean);
  return parts.join('｜');
}
