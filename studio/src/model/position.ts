// 把 Claude 或編輯台給的位置（S012、W00123、0:12.5、12.5s、影格數）換算成時間軸與素材影格。
import { OpError, sourceToTimeline, timelineDuration, timelineToSource } from './ops.ts';
import { fmtTime, toFrame } from './transcript.ts';
import type { Project, Sentence, Transcript, Word } from './types.ts';

export interface Position {
  media: string;
  srcFrame: number;
  /** 不在時間軸上（已被剪掉）時為 null */
  timeline: number | null;
}

function findWordOrSentence(transcripts: readonly Transcript[], id: string): { t: Transcript; word: Word } | null {
  for (const t of transcripts) {
    const w = t.words.find((x) => x.id === id);
    if (w) return { t, word: w };
    const s = t.sentences.find((x) => x.id === id);
    if (s && t.words[s.from]) return { t, word: t.words[s.from]! };
  }
  return null;
}

export function resolvePosition(
  p: Project,
  transcripts: readonly Transcript[],
  at: string | number,
  opts: { source?: boolean } = {},
): Position {
  const raw = String(at).trim();
  const id = raw.toUpperCase();
  if (/^[SW]\d+$/.test(id)) {
    const hit = findWordOrSentence(transcripts, id);
    if (!hit) throw new OpError(`找不到 ${raw}`);
    // 取字的中間，畫面才會落在講這個字的時候
    const srcFrame = toFrame((hit.word.start + hit.word.end) / 2, p.fps);
    const timeline = sourceToTimeline(p, hit.t.media, srcFrame);
    if (timeline === null && !opts.source) throw new OpError(`${raw} 已被剪掉。要看原始畫面請加上 source: true`);
    return { media: hit.t.media, srcFrame, timeline };
  }
  let frame: number;
  const mmss = /^(\d+):(\d+(?:\.\d+)?)$/.exec(raw);
  const secs = /^(\d+(?:\.\d+)?)s$/i.exec(raw);
  if (mmss) frame = toFrame(Number(mmss[1]) * 60 + Number(mmss[2]), p.fps);
  else if (secs) frame = toFrame(Number(secs[1]), p.fps);
  else if (/^\d+$/.test(raw)) frame = Number(raw);
  else throw new OpError(`無法解析位置「${raw}」。可用：S012、W00123、0:12.5、12.5s、影格數`);
  const total = timelineDuration(p);
  if (total === 0) throw new OpError('時間軸是空的');
  if (frame >= total) frame = total - 1;
  const hit = timelineToSource(p, frame);
  if (!hit) throw new OpError(`位置 ${raw} 超出時間軸（長度 ${fmtTime(total / p.fps)}）`);
  return { media: hit.clip.media, srcFrame: hit.frame, timeline: frame };
}

/** 素材某個時間點落在哪一句 */
export function sentenceAt(t: Transcript | undefined, seconds: number): Sentence | undefined {
  if (!t) return undefined;
  return t.sentences.find((s) => {
    const a = t.words[s.from]!.start;
    const b = t.words[s.to - 1]!.end;
    return seconds >= a - 0.3 && seconds <= b + 0.3;
  });
}
