// 這台電腦是什麼：Mac、Linux（雲端），還是 Windows 裡的 WSL2。和作業系統有關的小事集中在這裡。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { release, totalmem } from 'node:os';

type Env = Record<string, string | undefined>;
type Run = (cmd: string, args: string[]) => string;
export type Host = 'mac' | 'wsl' | 'linux';

const run: Run = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });

export function hostOf(platform: string = process.platform, env: Env = process.env, kernel: string = release()): Host {
  if (platform !== 'linux') return 'mac';
  return env.WSL_DISTRO_NAME || /microsoft/i.test(kernel) ? 'wsl' : 'linux';
}

/** Windows 的硬碟在 WSL 裡的位置，預設 /mnt/；使用者可以在 /etc/wsl.conf 的 [automount] root 改 */
export function mountRoot(conf = readConf()): string {
  const section = /^\s*\[automount\]([^[]*)/m.exec(conf)?.[1] ?? '';
  const root = /^\s*root\s*=\s*"?([^"\n#]+?)"?\s*$/m.exec(section)?.[1] ?? '/mnt/';
  return root.endsWith('/') ? root : `${root}/`;
}
function readConf() {
  try {
    return readFileSync('/etc/wsl.conf', 'utf8');
  } catch {
    return '';
  }
}

/** Windows 的路徑 → WSL 裡的路徑（檔案總管「複製路徑」會帶引號）；不是 Windows 路徑就原樣回傳 */
export function fromWindowsPath(p: string, root = '/mnt/'): string {
  const s = p.trim().replace(/^"(.*)"$/, '$1');
  const drive = /^([A-Za-z]):[\\/](.*)$/.exec(s);
  if (drive) return `${root}${drive[1]!.toLowerCase()}/${drive[2]!.replace(/\\/g, '/')}`;
  const share = /^\\\\wsl(?:\.localhost|\$)\\[^\\]+(\\.*)?$/i.exec(s);
  if (share) return (share[1] ?? '\\').replace(/\\/g, '/');
  return p;
}

/** 用使用者平常的瀏覽器打開網址；打不開會丟錯，呼叫的人改成印出網址 */
export function openUrl(url: string, host: Host = hostOf(), exec: Run = run) {
  if (host === 'mac') exec('open', [url]);
  // 不經過 cmd.exe：網址裡的 & 會被它當成下一個指令
  else if (host === 'wsl') exec('rundll32.exe', ['url.dll,FileProtocolHandler', url]);
  else exec('xdg-open', [url]);
}

/** 剪貼簿的文字 */
export function clipboard(host: Host = hostOf(), exec: Run = run): string {
  if (host === 'mac') return exec('pbpaste', []).trim();
  if (host === 'wsl') return exec('powershell.exe', ['-NoProfile', '-Command', 'Get-Clipboard -Raw']).trim();
  return exec('wl-paste', ['--no-newline']).trim();
}

/**
 * 一次開幾個分頁算圖。Remotion 只看處理器有幾核，不看記憶體；WSL2 預設只分到電腦一半的記憶體、核心卻全給，
 * 照預設開會不夠用（算圖失敗「Page crashed」）。Linux 記憶體 17 GB 以下最多開 2 個（和 4 核心的雲端電腦一樣）。
 */
export function renderTabs(asked?: number, platform: string = process.platform, memory: number = totalmem()): number | undefined {
  return platform === 'linux' && memory < 17e9 ? Math.min(asked ?? 2, 2) : asked;
}
