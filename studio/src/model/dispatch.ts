// 唯一的寫入口：Claude（MCP）和編輯台都透過這裡修改時間軸。
import {
  addRanges,
  appendMedia,
  deleteClip,
  moveClip,
  OpError,
  type OpResult,
  setLocked,
  setSpeed,
  splitClip,
  subtractRanges,
  trimClip,
} from './ops.ts';
import { ANIM_IN, ANIM_LOOP, ANIM_NAMES, ANIM_OUT, type AnimIn, type AnimSpec } from './anim.ts';
import { BEAT_KIND_NAMES, BEAT_KINDS, type BeatKind, nearestBeat, parseBeatRange, shiftAnchor } from './beats.ts';
import { ACT_IDS, ACTS, type CaptionAct, isWordFx, TONE_IDS, TONES, type ToneId, type WordFxAct } from './capfx.ts';
import { captionSettings } from './captions.ts';
import { BUILTIN, FONT_ID, FONT_ROLE_NAMES, FONT_ROLES, type FontPick, type FontRole } from './ownfont.ts';
import { EMPHASIS, EMPHASIS_NAMES, type Emphasis } from './textstyle.ts';
import { buildPops, effectSettings } from './effects.ts';
import { normalizeLayout } from './layout.ts';
import { type Platform, PLATFORMS } from './safezone.ts';
import {
  addItem,
  addTrack,
  anchorAtFrame,
  type ItemPatch,
  mainAudioOf,
  parseAnchor,
  removeItem,
  removeTrack,
  resolveItems,
  type TrackPatch,
  updateItem,
  updateTrack,
} from './tracks.ts';
import { aloneSounds, isWordKept, parseRefs, runToRange, silenceRanges } from './transcript.ts';
import { parseStage, STAGE_KINDS } from './stage.ts';
import { arrange, type RunGain } from './reorder.ts';
import type {
  Author,
  Box,
  Grade,
  Transition,
  CaptionStyle,
  CaptionWordEdit,
  Project,
  Range,
  Settings,
  TextTemplate,
  TrackItem,
  TrackKind,
  TrackRole,
  Transcript,
} from './types.ts';

export type OpName =
  | 'cut'
  | 'remove_silence'
  | 'append_media'
  | 'reset_media'
  | 'clip_trim'
  | 'clip_split'
  | 'clip_move'
  | 'arrange'
  | 'clip_delete'
  | 'clip_lock'
  | 'clip_speed'
  | 'captions'
  | 'effects'
  | 'tracks'
  | 'items'
  | 'cover'
  | 'settings'
  | 'beats';

export const OP_NAMES: readonly OpName[] = [
  'cut',
  'remove_silence',
  'append_media',
  'reset_media',
  'clip_trim',
  'clip_split',
  'clip_move',
  'arrange',
  'clip_delete',
  'clip_lock',
  'clip_speed',
  'captions',
  'effects',
  'tracks',
  'items',
  'cover',
  'settings',
  'beats',
];

type Args = Record<string, unknown>;

const str = (a: Args, k: string): string => {
  const v = a[k];
  if (typeof v !== 'string' || !v) throw new OpError(`缺少參數 ${k}`);
  return v;
};
const num = (a: Args, k: string): number => {
  const v = a[k];
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new OpError(`參數 ${k} 必須是數字`);
  return Math.round(v);
};
const optNum = (a: Args, k: string): number | undefined => (a[k] === undefined ? undefined : num(a, k));
const strList = (a: Args, k: string): string[] => {
  const v = a[k];
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every((x) => typeof x === 'string')) throw new OpError(`參數 ${k} 必須是字串陣列`);
  return v as string[];
};

function chain(p: Project, steps: ((p: Project) => OpResult)[]): OpResult {
  let project = p;
  const summaries: string[] = [];
  let changed = false;
  for (const step of steps) {
    const r = step(project);
    project = r.project;
    if (r.changed) {
      changed = true;
      summaries.push(r.summary);
    } else if (r.summary.includes('略過')) summaries.push(r.summary);
  }
  return { project, summary: summaries.join('；') || '沒有變更', changed };
}

function rangesByMedia(p: Project, transcripts: readonly Transcript[], refs: string[]): Map<string, Range[]> {
  const out = new Map<string, Range[]>();
  for (const run of parseRefs(transcripts, refs)) {
    const t = transcripts.find((x) => x.media === run.media)!;
    const m = p.media[run.media]!;
    const list = out.get(run.media) ?? [];
    list.push(runToRange(t, run, p.fps, p.settings, m.durationFrames));
    out.set(run.media, list);
  }
  return out;
}

const CAPTION_STYLES: readonly CaptionStyle[] = ['word_pop', 'karaoke', 'static', 'bold', 'smart'];

/**
 * 字幕設定與逐字修改。edits 的 word 可以是 W00012、W00012-W00014 或 S003：
 * - text：範圍時第一個字換成新文字、其餘隱藏（修正被拆開的錯字）；null 清除修改
 * - highlight / hidden：套用到範圍內每個字
 * - break：before（強制換頁）/ join（不要自動換頁）/ auto（還原），只作用在第一個字
 * - act：隨內容變化時這個詞怎麼演（範圍算一個詞）；calm＝這一頁平講；null＝還原成自動。title：條列徽章的標題；y：這一頁的高度
 * direct：Claude 看完整支片後一次指定全部演法，換掉之前 Claude 指定的，使用者指定過的不動；auto：清掉 Claude 指定的，改用規則判斷
 * 整體設定：tone（產業調性）、phrasing（照意思斷句）、enabled、style、scale、box、textStyle（花字樣式 ID）、emphasis（強調方式）、anim（每頁進場），給 null 還原
 */
