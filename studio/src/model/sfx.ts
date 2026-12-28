// 自動配音效：hook／標題字卡配「咻」、爆字配「啵」、點擊配點擊音，字的特效配自己的音。附近已有音效就跳過，並遵守每分鐘上限（點擊不算）。
// 同用途的音效從素材庫輪流挑、不連續重複，非招牌音加一點音量變化（brand/motion.yaml 的 sfx_variation）。純函式。
import { ACTS, cardTurn, type WordFxAct } from './capfx.ts';
import { effectSettings } from './effects.ts';
import { timelineDuration } from './ops.ts';
import { layersOf, resolveAnchor } from './tracks.ts';
import type { Anchor, Project, Transcript } from './types.ts';

export type SfxEvent = 'hook' | 'title' | 'pop' | 'tap' | 'cue' | 'act';

export interface SfxPlan {
  kind: SfxEvent;
  /** items_edit 用的錨點文字與偏移 */
  at: string;
  offsetMs?: number;
  frame: number;
  label: string;
  /** cue：素材庫音效的用途（例 whoosh、pop），從同用途的音挑 */
  role?: string;
  /** act：這種演法的音量 */
  gainDb?: number;
}

/** 字幕演法要的音效（capfx.ts 的 fxCues）；word：掛在哪個字上，剪輯改了會跟著走 */
export type ActCue = { frame: number; role: string; gainDb: number; label: string; word?: string; offset?: number };

/** 有特效的字卡、爆字（出現、收掉的影格） */
export type FxCard = { id: string; start: number; end: number; text: string; fx: WordFxAct };

/** 錨點轉回 items_edit 的 at／offsetMs */
export function anchorSpec(a: Anchor, fps: number): { at: string; offsetMs?: number } {
  const off = 'offset' in a && a.offset ? { offsetMs: Math.round((a.offset / fps) * 1000) } : {};
  switch (a.type) {
    case 'word':
      return { at: a.word, ...off };
    case 'clip':
      return { at: a.clip, ...off };
    case 'start':
    case 'end':
      return { at: a.type, ...off };
    case 'time':
      return { at: String(a.frame) };
  }
}

