// 多軌道：軌道與項目的操作、錨點解析。項目掛在內容上（字、片段、開頭或結尾），主軌怎麼剪都會跟著走。純函式。
import { animText } from './anim.ts';
import { ACTS } from './capfx.ts';
import { timelineWords } from './captions.ts';
import { layout, OpError, timelineDuration } from './ops.ts';
import { fmtTime, toFrame } from './transcript.ts';
import type { Anchor, Author, MainAudio, Project, Track, TrackItem, TrackKind, TrackRole, Transcript } from './types.ts';

export const DEFAULT_MAIN_AUDIO: MainAudio = { gainDb: 0, muted: false };

export function layersOf(p: Project): Track[] {
  return p.layers ?? [];
}

export function mainAudioOf(p: Project): MainAudio {
  return { ...DEFAULT_MAIN_AUDIO, ...p.mainAudio };
}

const KIND_LETTER: Record<TrackKind, string> = { video: 'V', text: 'T', audio: 'A' };
const KIND_NAME: Record<TrackKind, string> = { video: '影像', text: '文字', audio: '音訊' };
const ROLE_NAME: Record<TrackRole, string> = {
  broll: 'B-roll',
  sticker: '貼圖',
  title: '標題字卡',
  caption: '字幕',
  voice: '配音',
  sfx: '音效',
  bgm: 'BGM',
};
const ROLE_KIND: Record<TrackRole, TrackKind> = {
  broll: 'video',
  sticker: 'video',
  title: 'text',
  caption: 'text',
  voice: 'audio',
  sfx: 'audio',
  bgm: 'audio',
};

export function roleKind(role: TrackRole): TrackKind {
  return ROLE_KIND[role];
}

// ── 錨點 ────────────────────────────────────────────────────

/**
 * 把文字描述轉成錨點：W00123、S012（句子第一個字）、c5（主軌片段）、start、end、
 * 0:12.5、12.5s、影格數（絕對時間）。offset 是影格。
 */
export function parseAnchor(p: Project, transcripts: readonly Transcript[], spec: string | number, offset = 0): Anchor {
  const raw = String(spec).trim();
  const up = raw.toUpperCase();
  const off = offset ? { offset: Math.round(offset) } : {};
  if (raw === 'start' || raw === 'end') return { type: raw, ...off };
  if (/^W\d+$/.test(up)) {
    if (!transcripts.some((t) => t.words.some((w) => w.id === up))) throw new OpError(`找不到 ${raw}`);
    return { type: 'word', word: up, ...off };
  }
  if (/^S\d+$/.test(up)) {
    for (const t of transcripts) {
      const s = t.sentences.find((x) => x.id === up);
      if (s) return { type: 'word', word: t.words[s.from]!.id, ...off };
    }
    throw new OpError(`找不到 ${raw}`);
  }
  if (/^c\d+$/.test(raw)) {
    if (!p.tracks.V1.some((c) => c.id === raw)) throw new OpError(`找不到主軌片段 ${raw}`);
    return { type: 'clip', clip: raw, ...off };
  }
  const mmss = /^(\d+):(\d+(?:\.\d+)?)$/.exec(raw);
  const secs = /^(\d+(?:\.\d+)?)s$/i.exec(raw);
  let frame: number | undefined;
  if (mmss) frame = toFrame(Number(mmss[1]) * 60 + Number(mmss[2]), p.fps);
  else if (secs) frame = toFrame(Number(secs[1]), p.fps);
  else if (/^\d+$/.test(raw)) frame = Number(raw);
  if (frame === undefined) throw new OpError(`無法解析錨點「${raw}」。可用：W00123、S012、c5、start、end、0:12.5、12.5s、影格數`);
  return { type: 'time', frame: frame + (offset ? Math.round(offset) : 0) };
}

