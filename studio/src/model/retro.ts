// 回顧：比較「Claude 最後一次剪完」和「使用者改完」的差異，整理成 Claude 可以學習的規律
// （例如總是把 Claude 剪掉的某種話救回來、總是把某個錯字改掉）。純函式，方便測試。
import { captionSettings } from './captions.ts';
import { effectSettings } from './effects.ts';
import { layout } from './ops.ts';
import { isWordKept, joinWords } from './transcript.ts';
import { layersOf } from './tracks.ts';
import type { Project, Transcript } from './types.ts';

export interface RetroRun {
  /** 字的範圍，例如 W00012-W00015 */
  ref: string;
  text: string;
  /** 所在的句子（前後文） */
  sentence: string;
  sentenceText: string;
}

export interface RetroReport {
  /** Claude 剪掉、使用者救回來的字 */
  restored: RetroRun[];
  /** Claude 留著、使用者剪掉的字 */
  removed: RetroRun[];
  /** 字幕改字：原本辨識的字 → 使用者改成的字（可能是錯字，要加進 glossary） */
  captionFixes: { ref: string; from: string; to: string }[];
  highlights: { added: string[]; removed: string[] };
  hidden: { added: string[]; removed: string[] };
  pops: { added: string[]; removed: string[] };
  /** 主軌片段：縮放、速度、轉場、鎖定 */
  clips: string[];
  /** 多軌道項目：字卡、音效、貼圖、配音 */
  items: { added: string[]; removed: string[]; changed: string[] };
  /** 字幕樣式、特效開關、調色等整體設定 */
  settings: string[];
}

const strip = (s: string) => s.replace(/[，。！？、,.!?]+$/u, '');

function wordRuns(before: Project, after: Project, t: Transcript): { restored: RetroRun[]; removed: RetroRun[] } {
  const kb = t.words.map((w) => isWordKept(before, t, w));
  const ka = t.words.map((w) => isWordKept(after, t, w));
  const out = { restored: [] as RetroRun[], removed: [] as RetroRun[] };
  const sentenceOf = (i: number) => t.sentences.find((s) => i >= s.from && i < s.to);
  let i = 0;
  while (i < t.words.length) {
    const kind = !kb[i] && ka[i] ? 'restored' : kb[i] && !ka[i] ? 'removed' : null;
    if (!kind) {
      i++;
      continue;
    }
    let j = i;
    while (j + 1 < t.words.length && (kind === 'restored' ? !kb[j + 1] && ka[j + 1] : kb[j + 1] && !ka[j + 1])) j++;
    const s = sentenceOf(i);
    out[kind].push({
      ref: i === j ? t.words[i]!.id : `${t.words[i]!.id}-${t.words[j]!.id}`,
      text: joinWords(t.words.slice(i, j + 1).map((w) => w.text)),
      sentence: s?.id ?? '',
      sentenceText: s ? joinWords(t.words.slice(s.from, s.to).map((w) => w.text)) : '',
    });
    i = j + 1;
  }
  return out;
}

const wordText = (transcripts: readonly Transcript[]) => {
  const map = new Map<string, string>();
  for (const t of transcripts) for (const w of t.words) map.set(w.id, w.text);
  return map;
};

function setDiff(before: Set<string>, after: Set<string>) {
  return { added: [...after].filter((x) => !before.has(x)), removed: [...before].filter((x) => !after.has(x)) };
}

