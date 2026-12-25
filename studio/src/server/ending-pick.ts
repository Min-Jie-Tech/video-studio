// 幫一個品牌挑片尾：用真的 logo 算出三款給人選，選定後寫進風格包（給 studio 的 ending 工具、/getting-started 用）。
import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { promisify } from 'node:util';
import { TONE_IDS, type ToneId } from '../model/capfx.ts';
import { actProblem, ENDING_ACT_IDS, ENDING_ACTS, type EndingAct, endingName, pickEndings, WIDE_ZONE } from '../model/ending.ts';
import { OpError } from '../model/ops.ts';
import { zoneFor } from '../model/safezone.ts';
import type { BrandCta } from '../model/types.ts';
import { DEFAULT_PROPS, type EndingProps } from '../remotion/props.ts';
import { checkEnding } from './ending-check.ts';
import { brandWith, cleanEndings, endingChoices, endingDir, endingInfo, endingOnly, type EndingPick, logoShape, OWNER } from './ending.ts';
import type { JobUpdate } from './jobs.ts';
import { findOverlaps } from './overlap.ts';
import { BASE_URL, ensureDir, PACKS_DIR, ROOT } from './paths.ts';
import { renderVideo } from './remotion.ts';
import { packBrand } from './style.ts';

const run = promisify(execFile);

export const packExists = (pack: string) => /^[\w.-]+$/.test(pack) && existsSync(join(PACKS_DIR, pack, 'pack.yaml'));
const need = (pack: string) => {
  if (!packExists(pack)) throw new OpError(`找不到風格包 ${pack}`);
  return packBrand(pack);
};

/** 這個品牌目前的片尾，和八種演法能不能用 */
export async function endingText(pack: string): Promise<string> {
  const brand = need(pack);
  const info = endingInfo(brand);
  if (!info) return `${pack} 沒有品牌設定（brand_kit），沒有片尾`;
  const head = [
    `${brand.kit!.name} 的片尾：${info.name}${info.locked ? `（${info.locked} 選定）` : ''}${info.changed ? '，選定之後被改過' : ''}｜${info.seconds} 秒`,
    ...[info.say && `固定的話：${info.say}`, info.ask && `行動：${info.ask}`, info.line && `LINE：${info.line}`, info.sub && `小字：${info.sub}`].filter((x): x is string => Boolean(x)),
    ...info.problems.map((x) => `⚠ ${x}`),
  ];
  if (brand.kit!.name === OWNER) return head.join('\n');
  if (info.locked && !info.problems.length) return [...head, '已經選定，每支片都用這一款。使用者說要換才用 suggest 重新挑。'].join('\n');
  const list = await endingChoices(brand);
  return [...head, '', '可以選的演法：', ...list.map((c) => `${c.act}｜${c.name}｜${c.feel}｜適合：${c.fit}${c.problem ? `｜✗ 這個品牌不能用：${c.problem}` : ''}`)].join('\n');
}

export interface SuggestOptions extends Omit<EndingPick, 'act'> {
  acts?: EndingAct[];
  tone?: ToneId;
  /** 預覽用的留言關鍵字 */
  keyword?: string;
  /** 最後一格的人（人留下來要用） */
  person?: EndingProps['person'] | null;
  wide?: boolean;
}