export function describeAnchor(a: Anchor, fps: number): string {
  const off = 'offset' in a && a.offset ? `${a.offset > 0 ? '+' : ''}${(a.offset / fps).toFixed(2)}s` : '';
  switch (a.type) {
    case 'word':
      return `${a.word}${off}`;
    case 'clip':
      return `${a.clip}${off}`;
    case 'start':
      return `開頭${off}`;
    case 'end':
      return `結尾${off}`;
    case 'time':
      return `${fmtTime(a.frame / fps)}（絕對）`;
  }
}

export type AnchorState = 'ok' | 'snapped' | 'missing';

interface WordIndex {
  placed: ReturnType<typeof timelineWords>;
  byId: Map<string, ReturnType<typeof timelineWords>[number]>;
}

function indexWords(p: Project, transcripts: readonly Transcript[]): WordIndex {
  const placed = timelineWords(p, transcripts);
  return { placed, byId: new Map(placed.map((w) => [w.id, w])) };
}

export function resolveAnchor(
  p: Project,
  transcripts: readonly Transcript[],
  a: Anchor,
  onCut: 'drop' | 'snap',
  idx: WordIndex = indexWords(p, transcripts),
): { frame: number; state: AnchorState } {
  const total = timelineDuration(p);
  const off = 'offset' in a ? (a.offset ?? 0) : 0;
  switch (a.type) {
    case 'start':
      return { frame: off, state: 'ok' };
    case 'end':
      return { frame: total + off, state: 'ok' };
    case 'time':
      return { frame: a.frame, state: 'ok' };
    case 'clip': {
      const c = layout(p).find((x) => x.id === a.clip);
      return c ? { frame: c.start + off, state: 'ok' } : { frame: 0, state: 'missing' };
    }
    case 'word': {
      const hit = idx.byId.get(a.word);
      if (hit) return { frame: hit.start + off, state: 'ok' };
      if (onCut === 'drop') return { frame: 0, state: 'missing' };
      // 字被剪掉：貼到同素材下一個保留的字；沒有就貼到前一個字的結尾
      const t = transcripts.find((x) => x.words.some((w) => w.id === a.word));
      if (!t) return { frame: 0, state: 'missing' };
      const i = t.words.findIndex((w) => w.id === a.word);
      const same = idx.placed.filter((w) => w.media === t.media);
      const next = same.filter((w) => w.index > i).toSorted((x, y) => x.index - y.index)[0];
      if (next) return { frame: next.start + off, state: 'snapped' };
      const prev = same.filter((w) => w.index < i).toSorted((x, y) => y.index - x.index)[0];
      return prev ? { frame: prev.end + off, state: 'snapped' } : { frame: 0, state: 'missing' };
    }
  }
}

// ── 解析整條軌道 ───────────────────────────────────────────

export interface ResolvedItem {
  track: Track;
  item: TrackItem;
  start: number;
  end: number;
  state: AnchorState;
  /** 錨點算出來在片頭之前（例如音效提前對齊打點）：從素材往後跳這麼多格開始播，打點才會對準 */
  shift: number;
}

/** 文字沒有指定長度時，預設顯示多久（秒） */
const DEFAULT_TEXT_SECONDS = 2.5;

/** 項目本身的長度（影格）：專案素材看 durationFrames，素材庫看新增時記錄的 srcFrames */
export function naturalFrames(p: Project, item: TrackItem): number | undefined {
  const trim = item.trimBefore ?? 0;
  if (item.src && /^m\d+$/.test(item.src)) {
    const m = p.media[item.src];
    return m ? Math.max(1, m.durationFrames - trim) : undefined;
  }
  return item.srcFrames !== undefined ? Math.max(1, item.srcFrames - trim) : undefined;
}

