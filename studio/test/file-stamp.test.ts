import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { cutKey, fileStamp } from '../src/server/parts.ts';

const dir = mkdtempSync(join(tmpdir(), 'stamp-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const file = join(dir, 'a.mp4');

describe('檔案的指紋（只重算有變的片段）', () => {
  it('內容一樣、修改時間變新：算同一個檔案', async () => {
    writeFileSync(file, 'x'.repeat(5000));
    const [stamp, cut] = [await fileStamp(file), await cutKey({ a: 1 }, [file])];
    // 雲端電腦醒來時會把影片重新放一次
    rmSync(file);
    writeFileSync(file, 'x'.repeat(5000));
    utimesSync(file, new Date(), new Date(Date.now() + 3_600_000));
    expect(await fileStamp(file)).toBe(stamp);
    expect(await cutKey({ a: 1 }, [file])).toBe(cut);
  });

  it('大小一樣、內容換過：算不同的檔案', async () => {
    const before = await fileStamp(file);
    writeFileSync(file, `${'x'.repeat(4999)}y`);
    utimesSync(file, new Date(), new Date(Date.now() + 7_200_000));
    expect(await fileStamp(file)).not.toBe(before);
  });

  it('檔案不在就丟例外，不會給一個假的指紋', async () => {
    await expect((async () => fileStamp(join(dir, '沒有.mp4')))()).rejects.toThrow();
  });
});
