import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isBrowserBroken, retryOnStall, StallError, withTimeout, withWatchdog } from '../src/server/watchdog.ts';

const never = <T>() => new Promise<T>(() => undefined);
const later = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('看門狗', () => {
  it('工作在時限內完成就照常回傳', async () => {
    const p = withWatchdog(() => later(500, 'ok'), { stallMs: 1000, label: '合成影片' });
    await vi.advanceTimersByTimeAsync(500);
    await expect(p).resolves.toBe('ok');
  });

  it('一直沒有進度：呼叫 onStall 並回報卡住，不會永遠等', async () => {
    const onStall = vi.fn();
    const p = withWatchdog(() => never(), { stallMs: 1000, label: '合成影片', onStall });
    const check = expect(p).rejects.toThrow(StallError);
    await vi.advanceTimersByTimeAsync(1000);
    await check;
    await expect(p).rejects.toThrow('合成影片卡住：1 秒沒有進度');
    expect(onStall).toHaveBeenCalledTimes(1);
  });

  it('有持續回報進度就不算卡住', async () => {
    const onStall = vi.fn();
    const p = withWatchdog(
      async (beat) => {
        for (let i = 0; i < 5; i++) {
          await later(800, null);
          beat();
        }
        return 'done';
      },
      { stallMs: 1000, label: 'x', onStall },
    );
    await vi.advanceTimersByTimeAsync(4000);
    await expect(p).resolves.toBe('done');
    expect(onStall).not.toHaveBeenCalled();
  });

  it('判定卡住之後，原本的工作才失敗也不會變成未處理的錯誤', async () => {
    const p = withWatchdog(() => new Promise((_, rej) => setTimeout(() => rej(new Error('Target closed')), 5000)), {
      stallMs: 1000,
      label: 'x',
    });
    const check = expect(p).rejects.toThrow(StallError);
    await vi.advanceTimersByTimeAsync(6000);
    await check;
  });

  it('工作直接丟錯就照原樣往外丟', async () => {
    const p = withWatchdog(
      () => {
        throw new Error('壞掉');
      },
      { stallMs: 1000, label: 'x' },
    );
    await expect(p).rejects.toThrow('壞掉');
  });

  it('withTimeout：永遠不回應的 promise 會逾時', async () => {
    const p = withTimeout(never(), 5000, '健康檢查');
    const check = expect(p).rejects.toThrow(StallError);
    await vi.advanceTimersByTimeAsync(5000);
    await check;
  });
});

describe('卡住重試', () => {
  it('第一次卡住、第二次成功：收拾後重試一次', async () => {
    const onRetry = vi.fn();
    const attempt = vi.fn(async (n: number) => {
      if (n === 0) throw new StallError('合成影片', 120_000);
      return 'ok';
    });
    await expect(retryOnStall(attempt, { retries: 1, onRetry })).resolves.toBe('ok');
    expect(attempt).toHaveBeenCalledTimes(2);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('瀏覽器斷線的錯誤也重試', async () => {
    const attempt = vi.fn(async (n: number) => {
      if (n === 0) throw new Error('Protocol error (Target.createTarget): Target closed. https://www.remotion.dev/docs/target-closed');
      return 'ok';
    });
    await expect(retryOnStall(attempt, { retries: 1 })).resolves.toBe('ok');
  });

  it('重試後還是卡住：回報清楚的錯誤，說明已經重試過', async () => {
    const attempt = vi.fn(async () => {
      throw new StallError('合成影片', 120_000);
    });
    await expect(retryOnStall(attempt, { retries: 1 })).rejects.toThrow('合成影片卡住：120 秒沒有進度（已自動重開瀏覽器重試 1 次，還是一樣）');
    expect(attempt).toHaveBeenCalledTimes(2);
  });

  it('其他錯誤（例如素材有問題）不重試', async () => {
    const attempt = vi.fn(async () => {
      throw new Error('找不到素材');
    });
    await expect(retryOnStall(attempt, { retries: 1 })).rejects.toThrow('找不到素材');
    expect(attempt).toHaveBeenCalledTimes(1);
  });

  it('分辨瀏覽器壞掉的錯誤', () => {
    expect(isBrowserBroken(new Error('Protocol error (Runtime.callFunctionOn): Session closed.'))).toBe(true);
    expect(isBrowserBroken(new Error('Timed out evaluating page function "(f) => f"'))).toBe(true);
    expect(isBrowserBroken(new Error('ENOENT: no such file'))).toBe(false);
  });
});