export function retroDiff(before: Project, after: Project, transcripts: readonly Transcript[]): RetroReport {
  const restored: RetroRun[] = [];
  const removed: RetroRun[] = [];
  for (const t of transcripts) {
    const r = wordRuns(before, after, t);
    restored.push(...r.restored);
    removed.push(...r.removed);
  }

  // 字幕修改
  const text = wordText(transcripts);
  const eb = captionSettings(before).edits;
  const ea = captionSettings(after).edits;
  const captionFixes: RetroReport['captionFixes'] = [];
  for (const t of transcripts) {
    t.words.forEach((w, i) => {
      const to = ea[w.id]?.text;
      if (to === undefined || to === eb[w.id]?.text) return;
      // 改字套在一段字上：第一個字放新字，後面的字隱藏
      let j = i;
      while (j + 1 < t.words.length && ea[t.words[j + 1]!.id]?.hidden && !eb[t.words[j + 1]!.id]?.hidden && ea[t.words[j + 1]!.id]?.text === undefined) j++;
      captionFixes.push({
        ref: i === j ? w.id : `${w.id}-${t.words[j]!.id}`,
        from: strip(joinWords(t.words.slice(i, j + 1).map((x) => x.text))),
        to,
      });
    });
  }
  const fixedIds = new Set(captionFixes.flatMap((f) => f.ref.split('-')));
  const flagged = (edits: typeof ea, key: 'highlight' | 'hidden') =>
    new Set(Object.entries(edits).filter(([id, e]) => e[key] && !(key === 'hidden' && fixedIds.has(id))).map(([id]) => strip(text.get(id) ?? id)));
  const highlights = setDiff(flagged(eb, 'highlight'), flagged(ea, 'highlight'));
  const hidden = setDiff(flagged(eb, 'hidden'), flagged(ea, 'hidden'));

  // 爆字：用文字比對（ID 可能不同）
  const popText = (p: Project) =>
    new Set(
      effectSettings(p).pops.map((pop) => {
        if (pop.text) return pop.text;
        for (const t of transcripts) {
          const a = t.words.findIndex((w) => w.id === pop.from);
          const b = t.words.findIndex((w) => w.id === pop.to);
          if (a >= 0 && b >= a) return strip(joinWords(t.words.slice(a, b + 1).map((w) => w.text)));
        }
        return pop.id;
      }),
    );
  const pops = setDiff(popText(before), popText(after));

  // 主軌片段：同一個片段（同 ID；分割出來的新片段找原本包含它的片段）的設定變化
  const clips: string[] = [];
  const placedBefore = layout(before);
  const byId = new Map(placedBefore.map((c) => [c.id, c]));
  const oldOf = (c: { id: string; media: string; in: number }) =>
    byId.get(c.id) ?? placedBefore.find((b) => b.media === c.media && b.in <= c.in && c.in < b.out);
  const fps = after.fps;
  const tBefore = new Map((effectSettings(before).transitions ?? []).map((x) => [x.clip, x.type]));
  const tAfter = new Map((effectSettings(after).transitions ?? []).map((x) => [x.clip, x.type]));
  for (const c of layout(after)) {
    const at = `${c.id}（${(c.start / fps).toFixed(1)} 秒）`;
    const old = oldOf(c);
    if ((old?.zoom ?? null) !== (c.zoom ?? null)) clips.push(`${at} 縮放 ${old?.zoom ?? '自動'} → ${c.zoom ?? '自動'}`);
    if ((old?.speed ?? 1) !== (c.speed ?? 1)) clips.push(`${at} 速度 ${old?.speed ?? 1}× → ${c.speed ?? 1}×`);
    // 轉場跟著片段 ID；分割出來的新片段只在它自己有轉場時才算變化
    const tb = byId.has(c.id) ? tBefore.get(c.id) : undefined;
    const ta = tAfter.get(c.id);
    if (tb !== ta) clips.push(`${at} 轉場 ${tb ?? '無'} → ${ta ?? '無'}`);
    if (c.locked && !old?.locked && c.by === 'you') clips.push(`${at} 被鎖定（使用者不希望 Claude 再改）`);
  }

  // 多軌道項目
  const describe = (p: Project) => {
    const map = new Map<string, string>();
    for (const t of layersOf(p))
      for (const it of t.items) map.set(it.id, `${t.name}：${it.text ?? (it.src ?? '').replace(/^lib:/, '')}`);
    return map;
  };
  const ib = describe(before);
  const ia = describe(after);
  const items = {
    added: [...ia].filter(([id]) => !ib.has(id)).map(([, d]) => d),
    removed: [...ib].filter(([id]) => !ia.has(id)).map(([, d]) => d),
    changed: [...ia].filter(([id, d]) => ib.has(id) && ib.get(id) !== d).map(([id, d]) => `${ib.get(id)} → ${d}`),
  };

  // 整體設定
  const settings: string[] = [];
  const cb = captionSettings(before);
  const ca = captionSettings(after);
  if (cb.enabled !== ca.enabled) settings.push(`字幕 ${ca.enabled ? '打開' : '關閉'}`);
  if (cb.style !== ca.style) settings.push(`字幕樣式 ${cb.style} → ${ca.style}`);
  const fb = effectSettings(before);
  const fa = effectSettings(after);
  if (fb.jumpZoom !== fa.jumpZoom) settings.push(`跳剪推近 ${fa.jumpZoom ? '打開' : '關閉'}`);
  if ((fb.grain ?? 0) !== (fa.grain ?? 0)) settings.push(`底片顆粒 ${fb.grain ?? 0} → ${fa.grain ?? 0}`);
  if ((fb.vignette ?? 0) !== (fa.vignette ?? 0)) settings.push(`暗角 ${fb.vignette ?? 0} → ${fa.vignette ?? 0}`);
  if (JSON.stringify(before.grade ?? null) !== JSON.stringify(after.grade ?? null)) settings.push(`調色 ${JSON.stringify(before.grade ?? {})} → ${JSON.stringify(after.grade ?? {})}`);

  return { restored, removed, captionFixes, highlights, hidden, pops, clips, items, settings };
}

/** 給 Claude 看的文字報告 */
export function retroText(r: RetroReport): string {
  const lines: string[] = [];
  const list = (title: string, xs: string[]) => {
    if (!xs.length) return;
    lines.push(`${title}（${xs.length}）`);
    for (const x of xs) lines.push(`  ・${x}`);
  };
  list(
    '使用者救回來的字（Claude 剪掉了）',
    r.restored.map((x) => `${x.ref}「${x.text}」｜${x.sentence}：${x.sentenceText}`),
  );
  list(
    '使用者另外剪掉的字（Claude 留著）',
    r.removed.map((x) => `${x.ref}「${x.text}」｜${x.sentence}：${x.sentenceText}`),
  );
  list(
    '字幕改字（可能是辨識錯字 → 考慮加進 brand/glossary.yaml 的 corrections）',
    r.captionFixes.map((x) => `${x.ref}「${x.from}」→「${x.to}」`),
  );
  list('新增強調', r.highlights.added);
  list('取消強調', r.highlights.removed);
  list('隱藏的字幕', r.hidden.added);
  list('取消隱藏', r.hidden.removed);
  list('新增爆字', r.pops.added);
  list('移除爆字', r.pops.removed);
  list('主軌片段', r.clips);
  list('新增項目', r.items.added);
  list('移除項目', r.items.removed);
  list('修改項目', r.items.changed);
  list('整體設定', r.settings);
  return lines.length ? lines.join('\n') : '使用者沒有修改 Claude 的剪輯。';
}
