// 風格包與組合技。
// 風格包：packs/<名稱>/pack.yaml，套用時複製進專案（pack.yaml）並鎖定用到的素材雜湊（pack.lock.json），
// 之後改風格包不影響已套用的專案；素材被換掉時輸出會提醒。
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { captionSettings } from '../model/captions.ts';
import { applyOp } from '../model/dispatch.ts';
import { layout, OpError } from '../model/ops.ts';
import { joinWords, parseRefs } from '../model/transcript.ts';
import { layersOf } from '../model/tracks.ts';
import type { Author, Project, TrackRole } from '../model/types.ts';
import { PACK_SCRIPT } from './ending.ts';
import { libraryFile, PACKS_DIR, projectDir } from './paths.ts';
import type { Studio } from './studio.ts';
import { loadBrand } from './style.ts';

const sha1 = (file: string) => createHash('sha1').update(readFileSync(file)).digest('hex').slice(0, 12);

export interface PackInfo {
  id: string;
  name: string;
  description?: string;
  era?: string;
  recipes: string[];
}

function readPack(id: string): { file: string; data: Record<string, unknown> } {
  const file = join(PACKS_DIR, id, 'pack.yaml');
  if (!/^[\w.-]+$/.test(id) || !existsSync(file)) {
    throw new OpError(`找不到風格包 ${id}。現有：${listPacks().map((p) => p.id).join('、') || '（無）'}`);
  }
  try {
    return { file, data: (parse(readFileSync(file, 'utf8')) as Record<string, unknown>) ?? {} };
  } catch (err) {
    throw new OpError(`風格包 ${id} 的 pack.yaml 格式錯誤：${err instanceof Error ? err.message : String(err)}`);
  }
}

export function listPacks(): PackInfo[] {
  if (!existsSync(PACKS_DIR)) return [];
  return readdirSync(PACKS_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(PACKS_DIR, d.name, 'pack.yaml')))
    .map((d) => {
      const data = (parse(readFileSync(join(PACKS_DIR, d.name, 'pack.yaml'), 'utf8')) as Record<string, unknown>) ?? {};
      const meta = (data.pack ?? {}) as { name?: string; description?: string; era?: string };
      return { id: d.name, name: meta.name ?? d.name, description: meta.description, era: meta.era, recipes: Object.keys((data.recipes ?? {}) as object) };
    });
}

export function packText(id: string): string {
  return readFileSync(readPack(id).file, 'utf8');
}

/** 風格包裡提到的素材庫素材（lib:…） */
export function libRefs(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === 'string' && value.startsWith('lib:')) out.add(value);
  else if (Array.isArray(value)) for (const v of value) libRefs(v, out);
  else if (value && typeof value === 'object') for (const v of Object.values(value)) libRefs(v, out);
  return out;
}

/** 套用（或用 null 移除）風格包：複製進專案、鎖定素材雜湊；有指定字幕樣式就一併套到專案 */
/** 一次套用好幾個操作，合成一筆可以復原的編輯 */
function chain(studio: Studio, id: string, ops: [string, Record<string, unknown>][], by: Author) {
  return (p: Project) => {
    let q = p;
    const summaries: string[] = [];
    let changed = false;
    for (const [op, args] of ops) {
      const r = applyOp(q, studio.store.transcripts(id), op, args, by);
      q = r.project;
      if (r.changed) {
        changed = true;
        summaries.push(r.summary);
      }
    }
    return { project: q, summary: summaries.join('；') || '沒有變更', changed };
  };
}

