import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
export const STUDIO_DIR = join(ROOT, 'studio');
export const MEDIA_AI_DIR = join(ROOT, 'media-ai');
export const PROJECTS_DIR = join(ROOT, 'projects');
export const BRAND_DIR = join(ROOT, 'brand');
export const LIBRARY_DIR = join(ROOT, 'library');
export const PACKS_DIR = join(ROOT, 'packs');
export const WEB_DIR = join(STUDIO_DIR, 'web');
export const RUN_DIR = join(STUDIO_DIR, '.run');

export const PORT = Number(process.env.STUDIO_PORT ?? 7788);
export const HOST = '127.0.0.1';
export const BASE_URL = `http://localhost:${PORT}`;

export function projectDir(id: string) {
  return join(PROJECTS_DIR, id);
}

/** 素材庫裡的檔案（擋掉 ../ 之類跳出素材庫的路徑） */
export function libraryFile(rel: string): string | null {
  const path = resolve(LIBRARY_DIR, rel);
  return path.startsWith(`${LIBRARY_DIR}/`) ? path : null;
}

export function ensureDir(path: string) {
  mkdirSync(path, { recursive: true });
  return path;
}