export function planAutoSfx(
  p: Project,
  transcripts: readonly Transcript[],
  opts: { kinds: readonly SfxEvent[]; maxPerMinute: number; nearMs?: number; taps?: readonly number[]; cues?: readonly { t: number; role: string }[]; acts?: readonly ActCue[]; cards?: readonly FxCard[] },
): SfxPlan[] {
  const fps = p.fps;
  const near = Math.round(((opts.nearMs ?? 300) / 1000) * fps);
  const events: SfxPlan[] = [];
  // 開頭大字、字卡、爆字的特效配自己的音；一出現就演的（砸下來、故障），原本的「咻」「啵」就不放
  const cards = opts.kinds.includes('act') ? (opts.cards ?? []) : [];
  const own = new Set(cards.filter((c) => ACTS[c.fx].fx.ends === 'now').map((c) => c.id));
  const starts = new Map<string, Anchor>([
    ...layersOf(p).flatMap((t) => t.items.map((it) => [it.id, it.start] as const)),
    ...effectSettings(p).pops.map((x) => [x.id, { type: 'word', word: x.from, ...(x.shift && { offset: x.shift }) }] as const),
  ]);
  const fxActs = cards.flatMap((c): ActCue[] => {
    const from = starts.get(c.id);
    return ACTS[c.fx].sfx.map((x) => {
      const turn = 'at' in x && x.at === 'turn' ? Math.round(cardTurn(c.fx, c.text, (c.end - c.start) / fps).at * fps) : 0;
      const at = from && from.type !== 'time' ? { word: anchorSpec(from, fps).at, offset: (from.offset ?? 0) + turn } : {};
      return { frame: c.start + turn, role: x.role, gainDb: x.gainDb, label: `${ACTS[c.fx].name}「${c.text.replaceAll('\n', ' ')}」`, ...at };
    });
  });
  // hook 與標題字卡（文字軌，第二字幕不算）
  for (const t of layersOf(p).filter((x) => x.kind === 'text' && x.role !== 'caption' && !x.hidden)) {
    for (const it of t.items) {
      const kind: SfxEvent = it.template === 'hook' ? 'hook' : 'title';
      if (it.template && it.template !== 'hook' && it.template !== 'title') continue;
      if (!opts.kinds.includes(kind) || own.has(it.id)) continue;
      const r = resolveAnchor(p, transcripts, it.start, it.onCut ?? 'snap');
      if (r.state === 'missing') continue;
      events.push({ kind, ...anchorSpec(it.start, fps), frame: Math.max(0, r.frame), label: `${it.id}「${it.text ?? ''}」` });
    }
  }
  // 爆字
  if (opts.kinds.includes('pop')) {
    for (const pop of effectSettings(p).pops) {
      if (own.has(pop.id)) continue;
      const r = resolveAnchor(p, transcripts, { type: 'word', word: pop.from }, 'drop');
      if (r.state === 'missing') continue;
      events.push({ kind: 'pop', at: pop.from, frame: r.frame, label: `爆字 ${pop.id}` });
    }
  }
  // 已經有音效的位置（音效掛的位置，不含對齊打點的偏移）
  const existing: number[] = [];
  for (const t of layersOf(p).filter((x) => x.role === 'sfx')) {
    for (const it of t.items) {
      const r = resolveAnchor(p, transcripts, { ...it.start, ...('offset' in it.start && { offset: 0 }) } as Anchor, it.onCut ?? 'snap');
      if (r.state !== 'missing') existing.push(r.frame);
    }
  }
  const minutes = timelineDuration(p) / fps / 60;
  let budget = Math.max(1, Math.ceil(minutes * opts.maxPerMinute)) - existing.length;
  const order: SfxEvent[] = ['hook', 'title', 'pop'];
  const plan: SfxPlan[] = [];
  for (const e of events.toSorted((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.frame - b.frame)) {
    if (budget <= 0) break;
    if ([...existing, ...plan.map((x) => x.frame)].some((f) => Math.abs(f - e.frame) <= near)) continue;
    plan.push(e);
    budget -= 1;
  }
  // 字幕演法：每種配自己的音。密度已經由字幕的節奏規則管，所以另外算上限（每分鐘 24 個），附近有音效就讓開
  if (opts.kinds.includes('act')) {
    let left = Math.max(2, Math.ceil(minutes * 24));
    for (const a of [...fxActs, ...(opts.acts ?? [])]) {
      if (left <= 0) break;
      if ([...existing, ...plan.map((x) => x.frame)].some((f) => Math.abs(f - a.frame) <= near)) continue;
      plan.push({
        kind: 'act',
        role: a.role,
        gainDb: a.gainDb,
        at: a.word ?? `${(a.frame / fps).toFixed(3)}s`,
        ...(a.word && a.offset && { offsetMs: Math.round((a.offset / fps) * 1000) }),
        frame: a.frame,
        label: a.label,
      });
      left -= 1;
    }
  }
  // 點擊：功能音，每次都要有（不算每分鐘上限、不因附近有音效而跳過；同一格已經有就不重複放）
  if (opts.kinds.includes('tap')) {
    for (const sec of opts.taps ?? []) {
      const frame = Math.round(sec * fps);
      if ([...existing, ...plan.filter((x) => x.kind === 'tap').map((x) => x.frame)].some((f) => Math.abs(f - frame) <= 1)) continue;
      plan.push({ kind: 'tap', at: `${(frame / fps).toFixed(3)}s`, frame, label: `點擊 ${sec.toFixed(2)}s` });
    }
  }
  // 事件表（例：kit/render-talk.mjs 的 events.json）：每個事件照用途配，不算每分鐘上限；同一格已經有音效就不重複放
  if (opts.kinds.includes('cue')) {
    for (const c of opts.cues ?? []) {
      if (!c.role || !Number.isFinite(c.t) || c.t < 0) continue;
      const frame = Math.round(c.t * fps);
      // 已經有的音效掛的位置會因為打點偏移（hitMs）提早幾格，所以和既有音效比時放寬到 0.2 秒；同用途的事件之間還是 1 格
      const win = Math.round(0.2 * fps);
      if (existing.some((f) => Math.abs(f - frame) <= win) || plan.some((x) => x.kind === 'cue' && x.role === c.role && Math.abs(x.frame - frame) <= 1)) continue;
      plan.push({ kind: 'cue', role: c.role, at: `${(frame / fps).toFixed(3)}s`, frame, label: `${c.role} ${c.t.toFixed(2)}s` });
    }
  }
  return plan.toSorted((a, b) => a.frame - b.frame);
}

/** 功能音（比人聲低 15–20 dB）；其他是標點音（brand/motion.yaml 的 sfx_roles） */
export const FUNCTIONAL_ROLES: readonly string[] = ['tap', 'type', 'notify', 'shutter'];

/** 素材庫裡的音效（挑變體用） */
export interface SfxCandidate {
  id: string;
  roles: readonly string[];
  signature?: boolean;
  /** 標了「不可發布」的測試音 */
  unpublishable?: boolean;
}

export interface SfxPick {
  src: string;
  /** 隨機音量變化（dB），加在事件音量上；招牌音、指定檔案是 0 */
  jitterDb: number;
  /** 用了不可發布的測試音、或找不到這個用途的音 */
  warn?: string;
}

/**
 * 依序幫每個事件挑音效。spec 是 role:tap（同用途輪流挑：用得最少的優先、不和上一次同一個檔）或 lib:…（指定檔案）。
 * 有可發布的音就不挑測試音；只有測試音時照用但回報 warn。音量變化用固定的序列，同一份計畫每次結果一樣。
 */
export function pickSfxVariants(specs: readonly string[], pool: readonly SfxCandidate[], jitterDb = 0): SfxPick[] {
  const uses = new Map<string, number>();
  const last = new Map<string, string>();
  const JITTER = [0, -1, 0.6, 1, -0.6, -0.3, 0.3];
  let n = 0;
  return specs.map((spec) => {
    if (!spec.startsWith('role:')) {
      const c = pool.find((x) => x.id === spec);
      return { src: spec, jitterDb: 0, ...(c?.unpublishable && { warn: `${spec} 是不可發布的測試音` }) };
    }
    const role = spec.slice(5);
    const all = pool.filter((x) => x.roles.includes(role));
    const ok = all.filter((x) => !x.unpublishable);
    const cands = (ok.length ? ok : all).toSorted((a, b) => a.id.localeCompare(b.id));
    if (!cands.length) return { src: '', jitterDb: 0, warn: `素材庫沒有用途是 ${role} 的音效` };
    const prev = last.get(role);
    const pickable = cands.length > 1 ? cands.filter((x) => x.id !== prev) : cands;
    const pick = pickable.reduce((best, x) => ((uses.get(x.id) ?? 0) < (uses.get(best.id) ?? 0) ? x : best));
    uses.set(pick.id, (uses.get(pick.id) ?? 0) + 1);
    last.set(role, pick.id);
    const jitter = pick.signature ? 0 : Math.round(JITTER[n++ % JITTER.length]! * jitterDb * 10) / 10;
    return { src: pick.id, jitterDb: jitter, ...(!ok.length && { warn: `用途 ${role} 只有不可發布的測試音（${pick.id}）` }) };
  });
}
