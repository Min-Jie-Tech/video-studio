// 字幕演法的疊字總檢查：8 種調性 × 每種演法都真的畫出來，上下各有一行平講的字、左右也有字，看有沒有碰到。
// 改了 src/remotion/capfx/ 或 capfx.ts 的排版之後跑：npx tsx test/capfx-gallery.ts [調性,調性] [樣張輸出.png]
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ACT_IDS, ACTS, type CaptionAct, type FxPage, type FxToken, TONE_ALERT, TONE_IDS, type ToneId } from '../src/model/capfx.ts';
import { DEFAULT_PROPS, type ShortProps } from '../src/remotion/props.ts';
import { findOverlaps } from '../src/server/overlap.ts';
import { renderFrame } from '../src/server/remotion.ts';

const tones = (process.argv[2]?.split(',') as ToneId[] | undefined) ?? [...TONE_IDS];
const sheet = process.argv[3];
const LEN = 60;
/** 左右留白最少、筆畫最多的字，最容易黏在一起 */
const WORD: Partial<Record<CaptionAct, string>> = { count: '3000元', ask: '倒灌嗎？', step: '第一點', name: '歌桶工程' };
const acts = ACT_IDS.filter((a) => !['calm', 'step', 'behind'].includes(a));

const token = (id: string, text: string, act: CaptionAct, start: number, end: number, size: number): FxToken => ({ id, text, act, start, end, size, beats: [...text].map((_, i) => i * 4) });
const pages: FxPage[] = acts.map((act, i) => {
  const s = i * LEN;
  const e = s + LEN;
  const mid = [token(`k${i}`, WORD[act] ?? '還倒灌', act, s + 6, s + 24, ACTS[act].size)];
  if (!('own' in ACTS[act])) mid.unshift(token(`l${i}`, '歌桶', 'calm', s, s + 6, 0.95));
  return { id: act, start: s, end: e, rows: [[token(`a${i}`, '礎橘歌桶', 'calm', s, s + 6, 0.95)], mid, [token(`b${i}`, '還倒灌嗎', 'calm', s + 24, s + 36, 0.95)]] } as FxPage;
});

let bad = 0;
for (const tone of tones) {
  const props: ShortProps = {
    ...DEFAULT_PROPS,
    durationInFrames: pages.length * LEN,
    captions: {
      style: 'smart',
      pages: [],
      fx: { tone, colors: { ink: '#192D5F', paper: '#FFFFFF', accent: '#6BC5CE', alert: TONE_ALERT[tone] }, pages, chips: [], behind: [], size: 88, fonts: [], issues: [] },
    } as unknown as ShortProps['captions'],
  };
  const dir = mkdtempSync(join(tmpdir(), 'capfx-'));
  const t0 = Date.now();
  const r = await findOverlaps(props, dir);
  console.log(`${tone}：${r.frames} 格 ${((Date.now() - t0) / 1000).toFixed(0)}s，${r.overlaps.length ? '' : '沒有重疊'}`);
  for (const o of r.overlaps) console.log(`  ${o.ids[0]} ${o.message}`);
  bad += r.overlaps.length;
  if (sheet) {
    const files = await Promise.all(acts.map(async (a, i) => {
      const f = join(dir, `${String(i).padStart(2, '0')}.jpg`);
      await renderFrame({ ...props, video: { kind: 'none' }, look: props.look }, i * LEN + 48, f, 0.5);
      return f;
    }));
    execFileSync('ffmpeg', ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `${files.map((_, i) => `[${i}]crop=540:300:0:480[c${i}]`).join(';')};${files.map((_, i) => `[c${i}]`).join('')}xstack=inputs=${files.length}:layout=${files.map((_, i) => `${(i % 5) * 540}_${Math.floor(i / 5) * 300}`).join('|')}:fill=gray`, '-frames:v', '1', sheet.replace(/(\.\w+)$/, `-${tone}$1`)]);
  }
  rmSync(dir, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
