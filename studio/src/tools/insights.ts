/**
 * 看每支片的成效（FB 粉專 Reels、IG Reels）：cd studio && npm run insights
 *   npm run insights                     更新全部並列表比較
 *   npm run insights -- <單集>           只看一支，附 FB 觀看曲線
 *   npm run insights -- --saved          不連網，只看上次存的
 * 只讀，不發文；不印任何權杖。欄位的意思見 docs/PUBLISHING.md「成效數據」。
 */
import { biggestDrop, INSIGHT_PLATFORMS, left3, type PostStats } from '../model/insights.ts';
import { listEpisodes } from '../server/episodes.ts';
import { insightsView, refreshInsights } from '../server/insights.ts';

const args = process.argv.slice(2);
const only = args.find((a) => !a.startsWith('--'))?.replace(/\/+$/, '').split('/').pop();
const list = listEpisodes().filter((e) => !only || e.id === only);
if (!list.length) {
  console.log(only ? `找不到單集 ${only}` : '還沒有任何單集');
  process.exit(1);
}

const show = (v: number | undefined, unit = '') => (v === undefined ? '—' : `${v.toLocaleString('zh-TW')}${unit}`);
const row = (s: PostStats) =>
  [`觀看 ${show(s.views)}`, `看到的人 ${show(s.reach)}`, `3 秒內離開 ${show(left3(s), '%')}`, `平均看 ${show(s.avgWatch, ' 秒')}`, `讚 ${show(s.likes)}`, `留言 ${show(s.comments)}`, `分享 ${show(s.shares)}`, s.saved !== undefined && `收藏 ${show(s.saved)}`, s.follows !== undefined && `追蹤 ${show(s.follows)}`].filter(Boolean).join('｜');

const posts = new Map(), problems = new Set<string>();
let shown = 0;
for (const e of list) {
  const v = args.includes('--saved') ? insightsView(e.id) : await refreshInsights(e.id, { posts });
  for (const p of v.problems) problems.add(p.includes('權杖') || p.includes('帳號') || p.includes('粉專') ? p : `${e.title}：${p}`);
  const has = INSIGHT_PLATFORMS.filter((p) => v.platforms[p]?.latest);
  if (!has.length) continue;
  shown++;
  console.log(`\n${e.title}（${e.id}）`);
  for (const p of has) {
    const s = v.platforms[p]!.latest!, drop = biggestDrop(s.curve);
    console.log(`  ${p === 'facebook' ? 'FB' : 'IG'}　${row(s)}`);
    if (drop) console.log(`  　　最多人離開：第 ${drop.from}–${drop.to} 秒（少 ${drop.lost}%）`);
    if (only && s.curve) console.log(`  　　還在看的比例：${s.curve.map(([x, y]) => `${x}秒 ${Math.round(y * 100)}%`).join('、')}`);
  }
}
if (!shown) console.log('還沒有任何成效數據');
else console.log('\n觀看不到幾百次時，比例跳動很大，只能當參考。IG 的數據最多晚 48 小時。');
for (const p of problems) console.log(`✗ ${p}`);
process.exit(problems.size && !shown ? 1 : 0);