function captionsOp(p: Project, transcripts: readonly Transcript[], args: Args, by: Author): OpResult {
  const next = structuredClone(p);
  const cs = captionSettings(next);
  const changes: string[] = [];
  if (args.enabled !== undefined && cs.enabled !== (args.enabled === true)) {
    cs.enabled = args.enabled === true;
    changes.push(cs.enabled ? '開啟字幕' : '關閉字幕');
  }
  if (args.style !== undefined) {
    if (!CAPTION_STYLES.includes(args.style as CaptionStyle)) throw new OpError(`字幕樣式只能是 ${CAPTION_STYLES.join('、')}`);
    if (cs.style !== args.style) {
      changes.push(`字幕樣式 ${cs.style} → ${String(args.style)}`);
      cs.style = args.style as CaptionStyle;
    }
  }
  if (args.scale !== undefined) {
    const v = args.scale === null ? 1 : args.scale;
    if (typeof v !== 'number' || v < 0.6 || v > 2) throw new OpError('scale 要在 0.6 到 2 之間（1＝原本大小）');
    const next = v === 1 ? undefined : Math.round(v * 100) / 100;
    if (next !== cs.scale) {
      changes.push(`字幕大小 ×${next ?? 1}`);
      if (next === undefined) delete cs.scale;
      else cs.scale = next;
    }
  }
  if (args.textStyle !== undefined) {
    const v = args.textStyle === null ? undefined : styleId(args.textStyle);
    if (v !== cs.textStyle) {
      changes.push(`字幕花字 ${v ?? '預設'}`);
      if (v === undefined) delete cs.textStyle;
      else cs.textStyle = v;
    }
  }
  if (args.emphasis !== undefined) {
    if (args.emphasis !== null && !EMPHASIS.includes(args.emphasis as Emphasis)) throw new OpError(`emphasis 只能是 ${EMPHASIS.join('、')}`);
    const v = (args.emphasis ?? undefined) as Emphasis | undefined;
    if (v !== cs.emphasis) {
      changes.push(`強調字${v ? EMPHASIS_NAMES[v] : '用預設強調方式'}`);
      if (v === undefined) delete cs.emphasis;
      else cs.emphasis = v;
    }
  }
  if (args.anim !== undefined) {
    if (args.anim !== null && !ANIM_IN.includes(args.anim as AnimIn)) throw new OpError(`anim（每頁進場）只能是 ${ANIM_IN.join('、')}`);
    const v = (args.anim ?? undefined) as AnimIn | undefined;
    if (v !== cs.anim) {
      changes.push(`字幕進場 ${v ? ANIM_NAMES[v] : '預設'}`);
      if (v === undefined) delete cs.anim;
      else cs.anim = v;
    }
  }
  if (args.box !== undefined && Boolean(cs.box) !== (args.box === true)) {
    if (args.box === true) cs.box = true;
    else delete cs.box;
    changes.push(args.box === true ? '加底框' : '移除底框');
  }
  if (args.tone !== undefined) {
    if (args.tone !== null && !TONE_IDS.includes(args.tone as ToneId)) throw new OpError(`tone（產業調性）只能是 ${TONE_IDS.map((t) => `${t} ${TONES[t].name}`).join('、')}`);
    const v = (args.tone ?? undefined) as ToneId | undefined;
    if (v !== cs.tone) {
      changes.push(`字幕調性 ${v ? TONES[v].name : '自動'}`);
      if (v === undefined) delete cs.tone;
      else cs.tone = v;
    }
  }
  if (args.fonts !== undefined) {
    const want = (args.fonts ?? Object.fromEntries(FONT_ROLES.map((r) => [r, null]))) as Record<string, unknown>;
    if (typeof want !== 'object' || Object.keys(want).some((r) => !FONT_ROLES.includes(r as FontRole))) throw new OpError(`字型的用途只能是 ${FONT_ROLES.map((r) => `${r} ${FONT_ROLE_NAMES[r]}`).join('、')}`);
    const now: FontPick = { ...cs.fonts };
    for (const [role, id] of Object.entries(want) as [FontRole, unknown][]) {
      if (id === null) delete now[role];
      else if (typeof id === 'string' && (id === BUILTIN || FONT_ID.test(id))) now[role] = id;
      else throw new OpError(`沒有這款字型：${String(id)}（先匯入字體檔，用字型 ID）`);
    }
    if (JSON.stringify(now) !== JSON.stringify(cs.fonts ?? {})) {
      changes.push(`字型 ${FONT_ROLES.flatMap((r) => (now[r] ? [`${FONT_ROLE_NAMES[r]} ${now[r] === BUILTIN ? '內建' : now[r]}`] : [])).join('、') || '改回預設'}`);
      if (Object.keys(now).length) cs.fonts = now;
      else delete cs.fonts;
    }
  }
  if (args.phrasing !== undefined && Boolean(cs.phrasing) !== (args.phrasing === true)) {
    if (args.phrasing === true) cs.phrasing = true;
    else delete cs.phrasing;
    changes.push(args.phrasing === true ? '照意思斷句' : '用舊的斷句');
  }
  const wordsOf = (ref: string) =>
    parseRefs(transcripts, [ref]).flatMap((r) => transcripts.find((t) => t.media === r.media)!.words.slice(r.from, r.to).map((w) => w.id));
  const put = (id: string, e: CaptionWordEdit) => {
    const clean = Object.fromEntries(Object.entries(e).filter(([, v]) => v !== undefined)) as CaptionWordEdit;
    if (Object.keys(clean).length) cs.edits[id] = clean;
    else delete cs.edits[id];
  };
  /** 一段字指定成一個演法（act null＝拿掉） */
  const setAct = (ids: readonly string[], act: CaptionAct | null, title?: string) =>
    ids.forEach((id, i) => {
      const { act: _a, head: _h, actBy: _b, title: _t, ...rest } = cs.edits[id] ?? {};
      put(id, act === null ? rest : { ...rest, act, actBy: by, ...(i === 0 && { head: true }), ...(i === 0 && title && { title }) });
    });
  const actOf = (v: unknown): CaptionAct => {
    if (!ACT_IDS.includes(v as CaptionAct)) throw new OpError(`沒有演法「${String(v)}」。可以用：${ACT_IDS.map((a) => `${a} ${ACTS[a].name}`).join('、')}`);
    return v as CaptionAct;
  };
  if (args.direct !== undefined || args.auto === true) {
    if (args.direct !== undefined && !Array.isArray(args.direct)) throw new OpError('direct 必須是陣列：[{ word, act, title? }]');
    // 先檢查全部，再一次換掉；使用者指定過的字不動
    const plan = ((args.direct ?? []) as Args[]).map((d) => ({ ids: wordsOf(str(d, 'word')), act: actOf(d.act), ...(typeof d.title === 'string' && d.title && { title: d.title }) }));
    for (const [id, e] of Object.entries(cs.edits)) if (e.act && e.actBy !== 'you') setAct([id], null);
    const kept = plan.filter((d) => !d.ids.some((id) => cs.edits[id]?.actBy === 'you'));
    for (const d of kept) setAct(d.ids, d.act, d.title);
    if (args.direct !== undefined) {
      cs.directed = true;
      if (cs.style !== 'smart') cs.style = 'smart';
      changes.push(`指定 ${kept.length} 個演法${plan.length > kept.length ? `（${plan.length - kept.length} 個使用者已經指定過，不動）` : ''}`);
    } else {
      delete cs.directed;
      changes.push('演法改回自動判斷');
    }
  }
  const list = args.edits;
  if (list !== undefined && !Array.isArray(list)) throw new OpError('edits 必須是陣列');
  for (const raw of (list ?? []) as Args[]) {
    const ref = str(raw, 'word');
    const ids = wordsOf(ref);
    if (raw.y !== undefined && raw.y !== null && (typeof raw.y !== 'number' || raw.y < 0 || raw.y > 1)) throw new OpError('y 是畫面比例，0 到 1 之間');
    // 隨內容變化時，「強調」就是重點詞
    const act = raw.act === null ? null : raw.act !== undefined ? actOf(raw.act) : cs.style === 'smart' && raw.highlight !== undefined ? (raw.highlight === true ? 'mark' : null) : undefined;
    if (raw.break !== undefined && !['before', 'join', 'auto'].includes(String(raw.break))) {
      throw new OpError('break 只能是 before、join 或 auto');
    }
    const parts: string[] = [];
    ids.forEach((id, i) => {
      const e: CaptionWordEdit = { ...cs.edits[id] };
      if ('text' in raw) {
        if (raw.text === null || raw.text === '') {
          delete e.text;
          delete e.hidden;
        } else if (i === 0) e.text = String(raw.text);
        else e.hidden = true;
      }
      if (raw.highlight !== undefined) e.highlight = raw.highlight === true || undefined;
      if (raw.hidden !== undefined) e.hidden = raw.hidden === true || undefined;
      if (raw.y !== undefined && i === 0) e.y = raw.y === null ? undefined : (raw.y as number);
      if (raw.break !== undefined && i === 0) e.break = raw.break === 'auto' ? undefined : (raw.break as 'before' | 'join');
      put(id, e);
    });
    if (act !== undefined) setAct(ids, act, typeof raw.title === 'string' ? raw.title : undefined);
    if (raw.act !== undefined) parts.push(act ? `演法「${ACTS[act].name}」` : '演法自動');
    if (raw.y !== undefined) parts.push(raw.y === null ? '高度自動' : `高度 ${String(raw.y)}`);
    if ('text' in raw) parts.push(raw.text ? `改字「${String(raw.text)}」` : '清除改字');
    if (raw.highlight !== undefined) parts.push(raw.highlight ? '強調' : '取消強調');
    if (raw.hidden !== undefined) parts.push(raw.hidden ? '隱藏' : '取消隱藏');
    if (raw.break !== undefined) parts.push({ before: '換頁', join: '不換頁', auto: '自動換頁' }[String(raw.break)]!);
    changes.push(`${ref} ${parts.join('、')}`);
  }
  const changed = JSON.stringify(cs) !== JSON.stringify(captionSettings(p));
  next.captions = cs;
  return { project: next, summary: changed ? `字幕：${changes.join('；')}` : '沒有變更', changed };
}

