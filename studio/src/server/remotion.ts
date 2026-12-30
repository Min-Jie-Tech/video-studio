// Remotion 算圖：合成元件只打包一次、瀏覽器共用，之後的預覽圖和輸出都重複使用。
// 共用的瀏覽器跑久了可能斷線或沒回應，而 Remotion 對這種瀏覽器下指令會永遠等不到回覆（不報錯、CPU 0%），
// 所以每次取用前先做健康檢查（壞了、開太久就重開），合成過程也有看門狗：太久沒進度就關掉瀏覽器、
// 換新的重試一次，還是卡住就回報錯誤。
// 改了 src/remotion/ 要重啟服務才會重新打包。
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, renameSync } from 'node:fs';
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
import { VERSION } from 'remotion/version';
import type { RulerProps } from '../remotion/FontRuler.tsx';
import type { ProbeProps } from '../remotion/Probe.tsx';
import type { ShortProps } from '../remotion/props.ts';
import { findBrowser } from './browser.ts';
import { renderTabs } from './host.ts';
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
    const found = findBrowser(STUDIO_DIR);
    if (found) {
      log(`用這台電腦現成的瀏覽器：${found.path}`);
      return openBrowser('chrome', { browserExecutable: found.path, chromeMode: found.mode });
    }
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

const engineIds = new Map<string, string>();
/**
 * 現在這份合成程式的指紋（打包好的程式、字型、Remotion 版本）。片段快取用：程式改了，以前畫的就不能沿用。
 * 一定要看打包結果、不能看原始碼：服務開著的時候改了程式，實際在畫的還是舊的那份。
 */
export async function engineId(): Promise<string> {
  const dir = await getBundle();
  const known = engineIds.get(dir);
  if (known) return known;
  const hash = createHash('sha1').update(VERSION);
  const files = (readdirSync(dir, { recursive: true }) as string[]).filter((f) => /\.(js|ttf|otf|woff2?|png|svg)$/i.test(f)).toSorted();
  for (const f of files) hash.update(f).update(readFileSync(join(dir, f)));
  const id = hash.digest('hex').slice(0, 16);
  engineIds.set(dir, id);
  return id;
}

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
function withBrowser<T>(label: string, stallMs: number, work: (a: Attempt) => Promise<T>, signal?: AbortSignal): Promise<T> {
  return retryOnStall(
    async (attempt) => {
      // 取消的工作不重試
      signal?.throwIfAborted();
      const url = await getBundle();
      const lease = await browsers.acquire();
      const { cancelSignal, cancel } = makeCancelSignal();
      signal?.addEventListener('abort', cancel, { once: true });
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
      } finally {
        signal?.removeEventListener('abort', cancel);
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

/** 用算影片的瀏覽器量一款字型；打不開就回 error */
export async function measureFont(props: Omit<RulerProps, 'result'>): Promise<NonNullable<RulerProps['result']>> {
  return withBrowser('量字型', STILL_STALL_MS * 2, async ({ url, browser }) => {
    const c = await selectComposition({ serveUrl: url, id: 'FontRuler', inputProps: props, puppeteerInstance: browser, timeoutInMilliseconds: 90_000 });
    return (c.props as RulerProps).result ?? { error: '沒有量到結果' };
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

export interface VideoOptions {
  scale?: number;
  crf?: number;
  onProgress?: (p: number) => void;
  /** 透明疊層用 ProRes 4444（保留透明通道），其他用 H.264 */
  transparent?: boolean;
  /** 只算這幾格（含頭含尾）的畫面，不含聲音；每 every 格放一個關鍵影格，之後才能不重新壓縮就切開 */
  part?: { from: number; to: number; every: number };
  /** 只算聲音（wav）：畫面不畫，快很多 */
  soundOnly?: boolean;
  /** 同時算幾格；沒給用 Remotion 的預設（CPU 核心數的一半） */
  concurrency?: number;
  signal?: AbortSignal;
}

export async function renderVideo(props: ShortProps, output: string, opts: VideoOptions) {
  const { part, signal } = opts;
  const format = opts.soundOnly
    ? ({ codec: 'wav', audioCodec: 'pcm-16', imageFormat: 'none' } as const)
    : opts.transparent
      ? ({ codec: 'prores', proResProfile: '4444', pixelFormat: 'yuva444p10le', imageFormat: 'png', muted: true } as const)
      : // 沒寫 colorSpace 的話，顏色照舊電視的規格轉、又沒標示，播放時會偏亮偏濃
        ({ codec: 'h264', crf: opts.crf ?? 18, imageFormat: 'jpeg', jpegQuality: 92, colorSpace: 'bt709' } as const);
  const tabs = renderTabs(opts.concurrency);
  const inputProps: ShortProps = opts.soundOnly ? { ...props, soundOnly: true } : props;
  await withBrowser(
    opts.soundOnly ? '混音' : '合成影片',
    VIDEO_STALL_MS,
    async ({ url, browser, beat, cancelSignal, attempt }) => {
      const composition = await selectComposition({ serveUrl: url, id: COMPOSITION, inputProps, puppeteerInstance: browser });
      beat();
      // 重試時先寫到另一個檔案再改名，避免被上一次（已取消）的收尾動到
      const ext = extname(output);
      const target = attempt === 0 ? output : `${output.slice(0, output.length - ext.length)}.retry${attempt}${ext}`;
      // 瀏覽器凍結時 Remotion 仍會一直回報同樣的進度，要真的有新的影格算好／編碼好才算有進度
      let lastKey = '';
      await renderMedia({
        serveUrl: url,
        composition,
        inputProps,
        outputLocation: target,
        ...format,
        scale: opts.scale ?? 1,
        ...(tabs && { concurrency: tabs }),
        ...(part && {
          frameRange: [part.from, part.to] as [number, number],
          muted: true,
          ffmpegOverride: ({ args }: { args: string[] }) => keyframesEvery(args, part.every),
        }),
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
    },
    signal,
  );
}

/** 在壓縮影像的那一道 ffmpeg 加上固定間隔的關鍵影格（IDR）；其他道（接聲音、直接複製）不動 */
export function keyframesEvery(args: string[], every: number): string[] {
  const at = args.indexOf('libx264');
  if (at < 0) return args;
  return [...args.slice(0, at + 1), '-force_key_frames', `expr:eq(mod(n,${every}),0)`, '-forced-idr', '1', ...args.slice(at + 1)];
}
