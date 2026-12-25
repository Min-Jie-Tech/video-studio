// Remotion 算圖：合成元件只打包一次、瀏覽器共用，之後的預覽圖和輸出都重複使用。
// 共用的瀏覽器跑久了可能斷線或沒回應，而 Remotion 對這種瀏覽器下指令會永遠等不到回覆（不報錯、CPU 0%），
// 所以每次取用前先做健康檢查（壞了、開太久就重開），合成過程也有看門狗：太久沒進度就關掉瀏覽器、
// 換新的重試一次，還是卡住就回報錯誤。
// 改了 src/remotion/ 要重啟服務才會重新打包。
import { existsSync, renameSync } from 'node:fs';
import { extname, join } from 'node:path';
import { bundle } from '@remotion/bundler';
import {
  type CancelSignal,
  ensureBrowser,
  type HeadlessBrowser,
  makeCancelSignal,
  openBrowser,
  renderFrames,
  renderMedia,
  renderStill,
  selectComposition,
} from '@remotion/renderer';
import type { ProbeProps } from '../remotion/Probe.tsx';
import type { ShortProps } from '../remotion/props.ts';
import { Keeper } from './keeper.ts';
import { STUDIO_DIR } from './paths.ts';
import { isBrowserBroken, retryOnStall, StallError, withWatchdog } from './watchdog.ts';

const COMPOSITION = 'Short';
const envMs = (v: string | undefined, fallback: number) => (Number(v) > 0 ? Number(v) : fallback);
/** 合成影片多久沒有任何進度算卡住（正常每幾百毫秒就有一格） */
const VIDEO_STALL_MS = envMs(process.env.STUDIO_RENDER_STALL_MS, 120_000);
/** 單張畫面（預覽圖、封面，含挑選合成元件）最多等多久 */
const STILL_STALL_MS = envMs(process.env.STUDIO_STILL_STALL_MS, 60_000);

const log = (msg: string) => console.log(`[Remotion] ${msg}`);

let serveUrl: Promise<string> | null = null;

/** 打包結果放在系統暫存資料夾，macOS 會清掉放太久的檔案；不見了就重新打包 */
async function getBundle(): Promise<string> {
  const current = serveUrl;
  if (current) {
    const url = await current.catch(() => null);
    if (url && existsSync(join(url, 'index.html'))) return url;
    if (url) log('打包結果不見了，重新打包');
    if (serveUrl === current) serveUrl = null;
  }
  if (!serveUrl) {
    const p: Promise<string> = bundle({
      entryPoint: join(STUDIO_DIR, 'src', 'remotion', 'index.ts'),
      publicDir: join(STUDIO_DIR, 'remotion-public'),
    }).catch((err: unknown) => {
      if (serveUrl === p) serveUrl = null;
      throw err;
    });
    serveUrl = p;
  }
  return serveUrl;
}

const browsers = new Keeper<HeadlessBrowser>({
  open: async () => {
    await ensureBrowser();
    return openBrowser('chrome');
  },
  // Browser.getVersion 不動到任何分頁；斷線或凍結的瀏覽器不會回應，由逾時判定壞掉
  check: (b) => (b.connection.send as unknown as (method: string) => Promise<unknown>).call(b.connection, 'Browser.getVersion'),
  // 會用 SIGKILL 結束整個瀏覽器程序群組，還在等它回應的指令會跟著失敗
  close: (b) => b.close({ silent: true }),
  checkTimeoutMs: 5_000,
  maxAgeMs: 6 * 60 * 60_000,
  log,
});

/** 服務啟動時先在背景準備好，第一張預覽圖才不用等 */
export function warmUp() {
  Promise.all([getBundle(), browsers.warm()])
    .then(() => console.log('Remotion 已就緒'))
    .catch((err: unknown) => console.error('Remotion 準備失敗：', err));
}

interface Attempt {
  url: string;
  browser: HeadlessBrowser;
  /** 有進度時呼叫，看門狗重新計時 */
  beat: () => void;
  cancelSignal: CancelSignal;
  /** 第幾次嘗試（0 起算） */
  attempt: number;
}