const objList = (a: Args, k: string): Args[] => {
  const v = a[k];
  if (v === undefined) return [];
  if (!Array.isArray(v) || !v.every((x) => x && typeof x === 'object')) throw new OpError(`參數 ${k} 必須是物件陣列`);
  return v as Args[];
};

/** 花字樣式 ID：格式檢查（樣式存不存在由服務依 style.yaml 檢查） */
function styleId(v: unknown): string {
  if (typeof v !== 'string' || !/^[\w-]+$/.test(v)) throw new OpError('style 要是花字樣式 ID，例如 classic、neon、tag（null 還原）');
  return v;
}

/** 動畫參數 { in?, out?, loop? }；null 還原成範本預設 */
function animArg(v: unknown): AnimSpec | undefined {
  if (v === null) return undefined;
  if (!v || typeof v !== 'object') throw new OpError('anim 要是 { in?, out?, loop? }');
  const a = v as Args;
  const pick = <T extends string>(k: string, list: readonly T[]): T | undefined => {
    if (a[k] === undefined) return undefined;
    if (!list.includes(a[k] as T)) throw new OpError(`anim.${k} 只能是 ${list.join('、')}`);
    return a[k] as T;
  };
  const spec: AnimSpec = { ...(pick('in', ANIM_IN) && { in: pick('in', ANIM_IN) }), ...(pick('out', ANIM_OUT) && { out: pick('out', ANIM_OUT) }), ...(pick('loop', ANIM_LOOP) && { loop: pick('loop', ANIM_LOOP) }) };
  return Object.keys(spec).length ? spec : undefined;
}

/**
 * 畫面特效：
 * - jumpZoom：跳剪交替推近開關
 * - addPops：[{ word: 'W00033-W00036' 或 'S003', text?, zoom?, style?, fx? }] 新增爆字（預設同時推近；style 花字樣式；fx 字的特效）
 * - updatePops：[{ pop: 'X1', text?, zoom?, style?, fx? }] 修改爆字（text、style、fx 給 null 還原）
 * - removePops：['X1'] 移除爆字
 * - clipZoom：[{ clip, zoom }] 手動指定片段縮放（1–2，null 還原成自動）
 * - addFocus：[{ word, x, y, zoom, easeMs? }] 區域放大（講到這幾個字時推近到 x、y，講完拉回）；push: true 是整句慢慢推近臉（最重要的那一句，預設 1.02→1.1 倍）
 * - removeFocus：['Z1'] 移除區域放大
 * - stages：[{ word: 'S012-S013', kind, items: [{ word, art?, text?, place?, ok? }], down? }] 示意動畫，整支片一次給完（空的就是拿掉）
 */
