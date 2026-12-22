// 檢查「每一格是素材的第幾格」用的小工具（給 segments.test.ts、frame-accuracy.ts 用）。
// 測試素材每一格都印著自己格號的條碼：畫面切成 16 條直條，第 b 條亮代表格號的第 b 個位元是 1（最左邊是最低位）。
// 縮放、壓縮、Remotion 疊加後仍讀得出來，所以可以逐格比對成片拿的是素材的哪一格。
import { execFileSync } from 'node:child_process';

const BITS = 16;

/** 產生條碼測試影片（沒有聲音） */
export function makeBarcodeClip(out: string, opts: { fps: number; seconds: number; width: number; height: number }) {
  const { fps, seconds, width, height } = opts;
  execFileSync('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'lavfi', '-i', `color=c=black:s=${width}x${height}:r=${fps}:d=${seconds}`,
    '-vf', `format=yuv420p,geq=lum='if(mod(floor(N/pow(2,floor(X*${BITS}/W))),2),235,16)':cb=128:cr=128`,
    '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '10', '-pix_fmt', 'yuv420p', out,
  ]);
}

/** 逐格讀出條碼上的格號 */
export function readFrameIndices(file: string): number[] {
  const raw = execFileSync(
    'ffmpeg',
    ['-v', 'error', '-i', file, '-vf', `scale=${BITS}:1:flags=area,format=gray`, '-f', 'rawvideo', '-'],
    { maxBuffer: 1 << 28 },
  );
  const out: number[] = [];
  for (let i = 0; i + BITS <= raw.length; i += BITS) {
    let n = 0;
    for (let b = 0; b < BITS; b += 1) if (raw[i + b]! > 128) n += 2 ** b;
    out.push(n);
  }
  return out;
}

/** 影像軌每個封包的顯示時間（秒，照顯示順序排） */
export function videoPts(file: string): number[] {
  const csv = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file]).toString();
  return csv
    .split('\n')
    .map((l) => l.trim().replace(/,$/, ''))
    .filter(Boolean)
    .map(Number)
    .sort((a, b) => a - b);
}

/** 沒落在 1/fps 格線上的時間戳記（容許 0.1 毫秒誤差） */
export function offGrid(pts: number[], fps: number) {
  return pts.filter((t) => Math.abs(t * fps - Math.round(t * fps)) * (1000 / fps) > 0.1);
}

/** 比對讀到的格號和預期：回傳不一樣的格（最多 limit 筆）和重複格數 */
export function compareFrames(got: number[], want: number[], limit = 10) {
  const wrong: { at: number; got: number | undefined; want: number | undefined }[] = [];
  for (let i = 0; i < Math.max(got.length, want.length); i += 1) {
    if (got[i] !== want[i] && wrong.length < limit) wrong.push({ at: i, got: got[i], want: want[i] });
  }
  const repeats = got.filter((n, i) => i > 0 && n === got[i - 1]).length;
  const mismatches = got.reduce((c, n, i) => c + (n === want[i] ? 0 : 1), 0) + Math.max(0, want.length - got.length);
  return { wrong, repeats, mismatches };
}

/** 素材第 from 格起連續 n 格的格號 */
export const range = (from: number, n: number) => Array.from({ length: n }, (_, i) => from + i);