/** 風格包的 project 區塊換成操作；restore 是移除風格包時要還原的值 */
export function projectOps(p: Project, proj: Record<string, unknown>): { ops: [string, Record<string, unknown>][]; restore: Record<string, unknown> } {
  const ops: [string, Record<string, unknown>][] = [];
  const restore: Record<string, unknown> = {};
  if (proj.brand && typeof proj.brand === 'object') {
    ops.push(['settings', { brand: proj.brand }]);
    restore.brand = p.settings.brand ?? null;
  }
  if (typeof proj.frame_background === 'string' && p.settings.layout) {
    ops.push(['settings', { layout: { background: proj.frame_background } }]);
    restore.frameBackground = p.settings.layout.background;
  }
  if (proj.grade && typeof proj.grade === 'object') {
    const g = proj.grade as Record<string, unknown>;
    ops.push(['effects', { grade: { lut: g.lut, lutMix: g.lut_mix, brightness: g.brightness, contrast: g.contrast, saturation: g.saturation } }]);
    restore.grade = p.grade ?? null;
  }
  return { ops, restore };
}

export async function applyPack(studio: Studio, id: string, packId: string | null, by: Author): Promise<string> {
  const dir = projectDir(id);
  if (packId === null) {
    if (!existsSync(join(dir, 'pack.yaml'))) return '這個專案沒有套用風格包';
    // 字幕樣式是風格包設定的（使用者之後沒改過）：一併改回基本風格的樣式
    const packStyle = loadBrand(id).captions.style;
    const lock = existsSync(join(dir, 'pack.lock.json')) ? (JSON.parse(readFileSync(join(dir, 'pack.lock.json'), 'utf8')) as { restore?: Record<string, unknown> }) : {};
    rmSync(join(dir, 'pack.yaml'), { force: true });
    rmSync(join(dir, 'pack.lock.json'), { force: true });
    rmSync(join(dir, PACK_SCRIPT), { force: true });
    const base = loadBrand().captions.style;
    const p = studio.store.get(id);
    const ops: [string, Record<string, unknown>][] = [];
    // 套用時改過的專案設定：還原（字幕樣式之後沒被改過才還原，回到套用前的樣式）
    const r = lock.restore ?? {};
    const before = typeof r.captionStyle === 'string' ? r.captionStyle : base;
    if (captionSettings(p).style === packStyle && packStyle !== before) ops.push(['captions', { style: before }]);
    if ('brand' in r) ops.push(['settings', { brand: r.brand === null ? null : r.brand }]);
    if (typeof r.frameBackground === 'string' && p.settings.layout) ops.push(['settings', { layout: { background: r.frameBackground } }]);
    if ('grade' in r) ops.push(['effects', { grade: r.grade }]);
    if (!ops.length) {
      await studio.store.meta(id, 'pack', '移除風格包，回到 brand/style.yaml', () => undefined);
      return '已移除風格包，回到 brand/style.yaml';
    }
    const res = await studio.store.edit(id, by, 'pack', chain(studio, id, ops, by));
    if ('grade' in r) studio.ensureGradedProxies(id);
    return `已移除風格包，回到 brand/style.yaml${res.changed ? `；${res.summary}` : ''}`;
  }
  const { file, data } = readPack(packId);
  const assets: Record<string, string> = {};
  for (const ref of libRefs(data)) {
    const f = libraryFile(ref.slice(4));
    if (!f || !existsSync(f)) throw new OpError(`風格包 ${packId} 用到的素材不存在：${ref}`);
    assets[ref] = sha1(f);
  }
  const p = studio.store.get(id);
  const style = (data.captions as { style?: string } | undefined)?.style;
  const { ops: projOps, restore } = projectOps(p, (data.project ?? {}) as Record<string, unknown>);
  if (style) restore.captionStyle = captionSettings(p).style;
  copyFileSync(file, join(dir, 'pack.yaml'));
  // 品牌專屬的片尾程式跟著進專案，之後改風格包不影響這支片
  const script = join(PACKS_DIR, packId, PACK_SCRIPT);
  if (existsSync(script)) copyFileSync(script, join(dir, PACK_SCRIPT));
  else rmSync(join(dir, PACK_SCRIPT), { force: true });
  writeFileSync(
    join(dir, 'pack.lock.json'),
    JSON.stringify({ pack: packId, packHash: sha1(file), appliedAt: new Date().toISOString(), assets, ...(Object.keys(restore).length && { restore }) }, null, 1),
  );
  const ops: [string, Record<string, unknown>][] = [...(style ? [['captions', { style }] as [string, Record<string, unknown>]] : []), ...projOps];
  const notes: string[] = [];
  if (ops.length) {
    const r = await studio.store.edit(id, by, 'pack', chain(studio, id, ops, by));
    if (r.changed) notes.push(r.summary);
    if (projOps.some(([op]) => op === 'effects')) studio.ensureGradedProxies(id);
  } else {
    await studio.store.meta(id, 'pack', `套用風格包 ${packId}`, () => undefined);
  }
  const name = (data.pack as { name?: string } | undefined)?.name ?? packId;
  return `已套用風格包「${name}」（複製進專案並鎖定 ${Object.keys(assets).length} 個素材）${notes.length ? `；${notes.join('、')}` : ''}`;
}