function effectsOp(p: Project, transcripts: readonly Transcript[], args: Args, by: Author): OpResult {
  const next = structuredClone(p);
  const es = effectSettings(next);
  const changes: string[] = [];
  if (args.jumpZoom !== undefined && es.jumpZoom !== (args.jumpZoom === true)) {
    es.jumpZoom = args.jumpZoom === true;
    changes.push(es.jumpZoom ? '開啟跳剪推近' : '關閉跳剪推近');
  }
  for (const raw of objList(args, 'addPops')) {
    const ref = str(raw, 'word');
    const runs = parseRefs(transcripts, [ref]);
    if (runs.length !== 1) throw new OpError(`爆字要指定一段連續的字：${ref}`);
    const run = runs[0]!;
    const t = transcripts.find((x) => x.media === run.media)!;
    next.counters.effect = (next.counters.effect ?? 0) + 1;
    const id = `X${next.counters.effect}`;
    const text = typeof raw.text === 'string' && raw.text.trim() ? raw.text.trim() : undefined;
    const style = raw.style === undefined || raw.style === null ? undefined : styleId(raw.style);
    const fx = wordFxArg(raw.fx);
    es.pops.push({ id, from: t.words[run.from]!.id, to: t.words[run.to - 1]!.id, ...(text && { text }), zoom: raw.zoom !== false, ...(style && { style }), ...(fx && { fx }) });
    changes.push(`新增爆字 ${id}（${ref}${text ? `「${text}」` : ''}${style ? `，花字 ${style}` : ''}${fx ? `，特效 ${ACTS[fx].name}` : ''}）`);
  }
  for (const raw of objList(args, 'updatePops')) {
    const id = str(raw, 'pop');
    const pop = es.pops.find((x) => x.id === id);
    if (!pop) throw new OpError(`找不到爆字 ${id}。目前有：${es.pops.map((x) => x.id).join(', ') || '（無）'}`);
    const parts: string[] = [];
    if (raw.style !== undefined) {
      if (raw.style === null) delete pop.style;
      else pop.style = styleId(raw.style);
      parts.push(`花字 ${pop.style ?? '預設'}`);
    }
    if (raw.fx !== undefined) {
      const fx = wordFxArg(raw.fx);
      if (fx) pop.fx = fx;
      else delete pop.fx;
      parts.push(`特效 ${fx ? ACTS[fx].name : '無'}`);
    }
    if (raw.text !== undefined) {
      const text = typeof raw.text === 'string' && raw.text.trim() ? raw.text.trim() : undefined;
      if (text) pop.text = text;
      else delete pop.text;
      parts.push(text ? `文字「${text}」` : '文字跟字幕一樣');
    }
    if (raw.zoom !== undefined) {
      pop.zoom = raw.zoom === true;
      parts.push(pop.zoom ? '推近' : '不推近');
    }
    changes.push(`${id} ${parts.join('、') || '沒有變更'}`);
  }
  for (const raw of objList(args, 'addFocus')) {
    const ref = str(raw, 'word');
    const runs = parseRefs(transcripts, [ref]);
    if (runs.length !== 1) throw new OpError(`區域放大要指定一段連續的字：${ref}`);
    const run = runs[0]!;
    const t = transcripts.find((x) => x.media === run.media)!;
    const num = (k: string, lo: number, hi: number, fallback?: number) => {
      const v = raw[k] ?? fallback;
      if (typeof v !== 'number' || v < lo || v > hi) throw new OpError(`${k} 要在 ${lo} 到 ${hi} 之間`);
      return Math.round(v * 1000) / 1000;
    };
    const push = raw.push === true, zoom = push ? num('zoom', 1.04, 1.3, 1.1) : num('zoom', 1.1, 4, 2);
    const x = num('x', 0, 1);
    const y = num('y', 0, 1);
    const easeMs = raw.easeMs === undefined ? undefined : num('easeMs', 100, 2000);
    next.counters.effect = (next.counters.effect ?? 0) + 1;
    const id = `Z${next.counters.effect}`;
    es.focus = [...(es.focus ?? []), { id, from: t.words[run.from]!.id, to: t.words[run.to - 1]!.id, x, y, zoom, ...(easeMs !== undefined && !push && { easeMs }), ...(push && { push }) }];
    changes.push(`新增${push ? '慢慢推近' : '區域放大'} ${id}（${ref}，${zoom}× 到 ${Math.round(x * 100)}%, ${Math.round(y * 100)}%）`);
  }
  for (const id of strList(args, 'removeFocus')) {
    const list = es.focus ?? [];
    const i = list.findIndex((x) => x.id === id);
    if (i < 0) throw new OpError(`找不到區域放大 ${id}。目前有：${list.map((x) => x.id).join(', ') || '（無）'}`);
    list.splice(i, 1);
    if (list.length) es.focus = list;
    else delete es.focus;
    changes.push(`移除區域放大 ${id}`);
  }
  if (args.stages !== undefined) {
    const was = JSON.stringify((es.stages ?? []).map(({ id: _, ...s }) => s));
    const list = objList(args, 'stages').map((raw) => { next.counters.effect = (next.counters.effect ?? 0) + 1; return parseStage(raw, transcripts, `G${next.counters.effect}`); });
    if (JSON.stringify(list.map(({ id: _, ...s }) => s)) !== was) {
      if (list.length) es.stages = list; else delete es.stages;
      changes.push(list.length ? `示意動畫：${list.map((s) => STAGE_KINDS[s.kind].name).join('、')}` : '拿掉示意動畫');
    }
  }
  for (const id of strList(args, 'removePops')) {
    const i = es.pops.findIndex((x) => x.id === id);
    if (i < 0) throw new OpError(`找不到爆字 ${id}。目前有：${es.pops.map((x) => x.id).join(', ') || '（無）'}`);
    es.pops.splice(i, 1);
    changes.push(`移除爆字 ${id}`);
  }
  for (const raw of objList(args, 'clipZoom')) {
    const id = str(raw, 'clip');
    const clip = next.tracks.V1.find((c) => c.id === id);
    if (!clip) throw new OpError(`找不到片段 ${id}`);
    if (clip.locked && by !== 'you') throw new OpError(`片段 ${id} 已被使用者鎖定，請先詢問使用者`);
    if (raw.zoom === null) {
      delete clip.zoom;
      changes.push(`${id} 縮放改回自動`);
    } else {
      const z = raw.zoom;
      if (typeof z !== 'number' || !(z >= 1 && z <= 2)) throw new OpError('zoom 必須是 1 到 2 之間的數字（null 還原成自動）');
      clip.zoom = Math.round(z * 100) / 100;
      clip.by = by;
      changes.push(`${id} 縮放 ×${clip.zoom}`);
    }
  }
  const TRANSITIONS = ['flash', 'zoom', 'whip', 'shake', 'fade'];
  for (const raw of objList(args, 'addTransitions')) {
    const clip = str(raw, 'clip');
    const type = str(raw, 'type');
    if (!TRANSITIONS.includes(type)) throw new OpError(`轉場只能是 ${TRANSITIONS.join('、')}`);
    if (!next.tracks.V1.some((c) => c.id === clip)) throw new OpError(`找不到片段 ${clip}`);
    if (next.tracks.V1[0]?.id === clip) throw new OpError(`${clip} 是第一段，前面沒有切點`);
    const frames = typeof raw.frames === 'number' ? Math.max(2, Math.min(60, Math.round(raw.frames))) : 8;
    es.transitions = [...(es.transitions ?? []).filter((x) => x.clip !== clip), { clip, type: type as Transition['type'], frames }];
    changes.push(`${clip} 前加轉場 ${type}`);
  }
  for (const clip of strList(args, 'removeTransitions')) {
    const before = es.transitions?.length ?? 0;
    es.transitions = (es.transitions ?? []).filter((x) => x.clip !== clip);
    if (es.transitions.length === before) throw new OpError(`${clip} 前面沒有轉場`);
    changes.push(`移除 ${clip} 前的轉場`);
  }
  for (const k of ['grain', 'vignette'] as const) {
    if (args[k] === undefined) continue;
    if (args[k] === null || args[k] === 0) delete es[k];
    else if (typeof args[k] !== 'number' || (args[k] as number) < 0 || (args[k] as number) > 1) throw new OpError(`${k} 要在 0 到 1 之間`);
    else es[k] = args[k] as number;
    changes.push(`${k === 'grain' ? '顆粒' : '暗角'} ${args[k] ?? 0}`);
  }
  if (args.grade !== undefined) {
    if (args.grade === null) {
      delete next.grade;
      changes.push('移除調色');
    } else {
      const g = args.grade as Record<string, unknown>;
      const grade: Grade = { ...next.grade };
      const range = (k: keyof Grade, lo: number, hi: number) => {
        if (g[k] === undefined) return;
        if (g[k] === null) return void delete grade[k];
        if (typeof g[k] !== 'number' || (g[k] as number) < lo || (g[k] as number) > hi) throw new OpError(`${k} 要在 ${lo} 到 ${hi} 之間`);
        (grade as Record<string, unknown>)[k] = Math.round((g[k] as number) * 1000) / 1000;
      };
      if (g.lut !== undefined) {
        if (g.lut === null) delete grade.lut;
        else if (typeof g.lut !== 'string' || !g.lut.startsWith('lib:') || !g.lut.endsWith('.cube')) throw new OpError('lut 要是素材庫的 .cube 檔，例如 lib:lut/warm.cube');
        else grade.lut = g.lut;
      }
      range('lutMix', 0, 1);
      range('brightness', -0.3, 0.3);
      range('contrast', 0.5, 1.5);
      range('saturation', 0, 2);
      if (Object.keys(grade).length) next.grade = grade;
      else delete next.grade;
      changes.push(`調色 ${JSON.stringify(grade)}`);
    }
  }
  next.effects = es;
  const before = JSON.stringify([effectSettings(p), p.tracks.V1.map((c) => c.zoom), p.grade]);
  const changed = before !== JSON.stringify([es, next.tracks.V1.map((c) => c.zoom), next.grade]);
  return { project: next, summary: changed ? `特效：${changes.join('；')}` : '沒有變更', changed };
}

const ROLES: readonly TrackRole[] = ['broll', 'sticker', 'title', 'caption', 'voice', 'sfx', 'bgm'];
const KINDS: readonly TrackKind[] = ['video', 'text', 'audio'];
const TEMPLATES: readonly TextTemplate[] = ['hook', 'title', 'label', 'subtitle', 'headline'];

const optBool = (a: Args, k: string) => (a[k] === undefined ? undefined : a[k] === true);
const optStr = (a: Args, k: string) => (typeof a[k] === 'string' ? (a[k] as string) : undefined);

/**
 * 軌道：
 * - add：[{ kind?: video|text|audio, role?: broll|sticker|title|caption|voice|sfx|bgm, name? }]
 * - update：[{ track, name?, hidden?, muted?, solo?, locked?, gainDb?, order? }]
 * - remove：[{ track, force? }]
 * - mainAudio：{ gainDb?, muted? }（主軌原音 A1）
 */
