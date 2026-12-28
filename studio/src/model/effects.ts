// 畫面特效：跳剪交替推近、爆字。和字幕一樣由時間軸推導，修改以片段或字 ID 記錄。純函式。
import { ACTS, cardNeeds, type WordFxAct } from './capfx.ts';
import { buildFocus } from './focus.ts';
import { captionSettings, displayText, timelineWords } from './captions.ts';
import { layout } from './ops.ts';
import { fmtTime, joinWords } from './transcript.ts';
import type { EffectSettings, Project, Transcript, Transition } from './types.ts';

export const DEFAULT_EFFECTS: EffectSettings = { jumpZoom: true, pops: [] };

export function effectSettings(p: Project): EffectSettings {
  return { ...DEFAULT_EFFECTS, ...p.effects, pops: [...(p.effects?.pops ?? [])] };
}

/** 規則（來自 brand/style.yaml 的 effects） */
export interface EffectRules {
  /** 跳剪交替的兩個縮放倍率 */
  zoomScales: [number, number];
  /** 比這短的片段不換縮放（避免畫面一直跳） */
  minClipMs: number;
  /** 爆字最少顯示多久 */
  popMinMs: number;
  /** 最後一個字講完後再停留多久 */
  popHoldMs: number;
  /** 爆字時鏡頭推近的幅度（0.15 = 放大 15%） */
  punchAmount: number;
}

export const DEFAULT_EFFECT_RULES: EffectRules = {
  zoomScales: [1, 1.12],
  minClipMs: 400,
  popMinMs: 800,
  popHoldMs: 250,
  punchAmount: 0.15,
};

export interface Framing {
  clip: string;
  from: number;
  duration: number;
  scale: number;
  /** 手動指定或自動推導 */
  manual: boolean;
}

/**
 * 跳剪交替推近：同一段素材被剪開的地方，前後兩段用不同縮放，藏住跳接。
 * 換到另一段素材（真的換鏡頭）就回到基本縮放；太短的片段沿用前一段，避免閃。
 */
export function computeFraming(p: Project, rules: EffectRules = DEFAULT_EFFECT_RULES): Framing[] {
  const { jumpZoom } = effectSettings(p);
  const [base, alt] = rules.zoomScales;
  const minFrames = (rules.minClipMs / 1000) * p.fps;
  const out: Framing[] = [];
  let useAlt = false;
  let prevMedia: string | undefined;
  for (const c of layout(p)) {
    const duration = c.end - c.start;
    if (c.zoom !== undefined) {
      useAlt = Math.abs(c.zoom - alt) < Math.abs(c.zoom - base);
      out.push({ clip: c.id, from: c.start, duration, scale: c.zoom, manual: true });
    } else {
      if (!jumpZoom || c.media !== prevMedia) useAlt = false;
      else if (duration >= minFrames) useAlt = !useAlt;
      out.push({ clip: c.id, from: c.start, duration, scale: jumpZoom && useAlt ? alt : base, manual: false });
    }
    prevMedia = c.media;
  }
  return out;
}

export interface TransitionEvent {
  clip: string;
  type: Transition['type'];
  /** 切點（時間軸影格） */
  at: number;
  frames: number;
}

/** 切點轉場：只取時間軸上還在、而且不是第一段的片段 */
export function buildTransitions(p: Project): TransitionEvent[] {
  const placed = layout(p);
  return (effectSettings(p).transitions ?? []).flatMap((t) => {
    const c = placed.find((x) => x.id === t.clip);
    if (!c || c.index === 0) return [];
    return [{ clip: t.clip, type: t.type, at: c.start, frames: t.frames }];
  });
}

export interface PopEvent {
  id: string;
  start: number;
  end: number;
  text: string;
  zoom: boolean;
  /** 原本指定的字 ID 範圍，給 Claude 對照 */
  from: string;
  to: string;
  /** 花字樣式 ID */
  style?: string;
  /** 字的特效 */
  fx?: WordFxAct;
}

