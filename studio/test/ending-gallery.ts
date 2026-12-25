// 八種片尾 × 直式、橫式，用虛構的品牌算出來看，順便跑「字不能重疊」「安全區、停留時間」。
// 用法：cd studio && npx tsx test/ending-gallery.ts <輸出資料夾> [演法…] [--wide]（改了 src/remotion/ending/ 之後跑）
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ENDING_ACT_IDS, type EndingAct, endingName, WIDE_ZONE } from '../src/model/ending.ts';
import { zoneFor } from '../src/model/safezone.ts';
import { DEFAULT_PROPS } from '../src/remotion/props.ts';
import { checkEnding } from '../src/server/ending-check.ts';
import { brandWith, endingOnly, type EndingPick } from '../src/server/ending.ts';
import { findOverlaps } from '../src/server/overlap.ts';
import { renderFrame } from '../src/server/remotion.ts';
import { type Brand, loadBrand } from '../src/server/style.ts';

const svg = (w: number, h: number, body: string) => `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`).toString('base64')}`;
const word = (s: string, x: number, y: number, px: number, c: string, font = 'PingFang TC', w = 800) => `<text x="${x}" y="${y}" font-family="${font}" font-weight="${w}" font-size="${px}" fill="${c}" text-anchor="middle">${s}</text>`;
/** 每種演法一個虛構的店：logo 形狀各不相同（橫的、方的、直的），話長短也不同 */
const SHOPS: Record<EndingAct, { colors: { main: string; ink: string; accent: string }; logo: (c: string) => string; pick: Omit<EndingPick, 'act'>; keyword?: string }> = {
  stay: { colors: { main: '#1D5FBF', ink: '#12305F', accent: '#71C6D4' }, logo: (c) => svg(900, 260, word('順流水電', 450, 190, 200, c)), pick: { say: '水不通，我們通', line: '@shunliu', sub: '拍照傳來，先幫你看' } },
  stamp: { colors: { main: '#B5301F', ink: '#5A3218', accent: '#D9972B' }, logo: (c) => svg(900, 420, `<circle cx="190" cy="210" r="150" fill="${c}"/><circle cx="190" cy="210" r="40" fill="#fff" fill-opacity="0"/>${word('大木', 610, 215, 200, c)}${word('手工家具', 610, 360, 108, c)}`), pick: { say: '一張椅子，坐三代人', ask: '留言「{keyword}」', sub: '傳木料和報價給你' }, keyword: '餐桌' },
  shutter: { colors: { main: '#C6392C', ink: '#3A2413', accent: '#F2B544' }, logo: (c) => svg(900, 420, `${word('巷口雜貨', 450, 220, 200, c)}${word('1987', 450, 370, 96, c)}`), pick: { say: '今天幫你留一份', line: '@corner1987', sub: '加 LINE 看今日到貨' } },
  neon: { colors: { main: '#D81B5B', ink: '#2A1020', accent: '#1BA9C9' }, logo: (c) => svg(900, 560, `<path d="M320 160a130 130 0 0 0 260 0z" fill="none" stroke="${c}" stroke-width="18"/>${word('深夜麵', 450, 500, 230, c, 'Yuanti TC', 700)}`), pick: { say: '越晚，越香', ask: '留言「{keyword}」', sub: '傳菜單和優惠給你' }, keyword: '宵夜' },
  fill: { colors: { main: '#1F8A70', ink: '#17493C', accent: '#FF8A5B' }, logo: (c) => svg(760, 900, `<path d="M180 120h400l-50 470q-5 40-50 40H280q-45 0-50-40z" fill="${c}"/><rect x="150" y="70" width="460" height="46" rx="23" fill="${c}"/>${word('日青茶', 380, 830, 180, c, 'Yuanti TC', 700)}`), pick: { font: 'round', say: '現在，來一杯剛剛好', ask: '留言「{keyword}」', sub: '門市今天就能用' }, keyword: '買一送一' },
  card: { colors: { main: '#1E3A34', ink: '#17231F', accent: '#D9B46A' }, logo: (c) => svg(900, 460, `<path d="M330 170L450 40l120 130M362 140v80h176v-80" fill="none" stroke="${c}" stroke-width="10"/>${word('安和不動產', 450, 390, 150, c, 'Songti TC', 900)}`), pick: { say: '陪你慢慢看，不催你買，也不會一直打電話', ask: '私訊「{keyword}」', sub: '一對一，先聊需求' }, keyword: '看屋' },
  note: { colors: { main: '#E8413A', ink: '#23395B', accent: '#FFD84A' }, logo: (c) => svg(900, 260, word('想通數學', 450, 190, 200, c, 'HanziPen TC', 700)), pick: { say: '不是背起來，是想通了', ask: '留言「{keyword}」', sub: '這一題的筆記傳給你' }, keyword: '講義' },
  chat: { colors: { main: '#5B5BF0', ink: '#1D2140', accent: '#FFB84D' }, logo: (c) => svg(900, 300, `<rect x="20" y="30" width="240" height="240" rx="64" fill="${c}"/><path d="M85 155l40 42 73-89" fill="none" stroke="#fff" stroke-width="26" stroke-linecap="round" stroke-linejoin="round"/>${word('排班通', 590, 220, 190, c)}`), pick: { lead: '班表又撞班了', say: '交給我，三分鐘排好', ask: '留言「{keyword}」免費試用', sub: '從今天開始，準時下班' }, keyword: '排班' },
};

const args = process.argv.slice(2);
const wide = args.includes('--wide');
const [out = 'work/ending-gallery', ...acts] = args.filter((x) => !x.startsWith('--'));
const dir = resolve(out);
mkdirSync(dir, { recursive: true });
const size = wide ? { width: 1920, height: 1080, fps: 30 } : { width: 1080, height: 1920, fps: 30 };
const zone = wide ? WIDE_ZONE : zoneFor('all');
// 瀏覽器換分頁時 Remotion 會印一串沒有影響的錯誤
const say = console.error;
console.error = (...a: unknown[]) => (/bringToFront/.test(String((a[0] as Error)?.stack ?? a[0])) ? undefined : say(...a));
let bad = 0;
async function one(act: EndingAct) {
  const shop = SHOPS[act];
  const base = loadBrand();
  const brand: Brand = brandWith({ ...base, ending: { ...base.ending!, act, seconds: 5, font: 'sans', problems: [], colors: shop.colors } }, { act, ...shop.pick });
  delete brand.ending!.line;
  if (shop.pick.line) brand.ending!.line = shop.pick.line;
  const made = endingOnly(brand, shop.keyword ? { keyword: shop.keyword } : undefined, size, DEFAULT_PROPS, '')!;
  made.props.outro!.ending!.logo = { dark: shop.logo(shop.colors.main), light: shop.logo('#FFFFFF') };
  const at = [0.12, 0.24, 0.4, 0.6, 0.9, 1.3, 1.7, 2.1, 2.6, 3.1, 4.8];
  const shots = at.map((_, i) => join(dir, `${act}-${i}.jpg`));
  const draw = async (k: number) => {
    for (let i = k; i < at.length; i += 2) await renderFrame({ ...made.props, video: { kind: 'segments', segments: [] } }, Math.round(at[i]! * 30), shots[i]!, wide ? 0.25 : 0.33);
  };
  const [issues, over] = await Promise.all([checkEnding(made.props, dir, zone), findOverlaps(made.props, dir), draw(0), draw(1)]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', ...shots.flatMap((f) => ['-i', f]), '-filter_complex', `${shots.map((_, i) => `[${i}]`).join('')}${wide ? `xstack=inputs=11:layout=${at.map((_, i) => `${(i % 4) * 480}_${Math.floor(i / 4) * 270}`).join('|')}` : 'hstack=inputs=11'}`, join(dir, `${act}${wide ? '-wide' : ''}.jpg`)]);
  bad += issues.length + over.overlaps.length;
  console.log(`${act} ${endingName(act)}：${issues.length || over.overlaps.length ? '' : '通過'}${[...issues, ...over.overlaps.map((x) => JSON.stringify(x))].map((x) => `\n  - ${x}`).join('')}`);
}
const todo = [...((acts.length ? acts : ENDING_ACT_IDS) as EndingAct[])];
await Promise.all([0, 1].map(async () => {
  for (let a = todo.shift(); a; a = todo.shift()) await one(a);
}));
process.exit(bad ? 1 : 0);