function tracksOp(p: Project, args: Args, by: Author): OpResult {
  const next = structuredClone(p);
  const changes: string[] = [];
  for (const raw of objList(args, 'add')) {
    const kind = optStr(raw, 'kind') as TrackKind | undefined;
    const role = optStr(raw, 'role') as TrackRole | undefined;
    if (kind && !KINDS.includes(kind)) throw new OpError(`kind 只能是 ${KINDS.join('、')}`);
    if (role && !ROLES.includes(role)) throw new OpError(`role 只能是 ${ROLES.join('、')}`);
    const t = addTrack(next, { kind, role, name: optStr(raw, 'name') });
    changes.push(`新增軌道 ${t.id}「${t.name}」`);
  }
  for (const raw of objList(args, 'update')) {
    const patch: TrackPatch = {
      name: optStr(raw, 'name'),
      hidden: optBool(raw, 'hidden'),
      muted: optBool(raw, 'muted'),
      solo: optBool(raw, 'solo'),
      locked: optBool(raw, 'locked'),
      gainDb: typeof raw.gainDb === 'number' ? raw.gainDb : undefined,
      order: typeof raw.order === 'number' ? raw.order : undefined,
    };
    changes.push(...updateTrack(next, str(raw, 'track'), patch, by));
  }
  for (const raw of objList(args, 'remove')) changes.push(removeTrack(next, str(raw, 'track'), by, raw.force === true));
  if (args.mainAudio !== undefined) {
    const ma = mainAudioOf(next);
    const m = args.mainAudio as Args;
    if (typeof m.gainDb === 'number') {
      if (!(m.gainDb >= -60 && m.gainDb <= 12)) throw new OpError('音量要在 -60 到 12 dB 之間');
      if (ma.gainDb !== m.gainDb) changes.push(`主軌原音 ${m.gainDb} dB`);
      ma.gainDb = m.gainDb;
    }
    if (m.muted !== undefined && ma.muted !== (m.muted === true)) {
      ma.muted = m.muted === true;
      changes.push(ma.muted ? '主軌原音靜音' : '主軌原音取消靜音');
    }
    next.mainAudio = ma;
  }
  const changed = JSON.stringify([next.layers, next.mainAudio]) !== JSON.stringify([p.layers, p.mainAudio]);
  return { project: next, summary: changed ? `軌道：${changes.join('；')}` : '沒有變更', changed };
}

/** 開頭大字、字卡、爆字的特效；null＝拿掉 */
function wordFxArg(v: unknown): WordFxAct | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  if (typeof v !== 'string' || !ACT_IDS.includes(v as CaptionAct) || !isWordFx(v as CaptionAct)) throw new OpError(`字的特效（fx）只能是 ${ACT_IDS.filter(isWordFx).map((a) => `${a} ${ACTS[a].name}`).join('、')}`);
  return v as WordFxAct;
}

/** 把工具給的欄位（毫秒、錨點文字）轉成項目欄位（影格、錨點） */
function itemFields(p: Project, transcripts: readonly Transcript[], raw: Args): ItemPatch {
  const ms = (k: string) => (typeof raw[k] === 'number' ? Math.round(((raw[k] as number) / 1000) * p.fps) : undefined);
  const patch: ItemPatch = {};
  if (raw.at !== undefined) patch.start = parseAnchor(p, transcripts, raw.at as string | number, ms('offsetMs') ?? 0);
  // 編輯台拖曳：給時間軸影格，自動改掛到最近的字
  if (typeof raw.atFrame === 'number') patch.start = anchorAtFrame(p, transcripts, raw.atFrame);
  if (raw.end === null) patch.end = undefined;
  else if (raw.end !== undefined) patch.end = parseAnchor(p, transcripts, raw.end as string | number, ms('endOffsetMs') ?? 0);
  if (raw.durationMs === null) patch.duration = undefined;
  else if (raw.durationMs !== undefined) patch.duration = Math.max(1, ms('durationMs')!);
  if (raw.onCut !== undefined) {
    if (raw.onCut !== 'drop' && raw.onCut !== 'snap') throw new OpError('onCut 只能是 drop 或 snap');
    patch.onCut = raw.onCut;
  }
  if (raw.src !== undefined) {
    const src = String(raw.src);
    if (/^m\d+$/.test(src)) {
      const m = p.media[src];
      if (!m) throw new OpError(`找不到素材 ${src}`);
      if (m.status !== 'ready') throw new OpError(`素材 ${src} 還沒準備好`);
    } else if (!src.startsWith('lib:') && !src.startsWith('proj:')) {
      throw new OpError('src 要是專案素材（m2）、素材庫（lib:sfx/whoosh.wav）或專案檔案（proj:tts/v1.wav）');
    }
    patch.src = src;
  }
  if (typeof raw.srcFrames === 'number') patch.srcFrames = Math.round(raw.srcFrames);
  if (raw.trimBeforeMs !== undefined) patch.trimBefore = ms('trimBeforeMs');
  if (raw.text !== undefined) patch.text = raw.text === null ? undefined : String(raw.text);
  if (raw.template !== undefined) {
    if (!TEMPLATES.includes(raw.template as TextTemplate)) throw new OpError(`template 只能是 ${TEMPLATES.join('、')}`);
    patch.template = raw.template as TextTemplate;
  }
  if (raw.pos !== undefined) {
    if (raw.pos === null) patch.pos = undefined;
    else {
      const q = raw.pos as Partial<{ x: number; y: number }>;
      const ok = (v: unknown) => typeof v === 'number' && v >= 0 && v <= 1;
      if (!ok(q.x) || !ok(q.y)) throw new OpError('pos 要有 x、y（文字中心點，畫面比例 0–1，例如 { x: 0.5, y: 0.25 }）');
      const r4 = (v: number) => Math.round(v * 10000) / 10000;
      patch.pos = { x: r4(q.x!), y: r4(q.y!) };
    }
  }
  if (raw.scale !== undefined) {
    if (raw.scale === null) patch.scale = undefined;
    else if (typeof raw.scale !== 'number' || raw.scale < 0.3 || raw.scale > 3) throw new OpError('scale 要在 0.3 到 3 之間（1＝範本大小）');
    else patch.scale = raw.scale === 1 ? undefined : Math.round(raw.scale * 100) / 100;
  }
  if (raw.style !== undefined) patch.style = raw.style === null ? undefined : styleId(raw.style);
  if (raw.anim !== undefined) patch.anim = animArg(raw.anim);
  if (raw.fx !== undefined) patch.fx = wordFxArg(raw.fx);
  if (raw.box !== undefined) {
    if (raw.box === null) patch.box = undefined;
    else {
      const b = raw.box as Partial<Box>;
      const okNum = (v: unknown) => typeof v === 'number' && v >= -1 && v <= 2;
      if (!okNum(b.x) || !okNum(b.y) || !okNum(b.w) || !okNum(b.h) || b.w! <= 0 || b.h! <= 0) {
        throw new OpError('box 要有 x、y、w、h（畫面比例，例如 { x: 0.55, y: 0.1, w: 0.4, h: 0.3 }）');
      }
      patch.box = { x: b.x!, y: b.y!, w: b.w!, h: b.h! };
    }
  }
  if (raw.mask !== undefined) {
    if (!['none', 'rounded', 'circle'].includes(String(raw.mask))) throw new OpError('mask 只能是 none、rounded、circle');
    patch.mask = raw.mask as TrackItem['mask'];
  }
  if (raw.blend !== undefined) {
    if (!['normal', 'screen', 'multiply', 'overlay', 'lighten'].includes(String(raw.blend))) throw new OpError('blend 只能是 normal、screen、multiply、overlay、lighten');
    patch.blend = raw.blend as TrackItem['blend'];
  }
  if (raw.opacity !== undefined) {
    if (typeof raw.opacity !== 'number' || raw.opacity < 0 || raw.opacity > 1) throw new OpError('opacity 要在 0 到 1 之間');
    patch.opacity = raw.opacity;
  }
  if (raw.gainDb !== undefined) {
    if (typeof raw.gainDb !== 'number' || raw.gainDb < -60 || raw.gainDb > 12) throw new OpError('gainDb 要在 -60 到 12 之間');
    patch.gainDb = raw.gainDb;
  }
  for (const k of ['fadeInMs', 'fadeOutMs'] as const) {
    if (raw[k] !== undefined) {
      if (typeof raw[k] !== 'number' || (raw[k] as number) < 0) throw new OpError(`${k} 要是正數（毫秒）`);
      patch[k] = raw[k] as number;
    }
  }
  if (raw.loop !== undefined) patch.loop = raw.loop === true || undefined;
  if (raw.locked !== undefined) patch.locked = raw.locked === true || undefined;
  if (raw.track !== undefined) patch.track = String(raw.track);
  return patch;
}

