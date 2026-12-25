// 品牌專屬片尾：一格一格和參考影片比（搬進系統前後長相要一樣）。
// 用法：cd studio && npx tsx test/ending-own.ts <風格包> <參考影片.mp4> <輸出資料夾> [每幾格看一次]
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { DEFAULT_PROPS } from '../src/remotion/props.ts';
import { endingOnly, endingSeal } from '../src/server/ending.ts';
import { renderFrame } from '../src/server/remotion.ts';
import { packBrand } from '../src/server/style.ts';

const say = console.error;
console.error = (...a: unknown[]) => (/bringToFront/.test(String((a[0] as Error)?.stack ?? a[0])) ? undefined : say(...a));
const [pack, video, out, step = '5'] = process.argv.slice(2);
if (!pack || !video || !out) throw new Error('用法：npx tsx test/ending-own.ts <風格包> <參考影片.mp4> <輸出資料夾> [每幾格]');
const dir = resolve(out);
mkdirSync(dir, { recursive: true });
const brand = packBrand(pack);
const made = endingOnly(brand, undefined, { width: 1080, height: 1920, fps: 30 }, DEFAULT_PROPS, '')!;
console.log(`片尾 ${made.props.durationInFrames} 格，指紋 ${endingSeal(brand)}${made.issues.map((x) => `\n  - ${x}`).join('')}`);
const frames = Array.from({ length: Math.ceil(made.props.durationInFrames / Number(step)) }, (_, i) => i * Number(step));
const todo = [...frames];
await Promise.all([0, 1, 2].map(async () => {
  for (let f = todo.shift(); f !== undefined; f = todo.shift()) await renderFrame({ ...made.props, video: { kind: 'segments', segments: [] } }, f, join(dir, `n${String(f).padStart(4, '0')}.png`), 0.5, 'png');
}));
execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', resolve(video), '-vf', `select=not(mod(n\\,${step})),scale=540:960:flags=area`, '-fps_mode', 'passthrough', '-start_number', '0', join(dir, 'r%04d.png')]);
const gray = (file: string) => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 26 });
let worst = { f: 0, big: 0, mean: 0 };
for (const [i, f] of frames.entries()) {
  const [a, b] = [gray(join(dir, `n${String(f).padStart(4, '0')}.png`)), gray(join(dir, `r${String(i).padStart(4, '0')}.png`))];
  let [sum, big] = [0, 0];
  for (let k = 0; k < a.length; k++) {
    const d = Math.abs(a[k]! - b[k]!);
    sum += d;
    if (d > 60) big += 1;
  }
  const r = { f, big: big / a.length, mean: sum / a.length };
  if (r.big > worst.big) worst = r;
  if (r.big > 0.002) console.log(`第 ${f} 格差很多：${(r.big * 100).toFixed(2)}% 的像素差超過 60，平均差 ${r.mean.toFixed(2)}`);
}
console.log(`比了 ${frames.length} 格；差最多的是第 ${worst.f} 格：${(worst.big * 100).toFixed(3)}% 的像素差超過 60，平均差 ${worst.mean.toFixed(2)}（影片壓縮本身就有 1–2）`);
process.exit(worst.big > 0.002 ? 1 : 0);
