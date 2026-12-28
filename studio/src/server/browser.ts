// 算圖用哪個瀏覽器。Mac 照舊：用 Remotion 自己下載的。
// 雲端電腦（Linux）預設連不到 Remotion 的下載網址，下載失敗還會讓整個服務結束；那裡本來就裝好瀏覽器，直接用現成的。
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export interface FoundBrowser {
  path: string;
  /** headless-shell 是專門算圖的小型 Chrome；chrome-for-testing 是完整的 Chrome */
  mode: 'headless-shell' | 'chrome-for-testing';
}

export interface Disk {
  exists: (path: string) => boolean;
  list: (dir: string) => string[];
}

const disk: Disk = { exists: existsSync, list: (dir) => (existsSync(dir) ? readdirSync(dir) : []) };
const PLAYWRIGHT = '/opt/pw-browsers';
const FULL = ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];

const modeOf = (path: string): FoundBrowser['mode'] => (path.includes('headless-shell') || path.includes('headless_shell') ? 'headless-shell' : 'chrome-for-testing');

/** 找不到就回 null，交給 Remotion 自己下載 */
export function findBrowser(studioDir: string, env: Record<string, string | undefined> = process.env, platform: string = process.platform, d: Disk = disk): FoundBrowser | null {
  const use = (path: string): FoundBrowser => ({ path, mode: modeOf(path) });
  if (env.STUDIO_BROWSER) return use(env.STUDIO_BROWSER);
  if (platform !== 'linux' || d.exists(join(studioDir, 'node_modules', '.remotion', 'chrome-headless-shell', 'VERSION'))) return null;
  // Playwright 帶的 headless-shell：資料夾名稱有版本號，新的先用
  const version = (n: string) => Number(/(\d+)$/.exec(n)?.[1] ?? 0);
  for (const name of d.list(PLAYWRIGHT).filter((n) => n.startsWith('chromium_headless_shell-')).toSorted((a, b) => version(b) - version(a))) {
    for (const sub of d.list(join(PLAYWRIGHT, name))) {
      const bin = join(PLAYWRIGHT, name, sub, 'chrome-headless-shell');
      if (d.exists(bin)) return use(bin);
    }
  }
  const full = [env.CHROME_PATH, ...FULL].find((p): p is string => Boolean(p && d.exists(p)));
  return full ? use(full) : null;
}