/** 輸出前檢查：鎖定的素材有沒有被換掉 */
export function packLockWarnings(id: string): string[] {
  const lockFile = join(projectDir(id), 'pack.lock.json');
  if (!existsSync(lockFile)) return [];
  const lock = JSON.parse(readFileSync(lockFile, 'utf8')) as { pack: string; assets: Record<string, string> };
  const warnings: string[] = [];
  for (const [ref, hash] of Object.entries(lock.assets)) {
    const f = libraryFile(ref.slice(4));
    if (!f || !existsSync(f)) warnings.push(`${ref} 已經不在素材庫`);
    else if (sha1(f) !== hash) warnings.push(`${ref} 在套用風格包「${lock.pack}」後被換過`);
  }
  return warnings;
}

const ROLE_FOR: Record<string, TrackRole> = { sfx: 'sfx', title: 'title' };

async function ensureTrack(studio: Studio, id: string, role: TrackRole, by: Author): Promise<string> {
  const found = layersOf(studio.store.get(id)).find((t) => t.role === role);
  if (found) return found.id;
  const r = await studio.store.edit(id, by, 'tracks', (p) => applyOp(p, studio.store.transcripts(id), 'tracks', { add: [{ role }] }, by));
  return layersOf(r.project).find((t) => t.role === role)!.id;
}

/** 調色盤輪流用：依專案裡已經用過幾次這組音效決定這次用哪一個 */
export function pickFromPalette(p: Project, palette: string[]): string {
  const used = layersOf(p)
    .flatMap((t) => t.items)
    .filter((it) => it.src && palette.includes(it.src)).length;
  return palette[used % palette.length]!;
}

