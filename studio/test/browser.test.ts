import { describe, expect, it } from 'vitest';
import { type Disk, findBrowser } from '../src/server/browser.ts';

/** 假的硬碟：給檔案清單，資料夾內容自己推 */
const disk = (files: string[]): Disk => ({
  exists: (p) => files.some((f) => f === p || f.startsWith(`${p}/`)),
  list: (dir) => [...new Set(files.filter((f) => f.startsWith(`${dir}/`)).map((f) => f.slice(dir.length + 1).split('/')[0]!))],
});
const shell = (n: number) => `/opt/pw-browsers/chromium_headless_shell-${n}/chrome-headless-shell-linux64/chrome-headless-shell`;

describe('算圖用的瀏覽器', () => {
  it('Mac 照舊用 Remotion 自己的', () => {
    expect(findBrowser('/s', { CHROME_PATH: '/usr/bin/google-chrome' }, 'darwin', disk(['/usr/bin/google-chrome']))).toBeNull();
  });
  it('雲端用現成的 headless-shell，新版優先', () => {
    expect(findBrowser('/s', {}, 'linux', disk([shell(999), shell(1243), '/usr/bin/google-chrome']))).toEqual({ path: shell(1243), mode: 'headless-shell' });
  });
  it('沒有 headless-shell 就用完整的 Chrome', () => {
    expect(findBrowser('/s', { CHROME_PATH: '/opt/chrome' }, 'linux', disk(['/opt/chrome', '/usr/bin/google-chrome']))).toEqual({ path: '/opt/chrome', mode: 'chrome-for-testing' });
    expect(findBrowser('/s', { CHROME_PATH: '/不存在' }, 'linux', disk(['/usr/bin/google-chrome']))?.path).toBe('/usr/bin/google-chrome');
  });
  it('Remotion 已經下載過，或什麼都沒有，就交給 Remotion', () => {
    expect(findBrowser('/s', {}, 'linux', disk(['/s/node_modules/.remotion/chrome-headless-shell/VERSION', shell(1243)]))).toBeNull();
    expect(findBrowser('/s', {}, 'linux', disk([]))).toBeNull();
  });
  it('可以自己指定', () => {
    expect(findBrowser('/s', { STUDIO_BROWSER: '/x/chrome-headless-shell' }, 'darwin', disk([]))).toEqual({ path: '/x/chrome-headless-shell', mode: 'headless-shell' });
  });
});