/**
 * 項目：
 * - add：[{ track, at, offsetMs?, end?, durationMs?, onCut?, src?, text?, template?, pos?, scale?, box?, mask?, opacity?, gainDb?, fadeInMs?, fadeOutMs?, loop? }]
 *   at／end 可以用 W00123、S012、c5、start、end、0:12.5
 * - update：[{ item, …同上欄位, track?（移到另一條同種類的軌道） }]
 * - remove：['i3']
 */
function itemsOp(p: Project, transcripts: readonly Transcript[], args: Args, by: Author): OpResult {
  const next = structuredClone(p);
  const changes: string[] = [];
  for (const raw of objList(args, 'add')) {
    const track = str(raw, 'track');
    if (raw.at === undefined) throw new OpError('新增項目需要 at（掛在哪裡，例如 W00123、start）');
    const { track: _ignored, ...fields } = itemFields(next, transcripts, raw);
    const item = addItem(next, track, { ...fields, start: fields.start! }, by);
    changes.push(`${track} 新增 ${item.id}${item.text ? `「${item.text}」` : item.src ? ` ${item.src}` : ''}`);
  }
  for (const raw of objList(args, 'update')) changes.push(updateItem(next, str(raw, 'item'), itemFields(next, transcripts, raw), by));
  for (const id of strList(args, 'remove')) changes.push(removeItem(next, id, by));
  const changed = JSON.stringify(next.layers) !== JSON.stringify(p.layers);
  return { project: next, summary: changed ? `項目：${changes.join('；')}` : '沒有變更', changed };
}

/**
 * 卡點（拍點由服務分析背景音樂後補進 args）：
 * - addEffects：[{ kind: pulse|flash|shake, every?: 1|2|4, word?: 'W00010-W00030' 或 'S003'（沒有＝整支片）, amount? }]
 * - removeEffects：['B1']
 * - align：{ targets?: ['i3', 'X1'], maxMs?: 300, grid: [拍點影格], hits?: { i5: 打點離開始幾格 } }
 *   字卡、貼圖、音效（打點）、爆字移到最近的拍點；沒給 targets 就是全部（常駐標題、背景音樂、配音不動）
 * - bgmEnd：{ item, mode: song_end（音樂本身的結尾對齊影片結尾）| downbeat（影片結尾落在重拍上）, srcFrames, musicEnd?, outroFrames?, downbeats: [音樂內影格] }
 *   （musicEnd：音樂實際結束的地方；outroFrames：品牌結尾卡的長度，音樂會延長到那裡）
 */
