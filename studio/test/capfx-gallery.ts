// 字幕演法的疊字總檢查：8 種調性 × 每種演法都真的畫出來，上下各有一行平講的字、左右也有字，看有沒有碰到。
// 改了 src/remotion/capfx/ 或 capfx.ts 的排版之後跑：npx tsx test/capfx-gallery.ts [調性,調性] [樣張輸出.png]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACTS, isWordFx, TONE_ALERT, TONE_FONTS, TONE_IDS, type ToneId, turnAt, type WordFxAct } from '../src/model/capfx.ts';
import { DEFAULT_PROPS, type ShortProps } from '../src/remotion/props.ts';
import { findOverlaps } from '../src/server/overlap.ts';
import { renderFrame } from '../src/server/remotion.ts';
import { acts, LEN, pages } from './gallery-pages.ts';

const tones = (process.argv[2]?.split(',') as ToneId[] | undefined) ?? [...TONE_IDS];
const sheet = process.argv[3];
// 字的特效：樣張拍變到一半的時候（講完才開始、之後字會不見）
const shownAt = (a: WordFxAct) => 6 + Math.round((turnAt(a, 0.6, 1.8).at + { gone: 0.32, stay: 0.7, now: 1 }[ACTS[a].fx.ends]) * 30);

let bad = 0;
for (const tone of tones) {
  const props: ShortProps = {
    ...DEFAULT_PROPS,
    durationInFrames: pages.length * LEN,
    captions: {
      style: 'smart',
      pages: [],
      fx: { tone, colors: { ink: '#192D5F', paper: '#FFFFFF', accent: '#6BC5CE', alert: TONE_ALERT[tone] }, pages, chips: [], behind: [], size: 88, fonts: TONE_FONTS[tone] ?? [], issues: [] },
    } as unknown as ShortProps['captions'],
  };
  const dir = mkdtempSync(join(tmpdir(), 'capfx-'));
  const t0 = Date.now();
  const r = await findOverlaps(props, dir);
  console.log(`${tone}：${r.frames} 格 ${((Date.now() - t0) / 1000).toFixed(0)}s，${r.overlaps.length ? '' : '沒有重疊'}`);
  for (const o of r.overlaps) console.log(`  ${o.ids[0]} ${o.message}`);
  bad += r.overlaps.length;
  if (sheet) {
    // 一次開太多分頁，每個都要載好幾 MB 的字型，會等到逾時
    const files = acts.map((_, i) => join(dir, `${String(i).padStart(2, '0')}.jpg`));
    for (let i = 0; i < files.length; i += 4)
      await Promise.all(files.slice(i, i + 4).map((f, k) => renderFrame({ ...props, video: { kind: 'none' }, look: props.look }, (i + k) * LEN + (isWordFx(acts[i + k]!) ? shownAt(acts[i + k] as WordFxAct) : 48), f, 0.5)));
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `${files.map((_, i) => `[${i}]crop=540:300:0:480[c${i}]`).join(';')};${files.map((_, i) => `[c${i}]`).join('')}xstack=inputs=${files.length}:layout=${files.map((_, i) => `${(i % 5) * 540}_${Math.floor(i / 5) * 300}`).join('|')}:fill=gray`, '-frames:v', '1', sheet.replace(/(\.\w+)$/, `-${tone}$1`)]);
  }
  rmSync(dir, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
