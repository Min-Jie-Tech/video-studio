/**
 * 自動發布用的臨時公開網址（docs/PUBLISHING.md 第 3 節 A）：
 * Threads 的影片、IG 的首圖，平台只接受網址、自己來抓，所以發布的那幾分鐘：
 *   1. 在這台 Mac 開一個很小的檔案伺服器：只聽 127.0.0.1、只放這一支的檔案、路徑是隨機的（其他網址一律 404）
 *   2. 用 Cloudflare 快速通道（cloudflared，不用帳號）暫時對外
 *   3. 平台抓完就關掉
 * 通道只接到這個小伺服器，不會開放編輯台。
 */
import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname } from 'node:path';

const TYPES: Record<string, string> = { '.mp4': 'video/mp4', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

/** Range: bytes=a-b → [start, end]（含頭含尾）；格式不對回傳 null */
export function parseRange(header: string | undefined, size: number): [number, number] | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  let start: number, end: number;
  if (!m[1]) {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  }
  return start <= end && start < size ? [start, end] : null;
}

/** 從 cloudflared 的輸出找通道網址 */
export function findTunnelUrl(text: string): string | null {
  return /https:\/\/[a-z0-9-]+\.trycloudflare\.com/.exec(text)?.[0] ?? null;
}

export interface FileServer {
  port: number;
  /** 隨機路徑底下的檔案網址（相對），例如 /3f9a…/video.mp4 */
  paths: Record<string, string>;
  close: () => Promise<void>;
}

/** 只放 files（名稱 → 本機路徑）這幾個檔的小伺服器 */
export async function startFileServer(files: Record<string, string>): Promise<FileServer> {
  const secret = randomBytes(16).toString('hex');
  const routes = new Map(Object.entries(files).map(([name, path]) => [`/${secret}/${name}`, path]));
  const server: Server = createServer((req, res) => {
    const path = routes.get((req.url ?? '').split('?')[0]!);
    if (!path || (req.method !== 'GET' && req.method !== 'HEAD')) {
      res.writeHead(404).end();
      return;
    }
    const size = statSync(path).size;
    const type = TYPES[extname(path).toLowerCase()] ?? 'application/octet-stream';
    const range = parseRange(req.headers.range, size);
    const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    if (range) {
      const [start, end] = range;
      res.writeHead(206, { ...head, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      if (req.method === 'HEAD') res.end();
      else createReadStream(path, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { ...head, 'Content-Length': size });
      if (req.method === 'HEAD') res.end();
      else createReadStream(path).pipe(res);
    }
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    paths: Object.fromEntries([...routes.keys()].map((p) => [p.split('/').pop()!, p])),
    close: () => new Promise<void>((ok) => server.close(() => ok())),
  };
}

export interface Tunnel {
  url: string;
  stop: () => void;
}

/** 發布用：開小伺服器＋通道，回傳每個檔案的公開網址；close 會關通道和伺服器 */
export async function openPublicFiles(files: Record<string, string>): Promise<{ url: (name: string) => string; close: () => Promise<void> }> {
  const server = await startFileServer(files);
  let tunnel: Tunnel;
  try {
    tunnel = await startTunnel(server.port, Object.values(server.paths)[0]!);
  } catch (e) {
    await server.close();
    throw e;
  }
  return {
    url: (name) => {
      const p = server.paths[name];
      if (!p) throw new Error(`臨時通道沒有放 ${name}`);
      return `${tunnel.url}${p}`;
    },
    close: async () => {
      tunnel.stop();
      await server.close();
    },
  };
}

/** 開 Cloudflare 快速通道接到 127.0.0.1:port，等到外面連得到 probe 那個路徑才回傳 */
export async function startTunnel(port: number, probePath: string, timeoutMs = 60000): Promise<Tunnel> {
  const bin = process.env.CLOUDFLARED_PATH || 'cloudflared';
  const child: ChildProcess = spawn(bin, ['tunnel', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], { stdio: ['ignore', 'pipe', 'pipe'] });
  const stop = () => {
    if (!child.killed) child.kill('SIGTERM');
  };
  let log = '';
  const url = await new Promise<string>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop();
      reject(new Error(`cloudflared ${Math.round(timeoutMs / 1000)} 秒內沒有給網址：${log.slice(-300)}`));
    }, timeoutMs);
    const onData = (b: Buffer) => {
      log += b.toString();
      const u = findTunnelUrl(log);
      if (u) {
        clearTimeout(timer);
        resolve(u);
      }
    };
    child.stdout!.on('data', onData);
    child.stderr!.on('data', onData);
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`開不了 cloudflared（${bin}）：${e.message}。安裝：Mac 用 brew install cloudflared，WSL2 看 docs/SETUP.md「Windows」`));
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`cloudflared 結束了（${code}）：${log.slice(-300)}`));
    });
  });
  // 新的通道網址要幾秒鐘才連得到（太早查，DNS 查不到的結果會被系統記住一陣子）：先等 5 秒，再等到外面抓得到檔案
  const deadline = Date.now() + timeoutMs;
  let last = '';
  await new Promise((r) => setTimeout(r, 5000));
  for (;;) {
    try {
      const r = await fetch(`${url}${probePath}`, { method: 'HEAD', signal: AbortSignal.timeout(8000) });
      if (r.ok) break;
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = (e as { cause?: { code?: string } }).cause?.code ?? (e instanceof Error ? e.message : String(e));
    }
    if (Date.now() > deadline) {
      stop();
      throw new Error(`通道開了，但外面一直連不到（最後一次：${last}；cloudflared：${log.split('\n').filter((l) => /ERR|error/i.test(l)).slice(-2).join(' ').replace(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/g, '<網址>') || '沒有錯誤訊息'}）`);
    }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { url, stop };
}