function beatsOp(p: Project, transcripts: readonly Transcript[], args: Args, by: Author): OpResult {
  const next = structuredClone(p);
  const es = effectSettings(next);
  const changes: string[] = [];
  for (const raw of objList(args, 'addEffects')) {
    const kind = str(raw, 'kind') as BeatKind;
    if (!BEAT_KINDS.includes(kind)) throw new OpError(`kind 只能是 ${BEAT_KINDS.join('、')}`);
    const every = raw.every ?? 1;
    if (every !== 1 && every !== 2 && every !== 4) throw new OpError('every 只能是 1（每拍）、2（每兩拍）、4（每小節）');
    const range = typeof raw.word === 'string' ? parseBeatRange(transcripts, raw.word) : undefined;
    const amount = raw.amount === undefined ? undefined : raw.amount;
    if (amount !== undefined && (typeof amount !== 'number' || amount <= 0 || amount > (kind === 'shake' ? 3 : kind === 'pulse' ? 0.3 : 1))) {
      throw new OpError(`amount 超出範圍（推近 0–0.3、閃白 0–1、震動 0–3）`);
    }
    next.counters.effect = (next.counters.effect ?? 0) + 1;
    const id = `B${next.counters.effect}`;
    es.beats = [...(es.beats ?? []), { id, kind, every, ...range, ...(amount !== undefined && { amount: Math.round((amount as number) * 1000) / 1000 }) }];
    changes.push(`新增卡點 ${id}（${BEAT_KIND_NAMES[kind]}，${every === 1 ? '每拍' : every === 2 ? '每兩拍' : '每小節'}${range ? `，${raw.word}` : '，整支片'}）`);
  }
  for (const id of strList(args, 'removeEffects')) {
    const list = es.beats ?? [];
    if (!list.some((x) => x.id === id)) throw new OpError(`找不到卡點 ${id}。目前有：${list.map((x) => x.id).join(', ') || '（無）'}`);
    es.beats = list.filter((x) => x.id !== id);
    if (!es.beats.length) delete es.beats;
    changes.push(`移除卡點 ${id}`);
  }
  next.effects = es;

  if (args.align !== undefined) {
    const a = args.align as Args;
    const grid = (Array.isArray(a.grid) ? (a.grid as number[]) : []).map((frame) => ({ frame, pos: 0 }));
    if (!grid.length) throw new OpError('還沒有拍點：先在背景音樂軌放音樂（分析節拍要幾秒）');
    const max = Math.round(((typeof a.maxMs === 'number' ? a.maxMs : 300) / 1000) * p.fps);
    const hits = (a.hits ?? {}) as Record<string, number>;
    const targets = Array.isArray(a.targets) ? new Set(a.targets.map(String)) : null;
    let moved = 0;
    let far = 0;
    let total = 0;
    for (const r of resolveItems(next, transcripts)) {
      const it = r.item;
      const role = r.track.role;
      const eligible = targets
        ? targets.has(it.id)
        : (r.track.kind === 'text' && it.template !== 'headline' && it.start.type !== 'start') || role === 'sticker' || role === 'broll' || role === 'sfx';
      if (!eligible || r.state === 'missing') continue;
      if ((it.locked || r.track.locked) && by !== 'you') continue;
      const base = r.start + (hits[it.id] ?? 0);
      const beat = nearestBeat(grid, base, max);
      if (!beat) {
        far++;
        continue;
      }
      const delta = beat.frame - base;
      if (delta === 0) continue;
      it.start = shiftAnchor(it.start, delta);
      if (it.end) it.end = shiftAnchor(it.end, delta);
      it.by = by;
      moved++;
      total += Math.abs(delta);
    }
    for (const ev of buildPops(next, transcripts)) {
      if (targets && !targets.has(ev.id)) continue;
      const beat = nearestBeat(grid, ev.start, max);
      if (!beat) {
        far++;
        continue;
      }
      const delta = beat.frame - ev.start;
      if (delta === 0) continue;
      const pop = es.pops.find((x) => x.id === ev.id)!;
      const shift = (pop.shift ?? 0) + delta;
      if (shift) pop.shift = shift;
      else delete pop.shift;
      moved++;
      total += Math.abs(delta);
    }
    changes.push(
      moved
        ? `${moved} 個對齊到最近的拍點（平均移動 ${Math.round(((total / moved) * 1000) / p.fps)} 毫秒）${far ? `；${far} 個離拍點太遠（超過 ${Math.round((max * 1000) / p.fps)} 毫秒）沒動` : ''}`
        : far
          ? `${far} 個離拍點太遠，沒有移動`
          : '都已經在拍點上',
    );
  }

  if (args.bgmEnd !== undefined) {
    const b = args.bgmEnd as Args;
    const id = str(b, 'item');
    const r = resolveItems(next, transcripts).find((x) => x.item.id === id);
    if (!r || r.track.kind !== 'audio') throw new OpError(`找不到音樂項目 ${id}`);
    if (r.item.locked && by !== 'you') throw new OpError(`項目 ${id} 已被使用者鎖定，請先詢問使用者`);
    // 有品牌結尾卡時音樂會延長到結尾卡結束：要對齊的是整支成品的結尾
    const dur = r.end - r.start + (typeof b.outroFrames === 'number' ? b.outroFrames : 0);
    // 音樂實際結束的地方（檔案後面常有一段靜音）；沒有就用檔案長度
    const src = typeof b.musicEnd === 'number' ? b.musicEnd : typeof b.srcFrames === 'number' ? b.srcFrames : 0;
    let trim: number;
    if (b.mode === 'song_end') {
      if (src <= dur) throw new OpError('音樂比這段還短，沒辦法讓音樂結尾對齊影片結尾（可以改用循環）');
      trim = src - dur;
      // 音樂自己會收尾：淡出縮短，不然最後一段會被淡到聽不見
      if ((r.item.fadeOutMs ?? 0) > 500) r.item.fadeOutMs = 500;
      changes.push(`${id} 音樂結尾對齊影片結尾（從音樂 ${(trim / p.fps).toFixed(1)} 秒開始，淡出縮短成 0.5 秒）`);
    } else if (b.mode === 'downbeat') {
      const downs = Array.isArray(b.downbeats) ? (b.downbeats as number[]) : [];
      const cur = r.item.trimBefore ?? 0;
      const cands = downs.map((d) => d - dur).filter((t) => t >= 0 && t + dur <= (src || Infinity));
      if (!cands.length) throw new OpError('找不到可以讓影片結尾落在重拍上的位置（音樂太短或沒有拍點）');
      trim = cands.toSorted((x, y) => Math.abs(x - cur) - Math.abs(y - cur))[0]!;
      changes.push(trim === cur ? `${id} 影片結尾已經落在重拍上` : `${id} 調整音樂起點，影片結尾落在重拍上（從音樂 ${(trim / p.fps).toFixed(1)} 秒開始）`);
    } else throw new OpError('mode 只能是 song_end 或 downbeat');
    r.item.trimBefore = trim || undefined;
    if (!r.item.trimBefore) delete r.item.trimBefore;
    delete r.item.loop;
    r.item.by = by;
  }

  const changed = JSON.stringify([next.effects, next.layers]) !== JSON.stringify([p.effects, p.layers]);
  return { project: next, summary: changed ? `卡點：${changes.join('；')}` : `沒有變更${changes.length ? `（${changes.join('；')}）` : ''}`, changed };
}