export function resolveItems(p: Project, transcripts: readonly Transcript[]): ResolvedItem[] {
  const total = timelineDuration(p);
  const idx = indexWords(p, transcripts);
  const out: ResolvedItem[] = [];
  for (const track of layersOf(p)) {
    for (const item of track.items) {
      const onCut = item.onCut ?? 'snap';
      const s = resolveAnchor(p, transcripts, item.start, onCut, idx);
      if (s.state === 'missing') {
        out.push({ track, item, start: 0, end: 0, state: 'missing', shift: 0 });
        continue;
      }
      let end: number;
      let state: AnchorState = s.state;
      const natural = naturalFrames(p, item);
      if (item.end) {
        const e = resolveAnchor(p, transcripts, item.end, 'snap', idx);
        end = e.state === 'missing' ? s.frame + (natural ?? Math.round(DEFAULT_TEXT_SECONDS * p.fps)) : e.frame;
        if (e.state === 'snapped' && state === 'ok') state = 'snapped';
      } else if (item.duration !== undefined) end = s.frame + item.duration;
      else if (item.loop) end = total;
      else end = s.frame + (natural ?? Math.round(DEFAULT_TEXT_SECONDS * p.fps));
      const start = Math.max(0, Math.min(s.frame, total - 1));
      end = Math.min(total, Math.max(start + 1, end));
      out.push({ track, item, start, end, state, shift: Math.max(0, -s.frame) });
    }
  }
  return out;
}

/** Claude 讀的軌道清單 */
export function trackLines(p: Project, transcripts: readonly Transcript[]): string[] {
  const fps = p.fps;
  const resolved = resolveItems(p, transcripts);
  const ma = mainAudioOf(p);
  const lines = [
    `V1 主軌｜${p.tracks.V1.length} 個片段｜長度 ${fmtTime(timelineDuration(p) / fps)}`,
    `A1 主軌原音｜${ma.muted ? '靜音' : `音量 ${ma.gainDb} dB`}`,
  ];
  for (const t of layersOf(p)) {
    const flags = [t.role && ROLE_NAME[t.role], t.hidden && '隱藏', t.muted && '靜音', t.solo && '獨奏', t.locked && '🔒', t.gainDb && `${t.gainDb} dB`]
      .filter(Boolean)
      .join('、');
    lines.push(`${t.id} ${t.name}（${KIND_NAME[t.kind]}${flags ? `｜${flags}` : ''}）`);
    for (const r of resolved.filter((x) => x.track.id === t.id)) {
      const it = r.item;
      const what = it.text ? `「${it.text}」${it.template ? `[${it.template}]` : ''}` : (it.src ?? '');
      const when =
        r.state === 'missing'
          ? '（錨定的內容已被剪掉，不會出現）'
          : `[${fmtTime(r.start / fps)}–${fmtTime(r.end / fps)}]${r.state === 'snapped' ? '（字被剪掉，已貼齊下一個字）' : ''}`;
      const extra = [
        it.pos && `位置 (${it.pos.x}, ${it.pos.y})`,
        it.scale && `大小 ×${it.scale}`,
        it.style && `花字 ${it.style}`,
        it.anim && `動畫 ${animText(it.anim)}`,
        it.fx && `特效 ${ACTS[it.fx].name}`,
        it.gainDb !== undefined && `${it.gainDb} dB`,
        it.loop && '循環',
        it.locked && '🔒',
      ]
        .filter(Boolean)
        .join('、');
      lines.push(`  ${it.id} ${what} ${when} 掛在 ${describeAnchor(it.start, fps)}${extra ? `｜${extra}` : ''}`);
    }
  }
  return lines;
}

/**
 * 拖曳放下時用：時間軸上的某一格，改掛到「在它之前最近的那個字」+ 偏移。
 * 之後主軌怎麼剪，項目都會跟著那個字走。第一個字之前就掛在開頭。
 */
export function anchorAtFrame(p: Project, transcripts: readonly Transcript[], frame: number): Anchor {
  const f = Math.max(0, Math.round(frame));
  const words = timelineWords(p, transcripts).toSorted((a, b) => a.start - b.start);
  const before = words.filter((w) => w.start <= f).at(-1);
  if (!before) return f ? { type: 'start', offset: f } : { type: 'start' };
  const offset = f - before.start;
  return offset ? { type: 'word', word: before.id, offset } : { type: 'word', word: before.id };
}

