// 用真的專案檢查「只重算有變的片段」和「整支重算」是不是一樣（DESIGN.md 14.18）。
// 用法：npx tsx test/parts-check.ts <片段接起來的影片> <整支重算的影片>
// 逐格比：格數、每一格的時間、畫面（8×8 小格的平均亮度差）、聲音（逐取樣）。有一項不對就失敗。
import { spawn } from 'node:child_process';
import { worstBlock } from '../src/model/picture-keys.ts';
import { videoPts } from './frames.ts';

const [a, b] = process.argv.slice(2);
if (!a || !b) {
  console.error('用法：npx tsx test/parts-check.ts <片段接起來的影片> <整支重算的影片>');
  process.exit(2);
}
/** 兩邊都縮到這個大小再比（和輸出時的抽查一樣） */
const [W, H] = [272, 480];
const SIZE = W * H;

/** 一格一格讀，不把整支放進記憶體 */
async function* frames(file: string) {
  const p = spawn('ffmpeg', ['-v', 'error', '-i', file, '-vf', `scale=${W}:${H}:flags=area,format=gray`, '-fps_mode', 'passthrough', '-f', 'rawvideo', '-'], { stdio: ['ignore', 'pipe', 'inherit'] });
  let rest = Buffer.alloc(0);
  for await (const d of p.stdout as AsyncIterable<Buffer>) {
    rest = Buffer.concat([rest, d]);
    while (rest.length >= SIZE) {
      yield new Uint8Array(rest.subarray(0, SIZE));
      rest = rest.subarray(SIZE);
    }
  }
}

const sound = (file: string) =>
  new Promise<Int16Array>((resolve, reject) => {
    const p = spawn('ffmpeg', ['-v', 'error', '-i', file, '-vn', '-ac', '1', '-ar', '48000', '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'inherit'] });
    const chunks: Buffer[] = [];
    p.stdout.on('data', (d: Buffer) => chunks.push(d));
    p.on('error', reject);
    p.on('close', () => {
      const all = Buffer.concat(chunks);
      resolve(new Int16Array(all.buffer.slice(all.byteOffset, all.byteOffset + (all.length & ~1))));
    });
  });

async function compareFramesOf() {
  const [x, y] = [frames(a!), frames(b!)];
  const diffs: number[] = [];
  for (;;) {
    const [p, q] = await Promise.all([x.next(), y.next()]);
    if (p.done || q.done) return { diffs, same: Boolean(p.done && q.done) };
    diffs.push(worstBlock(p.value, q.value, W));
  }
}

const [picture, s1, s2] = await Promise.all([compareFramesOf(), sound(a), sound(b)]);
const problems: string[] = [];
const [p1, p2] = [videoPts(a), videoPts(b)];
if (!picture.same || p1.length !== p2.length) problems.push(`格數不一樣：${p1.length} 和 ${p2.length}`);
const late = p1.findIndex((t, i) => Math.abs(t - (p2[i] ?? 0)) > 0.001);
if (late >= 0) problems.push(`第 ${late} 格的時間不一樣`);
const worst = picture.diffs.reduce((m, d, i) => (d > picture.diffs[m]! ? i : m), 0);
if (picture.diffs[worst]! > 10) problems.push(`第 ${worst} 格畫面不一樣`);

const n = Math.min(s1.length, s2.length);
let [peak, power, base] = [0, 0, 0];
for (let i = 0; i < n; i++) {
  const d = s1[i]! - s2[i]!;
  peak = Math.max(peak, Math.abs(d));
  power += d * d;
  base += s1[i]! * s1[i]!;
}
const below = power ? 10 * Math.log10(power / Math.max(1, base)) : -Infinity;
if (Math.abs(s1.length - s2.length) > 4800) problems.push(`聲音長度差 ${((s1.length - s2.length) / 48).toFixed(0)} 毫秒`);
if (below > -40) problems.push(`聲音不一樣（差異只比原聲小 ${(-below).toFixed(0)} dB）`);

console.log(`畫面：${picture.diffs.length} 格，差最多的是第 ${worst} 格（${picture.diffs[worst]!.toFixed(2)}／255，超過 10 算不一樣）`);
console.log(`聲音：差異比原聲小 ${(-below).toFixed(0)} dB，單一取樣最多差 ${peak}／32767`);
console.log(problems.length ? `✗ ${problems.join('；')}` : '✓ 一樣');
process.exit(problems.length ? 1 : 0);