/** 算出三款（每款一支小影片），排成一張對照圖：一列一款 */
export async function suggestEndings(pack: string, o: SuggestOptions, update: JobUpdate) {
  const brand = need(pack);
  if (!brand.kit) throw new OpError(`${pack} 沒有品牌設定（brand_kit），先用 /getting-started 建品牌`);
  if (brand.kit.name === OWNER) throw new OpError('OneClick 的片尾是固定的（圓點長出 O），不用再選');
  const logo = await logoShape(brand.kit.logo.dark ?? brand.kit.logo.light);
  if (!logo) throw new OpError(`${brand.kit.name} 的風格包沒有 logo（brand_kit.logo），片尾要用真的 logo 做`);
  const bad = (o.acts ?? []).filter((a) => !ENDING_ACT_IDS.includes(a));
  if (bad.length) throw new OpError(`沒有這種片尾：${bad.join('、')}。可用：${ENDING_ACT_IDS.join('、')}`);
  const tone = o.tone && TONE_IDS.includes(o.tone) ? o.tone : (brand.captions.fx.tone ?? 'craft');
  const acts = o.acts?.length ? o.acts : pickEndings({ tone, logo, person: Boolean(o.person) });
  const size = o.wide ? { width: 1920, height: 1080, fps: 30 } : { width: 1080, height: 1920, fps: 30 };
  const zone = o.wide ? WIDE_ZONE : zoneFor('all');
  const cta: BrandCta | undefined = o.keyword ? { keyword: o.keyword } : undefined;
  const dir = ensureDir(endingDir(pack));
  cleanEndings(dir);
  const items: { act: EndingAct; name: string; feel: string; file: string; issues: string[] }[] = [];
  for (const [i, act] of acts.entries()) {
    const { name, feel } = ENDING_ACTS[act];
    update({ message: `算片尾 ${i + 1}/${acts.length}：${name}`, progress: i / acts.length });
    const { acts: _a, tone: _t, keyword: _k, person, wide: _w, ...pick } = o;
    const made = endingOnly(brandWith(brand, { ...pick, act }), cta, size, DEFAULT_PROPS, BASE_URL, 0, person);
    if (!made) continue;
    const problem = actProblem(act, logo, person === undefined ? undefined : Boolean(person));
    const file = join(dir, `${i + 1}-${act}.mp4`);
    // 前面接品牌色的底，看得到是怎麼接進來的
    const props = { ...made.props, frame: { x: 0, y: 0, w: 0, h: 0, background: brand.kit.frameBackground, radius: 0 } };
    const [issues, over] = await Promise.all([
      checkEnding(made.props, dir, zone),
      findOverlaps(made.props, dir),
      renderVideo(props, file, { scale: 0.5, crf: 23, onProgress: (p) => update({ progress: (i + p * 0.95) / acts.length }) }),
    ]);
    items.push({ act, name, feel, file, issues: [...(problem ? [problem] : []), ...made.issues, ...made.notes, ...issues, ...over.overlaps.map((x) => `字疊在一起：${x.message}`)] });
  }
  update({ message: '排成對照圖' });
  const sheet = join(dir, 'sheet.jpg');
  const [w, h] = o.wide ? [384, 216] : [216, 384];
  const at = [0.2, 0.7, 1.3, 2.2, 4.5];
  const inputs = items.flatMap((x) => at.flatMap((t) => ['-ss', String(t), '-i', x.file]));
  const layout = items.flatMap((_, r) => at.map((__, c) => `${c * (w + 8)}_${r * (h + 8)}`)).join('|');
  const n = items.length * at.length;
  await run('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', `${Array.from({ length: n }, (_, k) => `[${k}:v]trim=end_frame=1,scale=${w}:${h}[v${k}];`).join('')}${Array.from({ length: n }, (_, k) => `[v${k}]`).join('')}xstack=inputs=${n}:layout=${layout}:fill=white`, '-frames:v', '1', '-q:v', '3', sheet]);
  return {
    file: sheet,
    items,
    summary: [
      `${brand.kit.name} 的片尾，由上到下 ${items.length} 款：`,
      ...items.map((x, i) => `${i + 1}. ${x.name}（${x.act}）：${x.feel}｜${relative(ROOT, x.file)}${x.issues.map((y) => `\n   ⚠ ${y}`).join('')}`),
      '給使用者看影片選一款，選好用 ending 的 pick 寫進風格包（話和行動也一起定下來）。',
    ].join('\n'),
  };
}
export { endingName };