/** 把組合技套在一段字上：每個步驟轉成對應的操作，合成一次可以復原的編輯 */
export async function applyRecipe(studio: Studio, id: string, name: string, word: string, text: string | undefined, by: Author): Promise<string> {
  const brand = loadBrand(id);
  const recipe = brand.recipes[name];
  if (!recipe) throw new OpError(`找不到組合技 ${name}。可用：${Object.keys(brand.recipes).join('、') || '（無）'}`);
  const transcripts = studio.store.transcripts(id);
  const runs = parseRefs(transcripts, [word]);
  if (runs.length !== 1) throw new OpError('組合技要套在一段連續的字上');
  const run = runs[0]!;
  const t = transcripts.find((x) => x.media === run.media)!;
  const first = t.words[run.from]!.id;
  const range = run.to - run.from > 1 ? `${first}-${t.words[run.to - 1]!.id}` : first;
  const label = text ?? joinWords(t.words.slice(run.from, run.to).map((w) => w.text.replace(/[，。！？、,.!?]+$/, '')));

  const notes: string[] = [];
  const ops: { op: string; args: Record<string, unknown> }[] = [];
  const itemsToAdd: Record<string, unknown>[] = [];
  for (const step of recipe.steps) {
    if (step.highlight) ops.push({ op: 'captions', args: { edits: [{ word: range, highlight: true }] } });
    if (step.pop) {
      const cfg = step.pop === true ? {} : step.pop;
      ops.push({ op: 'effects', args: { addPops: [{ word: range, zoom: cfg.zoom !== false, ...(text && { text }) }] } });
    }
    if (step.title) {
      const cfg = step.title === true ? {} : step.title;
      itemsToAdd.push({ track: await ensureTrack(studio, id, ROLE_FOR.title!, by), at: first, text: cfg.text?.replace('$TEXT', label) ?? label, template: cfg.template ?? 'title' });
    }
    if (step.sfx) {
      let src = step.sfx;
      if (src.startsWith('@palette.')) {
        const palette = brand.sfxPalette[src.slice('@palette.'.length)];
        if (!palette?.length) throw new OpError(`調色盤沒有 ${src}（在 style.yaml 或風格包的 sfx_palette 設定）`);
        src = pickFromPalette(studio.store.get(id), palette);
      }
      itemsToAdd.push({ track: await ensureTrack(studio, id, ROLE_FOR.sfx!, by), at: first, src });
    }
    if (step.transition) {
      // 轉場要在切點上：這個字必須是某個片段的開頭（誤差 3 格內）
      const p = studio.store.get(id);
      const pos = layout(p).find((c) => {
        const w = t.words[run.from]!;
        const f = Math.round(w.start * p.fps);
        return c.media === run.media && f >= c.in - 3 && f < c.out && Math.abs(f - c.in) <= 3;
      });
      if (pos && pos.index > 0) ops.push({ op: 'effects', args: { addTransitions: [{ clip: pos.id, type: step.transition }] } });
      else notes.push(`「${label}」不在切點上，略過轉場`);
    }
  }
  if (itemsToAdd.length) ops.push({ op: 'items', args: await studio.prepareOp(id, 'items', { add: itemsToAdd }) });
  const r = await studio.store.edit(id, by, `recipe:${name}`, (p) => {
    let cur = p;
    const summaries: string[] = [];
    for (const o of ops) {
      const res = applyOp(cur, transcripts, o.op, o.args, by);
      cur = res.project;
      if (res.changed) summaries.push(res.summary);
    }
    return { project: cur, summary: summaries.join('；') || '沒有變更', changed: summaries.length > 0 };
  });
  return `組合技「${name}」套在 ${range}「${label}」：${r.summary}${notes.length ? `（${notes.join('；')}）` : ''}`;
}

/** 編輯台用：目前套用的風格包、可用的組合技 */
export function recipesJson(id: string) {
  const brand = loadBrand(id);
  const lockFile = join(projectDir(id), 'pack.lock.json');
  const applied = existsSync(lockFile) ? (JSON.parse(readFileSync(lockFile, 'utf8')) as { pack: string }).pack : null;
  return {
    pack: applied,
    packName: brand.pack?.name ?? null,
    recipes: Object.entries(brand.recipes).map(([k, r]) => ({ id: k, description: r.description })),
    warnings: packLockWarnings(id),
  };
}

export function recipesText(id: string | undefined): string {
  const brand = loadBrand(id);
  const lines = Object.entries(brand.recipes).map(([k, r]) => `${k}：${r.description}`);
  const palette = Object.entries(brand.sfxPalette).map(([k, v]) => `@palette.${k} → ${v.join('、')}`);
  return [
    brand.pack ? `風格包：${brand.pack.name}${brand.pack.era ? `（${brand.pack.era}）` : ''}` : '風格包：無（brand/style.yaml）',
    '組合技：',
    ...(lines.length ? lines.map((l) => `  ${l}`) : ['  （無）']),
    '音效調色盤：',
    ...(palette.length ? palette.map((l) => `  ${l}`) : ['  （無）']),
  ].join('\n');
}
