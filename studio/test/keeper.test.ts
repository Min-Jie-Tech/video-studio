import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Keeper, type KeeperOptions } from '../src/server/keeper.ts';

/** 假的瀏覽器：可以讓它壞掉（檢查丟錯）或凍結（檢查永遠不回應） */
interface Fake {
  id: number;
  state: 'ok' | 'dead' | 'frozen';
  closed: boolean;
}

function setup(over: Partial<KeeperOptions<Fake>> = {}) {
  let seq = 0;
  let clock = 0;
  const opened: Fake[] = [];
  const opts: KeeperOptions<Fake> = {
    open: vi.fn(async () => {
      const f: Fake = { id: ++seq, state: 'ok', closed: false };
      opened.push(f);
      return f;
    }),
    check: vi.fn((f: Fake) => {
      if (f.state === 'dead') return Promise.reject(new Error('Target closed'));
      if (f.state === 'frozen') return new Promise(() => undefined);
      return Promise.resolve();
    }),
    close: vi.fn(async (f: Fake) => {
      f.closed = true;
    }),
    checkTimeoutMs: 5000,
    maxAgeMs: 60_000,
    now: () => clock,
    ...over,
  };
  return { keeper: new Keeper(opts), opts, opened, tick: (ms: number) => (clock += ms) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('共用瀏覽器', () => {
  it('健康的瀏覽器重複使用，只開一次', async () => {
    const { keeper, opts } = setup();
    const a = await keeper.acquire();
    a.release();
    const b = await keeper.acquire();
    b.release();
    expect(a.value).toBe(b.value);
    expect(opts.open).toHaveBeenCalledTimes(1);
  });

  it('同時取用共用同一個，不會開兩個', async () => {
    const { keeper, opts } = setup();
    const [a, b] = await Promise.all([keeper.acquire(), keeper.acquire()]);
    expect(a.value).toBe(b.value);
    expect(opts.open).toHaveBeenCalledTimes(1);
  });

  it('瀏覽器斷線（檢查失敗）：關掉換新的', async () => {
    const { keeper, opened } = setup();
    (await keeper.acquire()).release();
    opened[0]!.state = 'dead';
    const b = await keeper.acquire();
    expect(b.value.id).toBe(2);
    expect(opened[0]!.closed).toBe(true);
  });

  it('瀏覽器凍結（檢查永遠不回應）：逾時後關掉換新的，不會一直等', async () => {
    const { keeper, opened } = setup();
    (await keeper.acquire()).release();
    opened[0]!.state = 'frozen';
    const p = keeper.acquire();
    await vi.advanceTimersByTimeAsync(5000);
    const b = await p;
    expect(b.value.id).toBe(2);
    expect(opened[0]!.closed).toBe(true);
  });

  it('使用中發現壞掉（discard）：關掉，下次取用重開', async () => {
    const { keeper, opened } = setup();
    const a = await keeper.acquire();
    await a.discard('合成影片卡住');
    expect(opened[0]!.closed).toBe(true);
    const b = await keeper.acquire();
    expect(b.value.id).toBe(2);
  });

  it('開太久：沒人在用時換新的；有人在用就先不換', async () => {
    const { keeper, opened, tick } = setup();
    const a = await keeper.acquire();
    tick(61_000);
    const b = await keeper.acquire(); // a 還沒歸還，不能關
    expect(b.value.id).toBe(1);
    a.release();
    b.release();
    const c = await keeper.acquire();
    expect(c.value.id).toBe(2);
    expect(opened[0]!.closed).toBe(true);
  });

  it('開啟失敗：丟錯，下次取用重新開', async () => {
    let fail = true;
    const { keeper } = setup({
      open: vi.fn(async () => {
        if (fail) throw new Error('Failed to launch the browser process!');
        return { id: 9, state: 'ok', closed: false } as Fake;
      }),
    });
    await expect(keeper.acquire()).rejects.toThrow('Failed to launch');
    fail = false;
    await expect(keeper.acquire()).resolves.toMatchObject({ value: { id: 9 } });
  });

  it('新開的也檢查不過：丟錯，不會無限重開', async () => {
    const { keeper, opts } = setup({ check: vi.fn(() => Promise.reject(new Error('Target closed'))) });
    await expect(keeper.acquire()).rejects.toThrow('健康檢查仍然沒通過');
    expect(opts.open).toHaveBeenCalledTimes(2);
  });

  it('關閉卡住也不會擋住重開', async () => {
    const { keeper, opened } = setup({ close: vi.fn(() => new Promise(() => undefined)), closeTimeoutMs: 1000 });
    (await keeper.acquire()).release();
    opened[0]!.state = 'dead';
    const p = keeper.acquire();
    await vi.advanceTimersByTimeAsync(1000);
    await expect(p).resolves.toMatchObject({ value: { id: 2 } });
  });
});