/** 說話區間（時間軸影格）：相鄰字間隔小於 mergeFrames 的合併成一段，BGM 自動壓低用 */
export function speechSpans(p: Project, transcripts: readonly Transcript[], mergeFrames: number): [number, number][] {
  const words = timelineWords(p, transcripts).toSorted((a, b) => a.start - b.start);
  const spans: [number, number][] = [];
  for (const w of words) {
    const last = spans.at(-1);
    if (last && w.start - last[1] <= mergeFrames) last[1] = Math.max(last[1], w.end);
    else spans.push([w.start, w.end]);
  }
  return spans;
}

// ── 操作（由 dispatch 呼叫） ─────────────────────────────────

function guardTrack(t: Track, by: Author) {
  if (t.locked && by !== 'you') throw new OpError(`軌道 ${t.id} 已被使用者鎖定，請先詢問使用者`);
}

export function findTrack(p: Project, id: string): Track {
  const t = layersOf(p).find((x) => x.id === id);
  if (!t) {
    const ids = layersOf(p).map((x) => x.id);
    throw new OpError(`找不到軌道 ${id}。${ids.length ? `目前有：${ids.join(', ')}` : '還沒有其他軌道，請先新增'}`);
  }
  return t;
}

export function findItem(p: Project, id: string): { track: Track; item: TrackItem; index: number } {
  for (const track of layersOf(p)) {
    const index = track.items.findIndex((i) => i.id === id);
    if (index >= 0) return { track, item: track.items[index]!, index };
  }
  throw new OpError(`找不到項目 ${id}`);
}

/** 新增軌道（會修改 p），回傳新軌道。編號：V2 起、T2 起、A2 起 */
export function addTrack(p: Project, spec: { kind?: TrackKind; role?: TrackRole; name?: string }): Track {
  const kind = spec.kind ?? (spec.role ? ROLE_KIND[spec.role] : undefined);
  if (!kind) throw new OpError('新增軌道需要 kind（video、text、audio）或 role');
  if (spec.role && ROLE_KIND[spec.role] !== kind) throw new OpError(`role ${spec.role} 只能用在${KIND_NAME[ROLE_KIND[spec.role]]}軌`);
  const letter = KIND_LETTER[kind];
  const used = new Set(layersOf(p).map((t) => t.id));
  let n = 2;
  while (used.has(`${letter}${n}`)) n++;
  const track: Track = {
    id: `${letter}${n}`,
    kind,
    name: spec.name?.trim() || (spec.role ? ROLE_NAME[spec.role] : `${KIND_NAME[kind]} ${n}`),
    ...(spec.role && { role: spec.role }),
    items: [],
  };
  p.layers = [...layersOf(p), track];
  return track;
}

export interface TrackPatch {
  name?: string;
  hidden?: boolean;
  muted?: boolean;
  solo?: boolean;
  locked?: boolean;
  gainDb?: number;
  /** 移到第幾個（0 = 最底層） */
  order?: number;
}

export function updateTrack(p: Project, id: string, patch: TrackPatch, by: Author): string[] {
  const t = findTrack(p, id);
  if (patch.locked !== undefined && by !== 'you') throw new OpError('只有使用者可以鎖定或解鎖軌道');
  if (patch.locked === undefined) guardTrack(t, by);
  const changes: string[] = [];
  if (patch.name !== undefined && patch.name.trim() && patch.name !== t.name) {
    changes.push(`改名「${patch.name}」`);
    t.name = patch.name.trim();
  }
  for (const k of ['hidden', 'muted', 'solo', 'locked'] as const) {
    if (patch[k] !== undefined && Boolean(t[k]) !== patch[k]) {
      if (patch[k]) t[k] = true;
      else delete t[k];
      changes.push({ hidden: patch[k] ? '隱藏' : '顯示', muted: patch[k] ? '靜音' : '取消靜音', solo: patch[k] ? '獨奏' : '取消獨奏', locked: patch[k] ? '鎖定' : '解鎖' }[k]);
    }
  }
  if (patch.gainDb !== undefined) {
    if (!(patch.gainDb >= -60 && patch.gainDb <= 12)) throw new OpError('音量要在 -60 到 12 dB 之間');
    if (t.kind !== 'audio') throw new OpError(`${t.id} 不是音軌，不能調音量`);
    if ((t.gainDb ?? 0) !== patch.gainDb) {
      t.gainDb = patch.gainDb;
      changes.push(`音量 ${patch.gainDb} dB`);
    }
  }
  if (patch.order !== undefined) {
    const list = layersOf(p);
    const from = list.indexOf(t);
    const to = Math.max(0, Math.min(list.length - 1, Math.round(patch.order)));
    if (from !== to) {
      list.splice(from, 1);
      list.splice(to, 0, t);
      changes.push(`移到第 ${to} 層`);
    }
  }
  return changes.map((c) => `${id} ${c}`);
}