/** 借一個健康的瀏覽器執行 work；卡住（stallMs 沒進度）或瀏覽器斷線就關掉它、換新的重試一次 */
function withBrowser<T>(label: string, stallMs: number, work: (a: Attempt) => Promise<T>): Promise<T> {
  return retryOnStall(
    async (attempt) => {
      const url = await getBundle();
      const lease = await browsers.acquire();
      const { cancelSignal, cancel } = makeCancelSignal();
      try {
        const result = await withWatchdog((beat) => work({ url, browser: lease.value, beat, cancelSignal, attempt }), {
          stallMs,
          label,
          onStall: cancel,
        });
        lease.release();
        return result;
      } catch (err) {
        // 卡住或斷線：這個瀏覽器不能再用（關掉它也讓還卡在裡面的指令失敗收尾）
        if (err instanceof StallError || isBrowserBroken(err)) await lease.discard(err instanceof Error ? err.message : String(err));
        else lease.release();
        throw err;
      }
    },
    { retries: 1, onRetry: (err) => log(`${err.message}，重開瀏覽器再試一次`) },
  );
}

export async function renderFrame(props: ShortProps, frame: number, output: string, scale: number, format: 'jpeg' | 'png' = 'jpeg') {
  await withBrowser('算單張畫面', STILL_STALL_MS, async ({ url, browser, beat, cancelSignal }) => {
    const composition = await selectComposition({ serveUrl: url, id: COMPOSITION, inputProps: props, puppeteerInstance: browser });
    beat();
    await renderStill({
      serveUrl: url,
      composition,
      inputProps: props,
      frame: Math.max(0, Math.min(composition.durationInFrames - 1, frame)),
      output,
      imageFormat: format,
      ...(format === 'jpeg' && { jpegQuality: 82 }),
      scale,
      puppeteerInstance: browser,
      cancelSignal,
    });
  });
}

/** 疊字檢查用的畫面：每個 moment 一張 PNG，檔名依順序 */
export async function renderProbe(props: ProbeProps, outputDir: string, scale: number) {
  await withBrowser('疊字檢查', VIDEO_STALL_MS, async ({ url, browser, beat, cancelSignal }) => {
    const composition = await selectComposition({ serveUrl: url, id: 'Probe', inputProps: props, puppeteerInstance: browser });
    beat();
    await renderFrames({
      serveUrl: url,
      composition,
      inputProps: props,
      outputDir,
      imageFormat: 'png',
      frameRange: [0, props.moments.length - 1],
      scale,
      muted: true,
      puppeteerInstance: browser,
      cancelSignal,
      onStart: () => beat(),
      onFrameUpdate: () => beat(),
    });
  });
}

export async function renderVideo(
  props: ShortProps,
  output: string,
  opts: { scale?: number; crf?: number; onProgress?: (p: number) => void; transparent?: boolean },
) {
  // 透明疊層用 ProRes 4444（保留透明通道），其他用 H.264
  const format = opts.transparent
    ? ({ codec: 'prores', proResProfile: '4444', pixelFormat: 'yuva444p10le', imageFormat: 'png', muted: true } as const)
    : ({ codec: 'h264', crf: opts.crf ?? 18, imageFormat: 'jpeg', jpegQuality: 92 } as const);
  await withBrowser('合成影片', VIDEO_STALL_MS, async ({ url, browser, beat, cancelSignal, attempt }) => {
    const composition = await selectComposition({ serveUrl: url, id: COMPOSITION, inputProps: props, puppeteerInstance: browser });
    beat();
    // 重試時先寫到另一個檔案再改名，避免被上一次（已取消）的收尾動到
    const ext = extname(output);
    const target = attempt === 0 ? output : `${output.slice(0, output.length - ext.length)}.retry${attempt}${ext}`;
    // 瀏覽器凍結時 Remotion 仍會一直回報同樣的進度，要真的有新的影格算好／編碼好才算有進度
    let lastKey = '';
    await renderMedia({
      serveUrl: url,
      composition,
      inputProps: props,
      outputLocation: target,
      ...format,
      scale: opts.scale ?? 1,
      puppeteerInstance: browser,
      cancelSignal,
      onStart: () => beat(),
      onDownload: () => () => beat(),
      onProgress: ({ progress, renderedFrames, encodedFrames, stitchStage }) => {
        const key = `${renderedFrames}/${encodedFrames}/${stitchStage}`;
        if (key !== lastKey) {
          lastKey = key;
          beat();
        }
        opts.onProgress?.(progress);
      },
    });
    if (target !== output) renameSync(target, output);
  });
}
