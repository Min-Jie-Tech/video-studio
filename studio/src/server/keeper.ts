// 常駐共用資源（Remotion 的無頭瀏覽器）：每次取用前先做健康檢查，
// 壞了（檢查失敗或沒回應）就關掉重開；開太久而且沒人在用時也換新的，避免服務跑久了越來越不穩。
import { withTimeout } from './watchdog.ts';

export interface KeeperOptions<T> {
  open: () => Promise<T>;
  /** 健康檢查：丟錯或超過 checkTimeoutMs 沒回應都算壞掉 */
  check: (value: T) => Promise<unknown>;
  close: (value: T) => Promise<unknown>;
  checkTimeoutMs: number;
  /** 關閉最多等多久（關不掉也不擋後面的工作） */
  closeTimeoutMs?: number;
  /** 開超過這麼久、而且沒人在用時，下次取用前換新的 */
  maxAgeMs: number;
  now?: () => number;
  log?: (msg: string) => void;
}

export interface Lease<T> {
  value: T;
  /** 用完歸還 */
  release(): void;
  /** 這個實例壞了：關掉它，下次取用會重開 */
  discard(reason: string): Promise<void>;
}

interface Slot<T> {
  value: Promise<T>;
  openedAt: number;
  users: number;
  dead: boolean;
}

export class Keeper<T> {
  private slot: Slot<T> | null = null;
  private readonly now: () => number;

  constructor(private readonly opts: KeeperOptions<T>) {
    this.now = opts.now ?? Date.now;
  }

  /** 取得一個通過健康檢查的實例；剛開好的也檢查不過就丟錯 */
  async acquire(): Promise<Lease<T>> {
    for (let tries = 0; ; tries++) {
      const slot = this.current();
      slot.users += 1;
      let value: T;
      try {
        value = await slot.value;
      } catch (err) {
        slot.users -= 1;
        throw err;
      }
      if (await this.healthy(value)) return this.lease(slot, value);
      slot.users -= 1;
      await this.kill(slot, '健康檢查沒通過');
      if (tries >= 1) throw new Error('瀏覽器重開後健康檢查仍然沒通過');
    }
  }

  /** 先在背景開好（服務啟動時用） */
  async warm(): Promise<void> {
    (await this.acquire()).release();
  }

  private current(): Slot<T> {
    const s = this.slot;
    if (s && !s.dead && s.users === 0 && this.now() - s.openedAt > this.opts.maxAgeMs) {
      void this.kill(s, '已經開很久，換新的');
    }
    if (!this.slot || this.slot.dead) {
      const slot: Slot<T> = { value: this.opts.open(), openedAt: this.now(), users: 0, dead: false };
      // 開啟失敗：清掉，下次取用重開（錯誤由 acquire 往外丟）
      slot.value.catch(() => {
        slot.dead = true;
        if (this.slot === slot) this.slot = null;
      });
      this.slot = slot;
    }
    return this.slot;
  }

  private async healthy(value: T): Promise<boolean> {
    try {
      await withTimeout(this.opts.check(value), this.opts.checkTimeoutMs, '健康檢查');
      return true;
    } catch {
      return false;
    }
  }

  private async kill(slot: Slot<T>, reason: string): Promise<void> {
    if (slot.dead) return;
    slot.dead = true;
    if (this.slot === slot) this.slot = null;
    this.opts.log?.(`${reason}，關掉重開`);
    try {
      const value = await slot.value;
      await withTimeout(this.opts.close(value), this.opts.closeTimeoutMs ?? 10_000, '關閉');
    } catch (err) {
      this.opts.log?.(`關閉時出錯（略過）：${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private lease(slot: Slot<T>, value: T): Lease<T> {
    let returned = false;
    const giveBack = () => {
      if (returned) return;
      returned = true;
      slot.users -= 1;
    };
    return {
      value,
      release: giveBack,
      discard: async (reason) => {
        giveBack();
        await this.kill(slot, reason);
      },
    };
  }
}
