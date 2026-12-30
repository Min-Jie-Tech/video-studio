import { describe, expect, it, vi } from 'vitest';
import { clipboard, fromWindowsPath, hostOf, mountRoot, openUrl, renderTabs } from '../src/server/host.ts';

describe('這台電腦是什麼', () => {
  it('分得出 Mac、雲端、WSL2', () => {
    expect(hostOf('darwin', {}, '27.0.0')).toBe('mac');
    expect(hostOf('linux', {}, '6.8.0-45-generic')).toBe('linux');
    expect(hostOf('linux', {}, '6.6.87.2-microsoft-standard-WSL2')).toBe('wsl');
    expect(hostOf('linux', { WSL_DISTRO_NAME: 'Ubuntu' }, '6.6.1-custom')).toBe('wsl');
  });
});

describe('Windows 路徑', () => {
  it('換成 WSL 裡的路徑', () => {
    expect(fromWindowsPath('C:\\Users\\小明\\Videos\\我的 影片.mp4')).toBe('/mnt/c/Users/小明/Videos/我的 影片.mp4');
    expect(fromWindowsPath('"D:\\片\\a.mov"')).toBe('/mnt/d/片/a.mov');
    expect(fromWindowsPath('C:/Users/a.mp4', '/win/')).toBe('/win/c/Users/a.mp4');
    expect(fromWindowsPath('\\\\wsl.localhost\\Ubuntu\\home\\a\\b.mp4')).toBe('/home/a/b.mp4');
    expect(fromWindowsPath('\\\\wsl$\\Ubuntu-24.04\\home\\a')).toBe('/home/a');
  });
  it('原本就是 Linux 路徑的不動', () => {
    for (const p of ['/home/a/b.mp4', '~/b.mp4', 'b.mp4', '/mnt/c/a.mp4']) expect(fromWindowsPath(p)).toBe(p);
  });
  it('硬碟掛在別的地方也找得到', () => {
    expect(mountRoot('')).toBe('/mnt/');
    expect(mountRoot('[automount]\nenabled = true\nroot = /win\n[network]\n')).toBe('/win/');
    expect(mountRoot('[other]\nroot = /x/\n')).toBe('/mnt/');
  });
});

it('開網頁、讀剪貼簿用各自系統的指令', () => {
  const exec = vi.fn(() => ' abc\r\n');
  openUrl('https://a.b/?x=1&y=2', 'wsl', exec);
  expect(exec).toHaveBeenLastCalledWith('rundll32.exe', ['url.dll,FileProtocolHandler', 'https://a.b/?x=1&y=2']);
  openUrl('https://a.b', 'mac', exec);
  expect(exec).toHaveBeenLastCalledWith('open', ['https://a.b']);
  expect(clipboard('wsl', exec)).toBe('abc');
  expect(clipboard('mac', exec)).toBe('abc');
  expect(exec).toHaveBeenLastCalledWith('pbpaste', []);
});

it('記憶體小的 Linux 少開幾個分頁，其他照舊', () => {
  expect(renderTabs(undefined, 'linux', 8e9)).toBe(2);
  expect(renderTabs(3, 'linux', 8e9)).toBe(2);
  expect(renderTabs(undefined, 'linux', 32e9)).toBeUndefined();
  expect(renderTabs(undefined, 'darwin', 8e9)).toBeUndefined();
  expect(renderTabs(3, 'darwin', 8e9)).toBe(3);
});