export function removeTrack(p: Project, id: string, by: Author, force = false): string {
  const t = findTrack(p, id);
  guardTrack(t, by);
  if (t.items.length && !force) throw new OpError(`軌道 ${id} 還有 ${t.items.length} 個項目；確定要一起刪掉請加上 force`);
  p.layers = layersOf(p).filter((x) => x !== t);
  return `刪除軌道 ${id}`;
}

/** 新增項目（會修改 p）。依軌道用途補上預設值：BGM 從頭到尾循環、字卡顯示 2.5 秒 */
export function addItem(p: Project, trackId: string, item: Omit<TrackItem, 'id' | 'by'>, by: Author): TrackItem {
  const t = findTrack(p, trackId);
  guardTrack(t, by);
  if (t.kind === 'text' && !item.text) throw new OpError(`文字軌 ${t.id} 的項目需要 text`);
  if (t.kind !== 'text' && !item.src) throw new OpError(`${KIND_NAME[t.kind]}軌 ${t.id} 的項目需要 src（素材）`);
  if (t.kind === 'audio' && item.src && /^m\d+$/.test(item.src) && !p.media[item.src]?.hasAudio) {
    throw new OpError(`素材 ${item.src} 沒有聲音`);
  }
  p.counters.item = (p.counters.item ?? 0) + 1;
  const full: TrackItem = {
    ...(t.role === 'bgm' && { end: { type: 'end' as const }, loop: true }),
    ...item,
    id: `i${p.counters.item}`,
    by,
  };
  t.items.push(full);
  return full;
}

export type ItemPatch = Partial<Omit<TrackItem, 'id' | 'by'>> & { track?: string };

export function updateItem(p: Project, id: string, patch: ItemPatch, by: Author): string {
  const { track, item, index } = findItem(p, id);
  guardTrack(track, by);
  if (item.locked && by !== 'you') throw new OpError(`項目 ${id} 已被使用者鎖定，請先詢問使用者`);
  if (patch.locked !== undefined && by !== 'you') throw new OpError('只有使用者可以鎖定或解鎖項目');
  const { track: moveTo, ...rest } = patch;
  const next: TrackItem = { ...item, ...rest, by };
  for (const [k, v] of Object.entries(next)) if (v === null || v === undefined) delete (next as unknown as Record<string, unknown>)[k];
  if (moveTo && moveTo !== track.id) {
    const target = findTrack(p, moveTo);
    guardTrack(target, by);
    if (target.kind !== track.kind) throw new OpError(`不能把${KIND_NAME[track.kind]}項目移到${KIND_NAME[target.kind]}軌`);
    track.items.splice(index, 1);
    target.items.push(next);
    return `${id} 移到 ${target.id}`;
  }
  track.items[index] = next;
  return `修改 ${id}`;
}

export function removeItem(p: Project, id: string, by: Author): string {
  const { track, item, index } = findItem(p, id);
  guardTrack(track, by);
  if (item.locked && by !== 'you') throw new OpError(`項目 ${id} 已被使用者鎖定，請先詢問使用者`);
  track.items.splice(index, 1);
  return `刪除 ${id}`;
}
