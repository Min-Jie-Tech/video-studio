// 開頭大字、字卡、爆字的特效總檢查：每種特效 × 每種花字樣式畫出來看，並比對「還沒開始變」的那一格和原本的字卡是不是同一個樣子。
// 改了 CardFx.tsx、capfx/card.ts、capfx/wordfx.ts、Styled.tsx 之後跑：npx tsx test/cardfx-gallery.ts <樣張資料夾> [特效,…] [怪字型,…|none|only:怪字型,…]
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const work = mkdtempSync(join(tmpdir(), 'cardfx-'));
process.env.STUDIO_FONTS_DIR = join(work, 'fonts');
const { ACT_IDS, ACTS, cardTurn, isWordFx } = await import('../src/model/capfx.ts');
type WordFxAct = import('../src/model/capfx.ts').WordFxAct;
type ShortProps = import('../src/remotion/props.ts').ShortProps;
type TextLayer = Extract<ShortProps['visuals'][number], { kind: 'text' }>;
const { DEFAULT_PROPS } = await import('../src/remotion/props.ts');
const { advance, plainLines } = await import('../src/model/textmetrics.ts');
const { DEFAULT_TEXT_STYLES } = await import('../src/model/textstyle.ts');
const { importFont, ownFonts, sendFont, serveFonts, viewFont } = await import('../src/server/fonts.ts');
const { renderFrame } = await import('../src/server/remotion.ts');
const { ODD, oddFont } = await import('./odd-fonts.ts');

const out = process.argv[2] ?? 'cardfx';
const acts = (process.argv[3] ? process.argv[3].split(',') : ACT_IDS.filter(isWordFx)) as WordFxAct[];
// 怪字型給 none 只跑內建字型；給 only:tight,wide 只跑怪字型
const fonts = [...(process.argv[4]?.startsWith('only:') ? [] : ['']), ...(process.argv[4] ?? 'tight,wide').replace(/^only:/, '').split(',').filter((x) => x && x !== 'none')] as ('' | keyof typeof ODD)[];
mkdirSync(out, { recursive: true });

