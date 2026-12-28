// 自己匯入的字型：疊字總檢查。用很窄、很寬、沒留白、偏高、缺字的怪字型，把每種演法、每種一般字幕樣式都真的畫出來比對。
// 改了 ownfont.ts、textmetrics.ts、capfx 的排版之後跑：npx tsx test/ownfont-gallery.ts [怪字型或字體檔,…] [樣張資料夾] [調性,…|none] [字幕樣式,…|none]
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';

const work = mkdtempSync(join(tmpdir(), 'ownfont-'));
process.env.STUDIO_FONTS_DIR = join(work, 'fonts');
const { TONE_ALERT, TONE_FONTS } = await import('../src/model/capfx.ts');
type ToneId = import('../src/model/capfx.ts').ToneId;
type CaptionTrack = import('../src/model/captions.ts').CaptionTrack;
type ShortProps = import('../src/remotion/props.ts').ShortProps;
const { DEFAULT_PROPS } = await import('../src/remotion/props.ts');
const { advance } = await import('../src/model/textmetrics.ts');
const { EMPHASIS } = await import('../src/model/textstyle.ts');
const { importFont, ownFonts, sendFont, serveFonts, viewFont } = await import('../src/server/fonts.ts');
const { findOverlaps } = await import('../src/server/overlap.ts');
const { renderFrame } = await import('../src/server/remotion.ts');
const { acts, LEN, pages } = await import('./gallery-pages.ts');
const { ODD, oddFont } = await import('./odd-fonts.ts');

const which = process.argv[2]?.split(',').filter(Boolean) ?? Object.keys(ODD);
const sheets = process.argv[3];
const tones = (process.argv[4]?.split(',') ?? ['craft', 'food', 'promo']).filter((t) => t !== 'none') as ToneId[];
if (sheets) mkdirSync(sheets, { recursive: true });

const srv = createServer((req, res) => void (sendFont(req, res, new URL(req.url!, 'http://x').pathname) || res.writeHead(404).end())).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
serveFonts(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`);

const chars = `${pages.flatMap((g) => g.rows.flat().map((k) => k.text)).join('')}第3步AI報價單LINE歌桶工程`;
/** 一般字幕：每種樣式 × 每種強調方式一頁 */
const STYLES = (process.argv[5]?.split(',') ?? ['bold', 'word_pop', 'karaoke', 'static']).filter((t) => t !== 'none') as CaptionTrack['style'][];
const classic = (em: (text: string, role: 'main' | 'key', spare: (ch: string) => number) => number) =>
  EMPHASIS.map((emphasis, i) => ({
    emphasis,
    page: {
      id: `P${i}`,
      start: i * LEN,
      end: (i + 1) * LEN,
      words: ['礎橘', '還倒灌', 'AI', 'LINE', '歌桶'].map((text, k) => ({ id: `w${i}-${k}`, text, start: i * LEN + k * 6, end: i * LEN + k * 6 + 6, highlight: k === 1 || k === 2, w: em(text, k === 1 || k === 2 ? 'key' : 'main', advance) })),
    },
  }));

let bad = 0;
const check = async (name: string, props: ShortProps) => {
  const r = await findOverlaps(props, work);
  console.log(`  ${name}：${r.frames} 格，${r.overlaps.length ? `${r.overlaps.length} 處` : '沒有重疊'}`);
  for (const o of r.overlaps.slice(0, 6)) console.log(`    ${o.ids[0]} ${o.message}`);
  bad += r.overlaps.length;
};
try {
  for (const key of which) {
    const file = existsSync(key) ? key : null;
    const got = await importFont(file ? readFileSync(file) : oddFont(key as keyof typeof ODD), file ? basename(file) : `${key}.ttf`, 0);
    if (!('font' in got)) throw new Error('合集要指定哪一款');
    const v = viewFont(got.font, chars);
    // 全部的字都用同一款，手寫字也換掉
    const use = ownFonts({ main: v.id, hand: v.id }, chars, false)!;
    console.log(`${file ? basename(file) : ODD[key as keyof typeof ODD]}：字寬 ${v.wide}，多加字距 ${use.own.main!.pad}，縮成 ${use.own.main!.adjust ?? 1}，缺 ${v.lacksHere.join('') || '（無）'}`);
    for (const tone of tones) {
      const props: ShortProps = {
        ...DEFAULT_PROPS,
        durationInFrames: pages.length * LEN,
        captions: { style: 'smart', pages: [], own: use.own, fx: { tone, colors: { ink: '#192D5F', paper: '#FFFFFF', accent: '#6BC5CE', alert: TONE_ALERT[tone] }, pages, chips: [], behind: [], size: 88, fonts: TONE_FONTS[tone] ?? [], issues: [] } } as unknown as CaptionTrack,
      };
      await check(`隨內容變化 ${tone}`, props);
      if (sheets) {
        // 一次開太多分頁，每個都要載好幾 MB 的字型，會等到逾時
        const files = acts.map((_, i) => join(work, `s${String(i).padStart(2, '0')}.jpg`));
        for (let i = 0; i < files.length; i += 4) await Promise.all(files.slice(i, i + 4).map((f, k) => renderFrame(props, (i + k) * LEN + 48, f, 0.4)));
        sheet(files, join(sheets, `${basename(key).replace(/\.\w+$/, '')}-${tone}.jpg`), 432, 240, 384);
      }
    }
    for (const style of STYLES) {
      const all = classic(use.em);
      // 強調方式是整支片的設定，一種一種檢查
      for (const { emphasis, page } of all) {
        const props: ShortProps = { ...DEFAULT_PROPS, durationInFrames: all.length * LEN, captions: { style, pages: [page], own: use.own, emphasis } as CaptionTrack };
        await check(`${style} ${emphasis}`, props);
        if (sheets && emphasis === 'color') await renderFrame(props, page.start + 40, join(sheets, `${basename(key).replace(/\.\w+$/, '')}-${style}.jpg`), 0.4);
      }
    }
  }
} finally {
  srv.close();
  rmSync(work, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);

function sheet(files: string[], out: string, w: number, h: number, y: number) {
  const n = files.length;
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...files.flatMap((f) => ['-i', f]), '-filter_complex', `${files.map((_, i) => `[${i}]crop=${w}:${h}:0:${y}[c${i}]`).join(';')};${files.map((_, i) => `[c${i}]`).join('')}xstack=inputs=${n}:layout=${files.map((_, i) => `${(i % 5) * w}_${Math.floor(i / 5) * h}`).join('|')}:fill=gray`, '-frames:v', '1', out]);
}
