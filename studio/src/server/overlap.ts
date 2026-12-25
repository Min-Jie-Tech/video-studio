// 「字不能重疊」：把同一格的每樣字各畫一個顏色疊起來，數有沒有混色的像素。結果依合成資料快取。
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import type { BakedText } from '../model/baked.ts';
import { type Hit, labelMoments, type Overlap, overlapFindings, probeMoments, textElements } from '../model/overlap.ts';
import type { ProbeMoment } from '../remotion/Probe.tsx';
import type { ShortProps } from '../remotion/props.ts';
import { ensureDir } from './paths.ts';
import { renderProbe } from './remotion.ts';

export interface OverlapReport {
  /** 看了幾樣字、幾格 */
  elements: number;
  frames: number;
  overlaps: Overlap[];
}

export const SCALE = 0.5;
/** 混色少於這麼多像素（半解析度）不算：反鋸齒、描邊剛好碰到 */
const MIN_PX = 8;
/** 筆畫被蓋掉：連成塊的部分有這麼多就算 */
const MIN_BITE = 4;
const cache = new Map<string, OverlapReport>();

/** baked：插入畫面裡本來就有的字 */
export async function findOverlaps(props: ShortProps, work: string, baked: readonly BakedText[] = []): Promise<OverlapReport> {
  const key = createHash('sha1').update(JSON.stringify({ ...props, video: null, audio: null, baked })).digest('hex').slice(0, 12);
  const hit = cache.get(key);
  if (hit) return hit;
  const els = textElements(props);
  const labels = labelMoments(els, baked, props.fps);
  const moments: ProbeMoment[] = [...probeMoments(els, props.fps), ...labels.map((l) => ({ frame: l.frame, parts: [{ id: l.id }] }))];
  const first = moments.length - labels.length;
  const hits: Hit[] = [];
  if (moments.length) {
    const dir = ensureDir(join(work, `overlap-${key}-${process.pid}`));
    try {
      await renderProbe({ short: props, moments }, dir, SCALE);
      const w = Math.round(props.width * SCALE);
      const h = Math.round(props.height * SCALE);
      let n = 0;
      await eachFrame(dir, w * h * 3, (px) => {
        const label = labels[n - first];
        if (label) label.px = inside(px, w, h, label.box);
        else hits.push(...count(px, w, n, moments[n]?.parts[2]?.ink === 'seen'));
        n += 1;
      });
      if (n !== moments.length) throw new Error(`疊字檢查少算了畫面：要 ${moments.length} 格，只有 ${n} 格`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const report = { elements: els.length, frames: moments.length, overlaps: overlapFindings(els, moments, hits, props.fps, labels.filter((l) => (l.px ?? 0) >= MIN_PX)) };
  cache.set(key, report);
  return report;
}

/**
 * 一格裡每兩個顏色疊到幾個像素。
 * seen：第三個顏色是「看得到的筆畫」，數的是前兩個有幾個像素被蓋掉；要連成 2×2 的一塊才算（零星的單點是反鋸齒的邊緣）
 */
export function count(px: Uint8Array, w: number, moment: number, seen = false): Hit[] {
  const on = (i: number, c: number) => px[i * 3 + c]! > 127;
  const gone = (i: number, c: number) => on(i, c) && !on(i, 2);
  const area = [0, 0, 0] as [number, number, number];
  const both = [0, 0, 0] as [number, number, number];
  const n = px.length / 3;
  for (let i = 0; i < n; i++) {
    const [r, g, b] = [on(i, 0), on(i, 1), on(i, 2)];
    if (!r && !g && !b) continue;
    if (r) area[0] += 1;
    if (g) area[1] += 1;
    if (b) area[2] += 1;
    if (r && g) both[0] += 1;
    if (!seen) {
      if (r && b) both[1] += 1;
      if (g && b) both[2] += 1;
    } else if (!b && i % w < w - 1 && i + w < n) {
      for (const c of [0, 1] as const) if (gone(i, c) && gone(i + 1, c) && gone(i + w, c) && gone(i + w + 1, c)) both[c + 1]! += 1;
    }
  }
  return ([[0, 1], [0, 2], [1, 2]] as const).flatMap(([i, j], k) =>
    both[k]! >= (seen && k ? MIN_BITE : MIN_PX) ? [{ moment, i, j, px: both[k]!, area: [area[i], seen && j === 2 ? area[i] : area[j]] as [number, number] }] : [],
  );
}

/** 一塊範圍（畫面比例）裡有幾個像素有字 */
export function inside(px: Uint8Array, w: number, h: number, box: readonly number[]): number {
  const [x0, x1] = [Math.max(0, Math.round(box[0]! * w)), Math.min(w, Math.round((box[0]! + box[2]!) * w))];
  const [y0, y1] = [Math.max(0, Math.round(box[1]! * h)), Math.min(h, Math.round((box[1]! + box[3]!) * h))];
  let n = 0;
  for (let y = y0; y < y1; y++) for (let i = (y * w + x0) * 3; i < (y * w + x1) * 3; i += 3) if (px[i]! > 127 || px[i + 1]! > 127 || px[i + 2]! > 127) n += 1;
  return n;
}

/** 依檔名順序讀一整個資料夾的 PNG，一張一張給 fn（RGB） */
export function eachFrame(dir: string, size: number, fn: (px: Uint8Array) => void): Promise<void> {
  return new Promise((done, fail) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-pattern_type', 'glob', '-i', join(dir, '*.png'), '-fps_mode', 'passthrough', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
    let rest: Buffer[] = [];
    let have = 0;
    let err = '';
    p.stdout.on('data', (d: Buffer) => {
      rest.push(d);
      have += d.length;
      if (have < size) return;
      const all = Buffer.concat(rest);
      let o = 0;
      for (; o + size <= all.length; o += size) fn(all.subarray(o, o + size));
      rest = [all.subarray(o)];
      have = all.length - o;
    });
    p.stderr.on('data', (d: Buffer) => (err += d.toString()));
    p.on('error', fail);
    p.on('close', (code) => (code ? fail(new Error(`ffmpeg 讀不到檢查用的畫面：${err}`)) : done()));
  });
}
