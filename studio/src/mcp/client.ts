// MCP 端呼叫 Studio 服務；服務沒在跑就在背景啟動它（之後不跟著 Claude 工作階段結束）。
import { spawn } from 'node:child_process';
import { mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { PORT, RUN_DIR, STUDIO_DIR } from '../server/paths.ts';

const BASE = `http://127.0.0.1:${PORT}`;

export class StudioError extends Error {}

async function healthy(): Promise<boolean> {
  try {
    const r = await fetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1500) });
    return r.ok;
  } catch {
    return false;
  }
}

/** 服務最多等多久。剛裝好的第一次啟動要打包 Remotion、下載 Chrome，這段時間服務忙到不回應，10 秒不夠（2026-12-22 用全新下載的一份測到） */
const START_TIMEOUT_MS = 60_000;
/** 服務程序自己結束了（例如套件沒裝好）就不用等滿；多等一下是因為可能是別的工作階段正在啟動同一個服務 */
const EXITED_TIMEOUT_MS = 10_000;

let starting: Promise<void> | null = null;

export function ensureDaemon(): Promise<void> {
  starting ??= (async () => {
    if (await healthy()) return;
    mkdirSync(RUN_DIR, { recursive: true });
    const log = openSync(join(RUN_DIR, 'daemon.log'), 'a');
    const child = spawn(join(STUDIO_DIR, 'bin', 'studio-daemon'), [], { detached: true, stdio: ['ignore', log, log] });
    let exited = false;
    child.on('exit', () => (exited = true));
    child.unref();
    const t0 = Date.now();
    while (Date.now() - t0 < (exited ? EXITED_TIMEOUT_MS : START_TIMEOUT_MS)) {
      await new Promise((r) => setTimeout(r, 250));
      if (await healthy()) return;
    }
    throw new StudioError(`Studio 服務啟動失敗，請看 ${join(RUN_DIR, 'daemon.log')}`);
  })().finally(() => {
    starting = null;
  });
  return starting;
}

export async function api<T = unknown>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  await ensureDaemon();
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-studio': 'mcp' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(180_000),
  });
  const type = res.headers.get('content-type') ?? '';
  const data: unknown = type.includes('json') ? await res.json() : await res.text();
  if (!res.ok) {
    const msg = typeof data === 'object' && data && 'error' in data ? String((data as { error: unknown }).error) : String(data);
    throw new StudioError(msg);
  }
  return data as T;
}

export const q = (params: Record<string, string | number | boolean | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') s.set(k, String(v));
  const str = s.toString();
  return str ? `?${str}` : '';
};
