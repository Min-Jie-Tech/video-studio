// 片尾品檢：每一樣字真的畫出來量，看站定的時間對不對、看得夠不夠久、有沒有在安全區裡。
import { createHash } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { endingParts } from '../model/ending.ts';
import type { SafeZone } from '../model/safezone.ts';
import type { ShortProps } from '../remotion/props.ts';
import { endingIssues, type PartBox } from './ending.ts';
import { eachFrame, SCALE } from './overlap.ts';
import { ensureDir } from './paths.ts';
import { renderProbe } from './remotion.ts';

const cache = new Map<string, string[]>();

export async function checkEnding(props: ShortProps, work: string, zone: SafeZone): Promise<string[]> {
  const o = props.outro;
  if (!o?.ending) return [];
  // 只留片尾：和前面的內容沒有關係，剪輯改了不用重量
  const only: ShortProps = { ...props, video: { kind: 'none' }, captions: null, visuals: [], pops: [], audio: [], transitions: [], outro: { ...o, from: 0 }, durationInFrames: o.frames };
  delete only.watermark;
  delete only.frame;
  const key = createHash('sha1').update(JSON.stringify([only.outro, only.look, props.width, props.height, zone])).digest('hex').slice(0, 12);
  const hit = cache.get(key);
  if (hit) return hit;
  const parts = endingParts(o.ending, props.fps);
  const moments = parts.flatMap((x) => [Math.min(o.frames - 1, x.at), o.frames - 2].map((frame) => ({ frame, parts: [{ id: `ending:${x.part}` }] })));
  const [w, h] = [Math.round(props.width * SCALE), Math.round(props.height * SCALE)];
  const seen: { n: number; box: PartBox['box'] }[] = [];
  const dir = ensureDir(join(work, `ending-${key}-${process.pid}`));
  try {
    await renderProbe({ short: only, moments }, dir, SCALE);
    await eachFrame(dir, w * h * 3, (px) => {
      let n = 0;
      let [x0, y0, x1, y1] = [w, h, -1, -1];
      for (let i = 0; i < w * h; i++) {
        if (px[i * 3]! <= 127) continue;
        const [x, y] = [i % w, Math.floor(i / w)];
        n += 1;
        [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
      }
      seen.push({ n, box: n ? [x0 / w, y0 / h, (x1 + 1) / w, (y1 + 1) / h] : null });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (seen.length !== moments.length) throw new Error(`片尾檢查少算了畫面：要 ${moments.length} 格，只有 ${seen.length} 格`);
  const boxes = parts.map((x, i): PartBox => ({ part: x.part, text: x.text, first: seen[i * 2]!.n, last: seen[i * 2 + 1]!.n, box: seen[i * 2 + 1]!.box }));
  const issues = endingIssues(boxes, o, props.fps, zone, props.height > props.width);
  cache.set(key, issues);
  return issues;
}
