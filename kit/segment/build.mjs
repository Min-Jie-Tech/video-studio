// 編譯人像去背的小程式（macOS 內建的 Vision）。第一次用才編譯，之後沿用。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export function segmentBin() {
  const bin = join(here, '.bin', 'segment');
  if (existsSync(bin)) return bin;
  if (process.platform !== 'darwin') throw new Error('人像去背目前只能在 Mac 上做（用 macOS 內建的功能）。在雲端、Windows（WSL2）剪片：不要放需要把人去背的效果，改用不去背的版本');
  mkdirSync(dirname(bin), { recursive: true });
  execFileSync('swiftc', ['-O', join(here, 'segment.swift'), '-o', bin], { stdio: 'inherit' });
  return bin;
}
