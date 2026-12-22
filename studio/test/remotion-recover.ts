// 手動檢查（要真的開瀏覽器，約 1 分鐘）：共用瀏覽器被殺掉、凍結，或合成到一半凍結時，算圖會自動恢復、不會無聲卡住。
// 升級 Remotion 後跑一次：cd studio && npx tsx test/remotion-recover.ts
import { execSync } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_PROPS } from '../src/remotion/props.ts';

process.env.STUDIO_RENDER_STALL_MS ??= '8000';
const { renderFrame, renderVideo } = await import('../src/server/remotion.ts');

const dir = mkdtempSync(join(tmpdir(), 'remotion-recover-'));
const browserPids = () =>
  execSync(`pgrep -P ${process.pid} -f 'chrome-headless-shell about:blank' || true`).toString().trim().split('\n').filter(Boolean).map(Number);
const signal = (sig: 'SIGKILL' | 'SIGSTOP') => browserPids().forEach((pid) => process.kill(-pid, sig));
const deadline = <T>(p: Promise<T>, ms: number) =>
  Promise.race([p, new Promise<never>((_, rej) => setTimeout(() => rej(new Error(`${ms / 1000} 秒沒有結果（卡住）`)), ms))]);

let failed = 0;
async function check(name: string, fn: () => Promise<unknown>, ms = 60_000) {
  const t = Date.now();
  try {
    await deadline(fn(), ms);
    console.log(`✓ ${name}（${((Date.now() - t) / 1000).toFixed(1)} 秒）`);
  } catch (err) {
    failed += 1;
    console.log(`✗ ${name}：${err instanceof Error ? err.message : String(err)}`);
  }
}

const still = join(dir, 'still.jpg');
await check('第一次算圖', () => renderFrame(DEFAULT_PROPS, 0, still, 0.25));
signal('SIGKILL');
await check('瀏覽器被殺掉後算圖', () => renderFrame(DEFAULT_PROPS, 0, still, 0.25), 30_000);
signal('SIGSTOP');
await check('瀏覽器凍結後算圖', () => renderFrame(DEFAULT_PROPS, 0, still, 0.25), 30_000);

const video = join(dir, 'video.mp4');
let frozen = false;
await check(
  '合成到一半瀏覽器凍結',
  async () => {
    await renderVideo({ ...DEFAULT_PROPS, durationInFrames: 300 }, video, {
      scale: 0.25,
      onProgress: (p) => {
        if (!frozen && p > 0.1) {
          frozen = true;
          signal('SIGSTOP');
        }
      },
    });
    if (!statSync(video).size) throw new Error('輸出檔是空的');
  },
  120_000,
);

rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} 項失敗` : '全部通過');
process.exit(failed ? 1 : 0);