const FPS = 30;
const LEN = 90;
const TEXT = '水龍頭滴水\n別【亂修】';
/** 一格畫面上下排四張字卡，每張一種花字；沒寫花字的是範本原本的樣子 */
const GROUPS: { name: string; cards: { style?: string; template: TextLayer['template'] }[] }[] = [
  { name: 'a', cards: [{ template: 'hook' }, { template: 'title', style: 'tag' }, { template: 'title', style: 'news' }, { template: 'title', style: 'bubble' }] },
  { name: 'b', cards: [{ template: 'headline' }, { template: 'title', style: 'classic' }, { template: 'title', style: 'gradient' }, { template: 'title', style: 'double' }] },
  // 沒有字卡的這一格是爆字（一次只出一個）
  { name: 'pop', cards: [] },
  { name: 'c', cards: [{ template: 'title' }, { template: 'title', style: 'neon' }, { template: 'title', style: 'depth' }, { template: 'title', style: 'hollow' }] },
];
const srv = createServer((req, res) => void (sendFont(req, res, new URL(req.url!, 'http://x').pathname) || res.writeHead(404).end())).listen(0, '127.0.0.1');
await new Promise((r) => srv.once('listening', r));
serveFonts(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`);

let bad = 0;
type Own = ReturnType<typeof ownFonts>;
const film = (cards: (typeof GROUPS)[number]['cards'], list: (WordFxAct | null)[], own: Own): ShortProps => {
  const wide = own ? plainLines(TEXT).map((l) => own.em(l, 'main', advance)) : undefined;
  return {
    ...DEFAULT_PROPS,
    durationInFrames: list.length * LEN,
    ...(own && { titleFonts: own.own }),
    ...(!cards.length && { pops: list.map((fx, i) => ({ id: `X${i}`, start: i * LEN, end: (i + 1) * LEN - 15, text: '別亂修', y: 0.5, ...(own && { wide: [own.em('別亂修', 'main', advance)] }), ...(fx && { fx }) })) }),
    visuals: list.flatMap((fx, i) =>
      cards.map((c, k) => ({
        kind: 'text' as const, id: `t${i}-${k}`, start: i * LEN, end: (i + 1) * LEN - 15, text: TEXT, template: c.template, pos: { x: 0.5, y: 0.14 + k * 0.24 },
        ...(c.style && { styleSpec: DEFAULT_TEXT_STYLES[c.style]! }), ...(wide && { wide }), ...(fx && { fx }),
        // 進場不動，才好比對
        anim: { in: 'none' as const, out: 'none' as const },
      })),
    ),
  } as ShortProps;
};
const run = (args: string[]) => execFileSync('ffmpeg', ['-v', 'error', '-y', ...args]);
const batch = async (jobs: (() => Promise<unknown>)[]) => { for (let i = 0; i < jobs.length; i += 4) await Promise.all(jobs.slice(i, i + 4).map((j) => j())); };
/** 兩張圖差很多的像素有幾成（縮小再比：畫布和網頁的字差半個像素看不出來） */
const differ = (a: string, b: string) => {
  const raw = (f: string) => execFileSync('ffmpeg', ['-v', 'error', '-i', f, '-vf', 'scale=216:-1:flags=area', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], { maxBuffer: 1e9 });
  const [p, q] = [raw(a), raw(b)];
  let far = 0;
  for (let i = 0; i < p.length; i++) if (Math.abs(p[i]! - q[i]!) > 70) far++;
  return far / p.length;
};
try {
  for (const font of fonts) {
    let own: Own = null;
    if (font) {
      const got = await importFont(oddFont(font), `${font}.ttf`, 0);
      if (!('font' in got)) throw new Error('合集要指定哪一款');
      own = ownFonts({ main: viewFont(got.font, TEXT).id }, TEXT, false);
    }
    console.log(font ? ODD[font] : '內建字型');
    for (const g of GROUPS) {
      const props = film(g.cards, [null, ...acts], own);
      // 比對用原尺寸：縮小著畫，網頁的字會貼齊像素，差得比較多
      const shot = async (i: number, at: number, name: string) => { const f = join(work, `${name}.png`); await renderFrame(props, i * LEN + at, f, 1); return f; };
      const plain = await shot(0, 6, `${font}${g.name}-plain`);
      // 還沒開始變的那一格：只有會慢慢變的才有
      const early = acts.filter((a) => ACTS[a].fx.ends !== 'now');
      await batch(early.map((a) => async () => {
        const d = differ(plain, await shot(acts.indexOf(a) + 1, 6, `${font}${g.name}-${a}-0`));
        if (d > 0.001) { bad++; console.log(`  ✗ ${g.name} ${a}：還沒開始變就和原本的字卡不一樣（${(d * 100).toFixed(2)}%）`); }
      }));
      const rows: string[] = [];
      for (const when of [0.35, 0.8]) {
        const files = acts.map((_, i) => join(work, `${font}${g.name}-${when}-${i}.png`));
        await batch(acts.map((a, i) => async () => {
          const { at } = cardTurn(a, TEXT, (LEN - 15) / FPS);
          await renderFrame(props, (i + 1) * LEN + Math.min(LEN - 1, Math.round((at + ACTS[a].fx.takes * when) * FPS)), files[i]!, 0.4);
        }));
        rows.push(...files);
      }
      const n = acts.length;
      const [w, h] = [324, 576];
      run([...rows.flatMap((f) => ['-i', f]), '-filter_complex', `${rows.map((_, i) => `[${i}]scale=${w}:${h}[c${i}]`).join(';')};${rows.map((_, i) => `[c${i}]`).join('')}xstack=inputs=${rows.length}:layout=${rows.map((_, i) => `${(i % n) * w}_${Math.floor(i / n) * h}`).join('|')}`, '-frames:v', '1', join(out, `${font || 'base'}-${g.name}.jpg`)]);
    }
  }
  console.log(bad ? `有 ${bad} 處不一樣` : '全部通過：特效開始之前都和原本的字卡一樣');
} finally {
  srv.close();
  rmSync(work, { recursive: true, force: true });
}
process.exit(bad ? 1 : 0);
