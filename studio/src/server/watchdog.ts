// 看門狗：長時間的工作（Remotion 合成、算預覽圖）一段時間沒有進度就判定卡住，
// 讓呼叫端收拾（例如關掉瀏覽器）後重試，而不是無聲地一直等下去。

export class StallError extends Error {
  constructor(
    readonly label: string,
    readonly stallMs: number,
  ) {
    super(`${label}卡住：${Math.round(stallMs / 1000)} 秒沒有進度`);
    this.name = 'StallError';
  }
}

/** promise 在 ms 內沒有結果就以 StallError 結束（原本的 promise 之後的結果會被忽略，不會變成未處理的錯誤） */
export function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return withWatchdog(() => p, { stallMs: ms, label });
}

/**
 * 執行 run，每呼叫一次 beat() 就算有進度。超過 stallMs 沒有進度：呼叫 onStall（取消、關瀏覽器）
 * 並以 StallError 結束，不等 run 自己收尾；run 之後才丟的錯誤會被吃掉。
 */
export function withWatchdog<T>(
  run: (beat: () => void) => Promise<T>,
  opts: { stallMs: number; label: string; onStall?: () => void },
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const stall = () =>
      finish(() => {
        try {
          opts.onStall?.();
        } catch {
          // 收拾失敗不影響回報卡住
        }
        reject(new StallError(opts.label, opts.stallMs));
      });
    const arm = () => {
      clearTimeout(timer);
      timer = setTimeout(stall, opts.stallMs);
    };
    arm();
    let work: Promise<T>;
    try {
      work = run(() => {
        if (!settled) arm();
      });
    } catch (err) {
      work = Promise.reject(err);
    }
    work.then(
      (v) => finish(() => resolve(v)),
      (err: unknown) => finish(() => reject(err)),
    );
  });
}

/** 瀏覽器斷線、分頁被關掉、頁面沒回應這類「換一個瀏覽器就會好」的錯誤 */
export function isBrowserBroken(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /Target closed|Session closed|Connection closed|browser has disconnected|Browser closed|Timed out evaluating page function/i.test(msg);
}

/**
 * 卡住（StallError）或瀏覽器斷線時，先 onRetry 收拾再重試，最多 retries 次；其他錯誤直接往外丟。
 * 重試後還是一樣，丟出說明已經重試過的錯誤。
 */
export async function retryOnStall<T>(
  attempt: (n: number) => Promise<T>,
  opts: { retries: number; onRetry?: (err: Error, n: number) => void | Promise<void> },
): Promise<T> {
  for (let n = 0; ; n++) {
    try {
      return await attempt(n);
    } catch (err) {
      const retryable = err instanceof StallError || isBrowserBroken(err);
      if (!retryable) throw err;
      if (n >= opts.retries) {
        const msg = err instanceof Error ? err.message : String(err);
        throw new Error(`${msg}（已自動重開瀏覽器重試 ${opts.retries} 次，還是一樣）`, { cause: err });
      }
      await opts.onRetry?.(err as Error, n);
    }
  }
}