/** 爆字事件：只取時間軸上還保留的字；全部被剪掉的爆字不會出現 */
export function buildPops(p: Project, transcripts: readonly Transcript[], rules: EffectRules = DEFAULT_EFFECT_RULES): PopEvent[] {
  const { pops } = effectSettings(p);
  if (!pops.length) return [];
  const { edits } = captionSettings(p);
  const placed = timelineWords(p, transcripts);
  const total = layout(p).at(-1)?.end ?? 0;
  const minFrames = Math.round((rules.popMinMs / 1000) * p.fps);
  const hold = Math.round((rules.popHoldMs / 1000) * p.fps);
  const events: PopEvent[] = [];
  for (const pop of pops) {
    const t = transcripts.find((x) => x.words.some((w) => w.id === pop.from));
    if (!t) continue;
    const a = t.words.findIndex((w) => w.id === pop.from);
    const b = t.words.findIndex((w) => w.id === pop.to);
    const ids = new Set(t.words.slice(a, b + 1).map((w) => w.id));
    const kept = placed.filter((w) => ids.has(w.id)).toSorted((x, y) => x.start - y.start);
    if (!kept.length) continue;
    const start = Math.max(0, kept[0]!.start + (pop.shift ?? 0));
    // 有特效的多停一下：先看清楚字，再演完
    const least = pop.fx ? Math.max(minFrames, Math.ceil((cardNeeds(pop.fx) + 0.4) * p.fps)) : minFrames;
    const end = Math.min(total, Math.max(start + least, kept.at(-1)!.end + hold + (pop.shift ?? 0)));
    // 預設文字和字幕一致：用改過的字、略過字幕裡隱藏的字
    const visible = kept.filter((w) => !edits[w.id]?.hidden);
    const text = pop.text ?? joinWords(visible.map((w) => displayText(edits[w.id]?.text ?? w.raw)));
    if (!text) continue;
    events.push({ id: pop.id, start, end, text, zoom: pop.zoom, from: pop.from, to: pop.to, ...(pop.style && { style: pop.style }), ...(pop.fx && { fx: pop.fx }) });
  }
  return events.toSorted((x, y) => x.start - y.start);
}

/** Claude 讀的特效清單 */
export function effectLines(p: Project, transcripts: readonly Transcript[], rules: EffectRules = DEFAULT_EFFECT_RULES): string[] {
  const es = effectSettings(p);
  const framing = computeFraming(p, rules);
  const zoomed = framing.filter((f) => f.scale !== 1 || f.manual);
  const g = p.grade;
  const lines = [`跳剪推近：${es.jumpZoom ? `開啟（${rules.zoomScales.join(' ↔ ')}）` : '關閉'}｜推近的片段 ${zoomed.length}/${framing.length}`];
  for (const f of zoomed) {
    lines.push(`  ${f.clip} [${fmtTime(f.from / p.fps)}] ×${f.scale}${f.manual ? '（手動）' : ''}`);
  }
  lines.push(
    `調色：${g ? [g.lut && `LUT ${g.lut}${g.lutMix !== undefined ? ` ${Math.round(g.lutMix * 100)}%` : ''}`, g.brightness && `亮度 ${g.brightness}`, g.contrast && `對比 ${g.contrast}`, g.saturation !== undefined && `飽和度 ${g.saturation}`].filter(Boolean).join('、') : '無'}`,
  );
  const trans = buildTransitions(p);
  const TYPE: Record<string, string> = { flash: '閃白', zoom: '推近模糊', whip: '甩鏡', shake: '震動', fade: '黑場' };
  if (trans.length) lines.push(`轉場：${trans.map((x) => `${x.clip} 前 ${TYPE[x.type]}（${fmtTime(x.at / p.fps)}）`).join('、')}`);
  if (es.grain || es.vignette) lines.push(`質感：${[es.grain && `顆粒 ${es.grain}`, es.vignette && `暗角 ${es.vignette}`].filter(Boolean).join('、')}`);
  const focus = buildFocus(p, transcripts);
  if ((es.focus ?? []).length) {
    lines.push(`區域放大：${es.focus!.length} 個${focus.length < es.focus!.length ? `（${es.focus!.length - focus.length} 個的字已被剪掉，不會出現）` : ''}`);
    for (const f of focus) lines.push(`  ${f.id} [${fmtTime(f.start / p.fps)}–${fmtTime(f.end / p.fps)}] ${f.push ? `慢慢推近 ${f.push.open}→` : ''}${f.zoom}× 到 (${f.x}, ${f.y})  (${f.from === f.to ? f.from : `${f.from}–${f.to}`})`);
  }
  if (es.beats?.length) lines.push(`卡點特效：${es.beats.length} 個（細節用 beats 查詢）`);
  const events = buildPops(p, transcripts, rules);
  lines.push(`爆字：${es.pops.length} 個${events.length < es.pops.length ? `（${es.pops.length - events.length} 個的字已被剪掉，不會出現）` : ''}`);
  for (const e of events) {
    lines.push(`  ${e.id} [${fmtTime(e.start / p.fps)}–${fmtTime(e.end / p.fps)}] ${e.text}${e.zoom ? '＋推近' : ''}${e.style ? `｜花字 ${e.style}` : ''}${e.fx ? `｜特效 ${ACTS[e.fx].name}` : ''}  (${e.from === e.to ? e.from : `${e.from}–${e.to}`})`);
  }
  return lines;
}