export function applyOp(p: Project, transcripts: readonly Transcript[], op: string, args: Args, by: Author): OpResult {
  switch (op as OpName) {
    case 'cut': {
      const remove = strList(args, 'remove');
      const restore = strList(args, 'restore');
      if (!remove.length && !restore.length) throw new OpError('cut 需要 remove 或 restore');
      const steps: ((p: Project) => OpResult)[] = [];
      for (const [media, ranges] of rangesByMedia(p, transcripts, restore)) {
        steps.push((q) => addRanges(q, media, ranges, by));
      }
      for (const [media, ranges] of rangesByMedia(p, transcripts, remove)) {
        steps.push((q) => subtractRanges(q, media, ranges, by));
      }
      return chain(p, steps);
    }
    case 'remove_silence': {
      const settings: Settings = {
        ...p.settings,
        ...(optNum(args, 'maxGapMs') !== undefined && { maxGapMs: num(args, 'maxGapMs') }),
        ...(optNum(args, 'padHeadMs') !== undefined && { padHeadMs: num(args, 'padHeadMs') }),
        ...(optNum(args, 'padTailMs') !== undefined && { padTailMs: num(args, 'padTailMs') }),
      };
      const only = typeof args.media === 'string' ? args.media : undefined;
      const targets = transcripts.filter((t) => !only || t.media === only);
      if (!targets.length) throw new OpError('沒有可用的逐字稿，請先轉錄');
      return chain(
        p,
        targets.map((t) => (q: Project) => {
          const m = q.media[t.media]!;
          // 單獨一聲「嗯」「哦」和停頓一起剪
          const alone = args.alone === false ? [] : aloneSounds(t).filter((x) => isWordKept(q, t, t.words.find((w) => w.id === x)!));
          const r = subtractRanges(q, t.media, silenceRanges(t, q.fps, settings, m.durationFrames, alone), by);
          return alone.length && r.changed ? { ...r, summary: `${r.summary}；單獨出現的語助詞一起剪了：${alone.map((x) => `${x}「${t.words.find((w) => w.id === x)!.text}」`).join('、')}（要留就用 cut 的 restore 加回來）` } : r;
        }),
      );
    }
    case 'append_media':
      return appendMedia(p, str(args, 'media'), by);
    case 'reset_media': {
      const media = str(args, 'media');
      const m = p.media[media];
      if (!m) throw new OpError(`找不到素材 ${media}`);
      const locked = p.tracks.V1.filter((c) => c.media === media && c.locked);
      if (locked.length && by !== 'you') throw new OpError(`素材 ${media} 有鎖定片段，請先詢問使用者`);
      const cleared: Project = structuredClone(p);
      cleared.tracks.V1 = cleared.tracks.V1.filter((c) => c.media !== media);
      const r = appendMedia(cleared, media, by);
      return { ...r, summary: `把 ${m.name} 還原成完整一段` };
    }
    case 'clip_trim':
      return trimClip(p, str(args, 'clip'), { in: optNum(args, 'in'), out: optNum(args, 'out') }, by);
    case 'clip_split':
      return splitClip(p, str(args, 'clip'), num(args, 'at'), by);
    case 'clip_move':
      return moveClip(p, str(args, 'clip'), num(args, 'to'), by);
    case 'arrange':
      return arrange(p, transcripts, strList(args, 'order'), by, Array.isArray(args.gains) ? (args.gains as RunGain[]) : []);
    case 'clip_delete':
      return deleteClip(p, str(args, 'clip'), by);
    case 'clip_lock':
      return setLocked(p, str(args, 'clip'), args.locked !== false, by);
    case 'clip_speed': {
      const v = args.speed;
      if (typeof v !== 'number') throw new OpError('參數 speed 必須是數字');
      return setSpeed(p, str(args, 'clip'), v, by);
    }
    case 'captions':
      return captionsOp(p, transcripts, args, by);
    case 'effects':
      return effectsOp(p, transcripts, args, by);
    case 'tracks':
      return tracksOp(p, args, by);
    case 'items':
      return itemsOp(p, transcripts, args, by);
    case 'beats':
      return beatsOp(p, transcripts, args, by);
    case 'cover': {
      const next = structuredClone(p);
      const prev = p.cover;
      const at = args.at !== undefined ? parseAnchor(next, transcripts, args.at as string | number) : prev?.at;
      const title = args.title !== undefined ? (args.title === null ? '' : String(args.title).trim()) : (prev?.title ?? '');
      const subtitle = args.subtitle !== undefined ? (args.subtitle === null ? undefined : String(args.subtitle).trim() || undefined) : prev?.subtitle;
      if (!at) throw new OpError('封面需要 at（用哪個畫面，例如 W00123、0:03.5）');
      if (title.length > 30) throw new OpError('封面標題太長（最多 30 字）');
      next.cover = { at, title, ...(subtitle && { subtitle }) };
      const changed = JSON.stringify(next.cover) !== JSON.stringify(prev);
      return { project: next, summary: changed ? `封面：${title || '（無標題）'}` : '沒有變更', changed };
    }
    case 'settings': {
      const next = structuredClone(p);
      const changes: string[] = [];
      for (const k of ['padHeadMs', 'padTailMs', 'maxGapMs', 'cutFadeMs'] as const) {
        const v = optNum(args, k);
        if (v !== undefined && v >= 0 && next.settings[k] !== v) {
          changes.push(`${k} ${next.settings[k]} → ${v}`);
          next.settings[k] = v;
        }
      }
      if (args.reframe !== undefined) {
        if (args.reframe !== 'center' && args.reframe !== 'track') throw new OpError('reframe 只能是 center（置中裁切）或 track（跟著人臉／主體）');
        if ((next.settings.reframe ?? 'center') !== args.reframe) {
          changes.push(`轉直式 ${next.settings.reframe ?? 'center'} → ${args.reframe}`);
          next.settings.reframe = args.reframe;
        }
      }
      if (args.commercial !== undefined && Boolean(next.settings.commercial) !== (args.commercial === true)) {
        next.settings.commercial = args.commercial === true;
        changes.push(next.settings.commercial ? '標記為營利頻道（輸出前檢查素材授權）' : '取消營利頻道標記');
      }
      if (args.avoidFaces !== undefined && (next.settings.avoidFaces ?? true) !== (args.avoidFaces === true)) {
        next.settings.avoidFaces = args.avoidFaces === true;
        changes.push(next.settings.avoidFaces ? '字幕避開人臉' : '字幕不避開人臉');
      }
      if (args.balanceVoice !== undefined && (next.settings.balanceVoice ?? true) !== (args.balanceVoice === true)) {
        next.settings.balanceVoice = args.balanceVoice === true;
        changes.push(next.settings.balanceVoice ? '左右聲道不平均時自動置中' : '左右聲道維持原樣，不自動置中');
      }
      if (args.platform !== undefined) {
        const v = args.platform === null ? undefined : String(args.platform);
        if (v !== undefined && !PLATFORMS.some(([k]) => k === v)) throw new OpError(`platform 只能是 ${PLATFORMS.map(([k]) => k).join('、')}`);
        if (next.settings.platform !== v) {
          changes.push(`發布平台：${v ? PLATFORMS.find(([k]) => k === v)![1] : '依 style.yaml'}`);
          if (v) next.settings.platform = v as Platform;
          else delete next.settings.platform;
        }
      }
      if (args.layout !== undefined) {
        if (args.layout === null || args.layout === 'full') {
          if (next.settings.layout) changes.push('版型：全螢幕');
          delete next.settings.layout;
        } else {
          if (typeof args.layout !== 'object') throw new OpError('layout 要是物件（aspect、width、y、background、radius）或 null（全螢幕）');
          let lay;
          try {
            lay = normalizeLayout(args.layout as Record<string, unknown>, next.settings.layout);
          } catch (err) {
            throw new OpError(err instanceof Error ? err.message : String(err));
          }
          if (JSON.stringify(lay) !== JSON.stringify(next.settings.layout)) {
            changes.push(`版型：框式（${lay.aspect}、寬 ${Math.round(lay.width * 100)}%、背景 ${lay.background}）`);
            next.settings.layout = lay;
          }
        }
      }
      if (args.brand !== undefined) {
        // 品牌標記：{ watermark?, outro? }，null 全部關掉
        const b = (args.brand ?? {}) as Args;
        const cur = { ...next.settings.brand };
        for (const [k, name] of [
          ['watermark', '角落 logo'],
          ['outro', '品牌片尾'],
        ] as const) {
          const v = args.brand === null ? false : b[k];
          if (v === undefined || Boolean(cur[k]) === (v === true)) continue;
          if (v === true) cur[k] = true;
          else delete cur[k];
          changes.push(`${v === true ? '加上' : '拿掉'}${name}`);
        }
        // 結尾 CTA：{ keyword?, text?, sub? }；null 拿掉（brand: null 也一起拿掉）
        const ctaArg = args.brand === null ? null : b.cta;
        if (ctaArg !== undefined) {
          if (ctaArg === null) {
            if (cur.cta) changes.push('拿掉結尾 CTA');
            delete cur.cta;
          } else {
            if (typeof ctaArg !== 'object' || Array.isArray(ctaArg)) throw new OpError('cta 要是 { keyword, text, sub }');
            const c = { ...cur.cta };
            for (const k of ['keyword', 'text', 'sub'] as const) {
              const v = (ctaArg as Args)[k];
              if (v === undefined) continue;
              if (v === null || v === '') delete c[k];
              else if (typeof v !== 'string') throw new OpError(`cta.${k} 要是文字`);
              else c[k] = v.trim();
            }
            if (JSON.stringify(c) !== JSON.stringify(cur.cta ?? {})) {
              changes.push(`結尾 CTA：${[c.keyword && `關鍵字「${c.keyword}」`, c.text && `「${c.text}」`, c.sub && `小字「${c.sub}」`].filter(Boolean).join('、') || '用預設'}`);
            }
            if (Object.keys(c).length) cur.cta = c;
            else delete cur.cta;
          }
        }
        if (Object.keys(cur).length) next.settings.brand = cur;
        else delete next.settings.brand;
      }
      if (args.fit !== undefined) {
        if (args.fit !== 'fill' && args.fit !== 'fit') throw new OpError('fit 只能是 fill（裁切填滿）或 fit（補黑邊）');
        if (next.settings.fit !== args.fit) {
          changes.push(`fit ${next.settings.fit} → ${args.fit}`);
          next.settings.fit = args.fit;
        }
      }
      return { project: next, summary: changes.length ? `設定：${changes.join('、')}` : '沒有變更', changed: changes.length > 0 };
    }
    default:
      throw new OpError(`未知的操作 ${op}。可用：${OP_NAMES.join(', ')}`);
  }
}
