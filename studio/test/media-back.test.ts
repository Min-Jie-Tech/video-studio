// 換了電腦（雲端電腦被回收）：剪輯紀錄還在、原片不在，把同一支影片再匯入一次要接得回去（DESIGN.md 14.28）
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const dir = mkdtempSync(join(tmpdir(), 'back-')), projects = join(dir, 'projects');
// 要在載入 paths.ts 之前設好，不然會寫進真的專案資料夾：下面的程式都等設好才載入
process.env.STUDIO_PROJECTS_DIR = projects;
const { PROJECTS_DIR } = await import('../src/server/paths.ts');
if (PROJECTS_DIR !== projects) throw new Error('測試的專案資料夾沒有生效');
const { run } = await import('../src/media/ffmpeg.ts'), { Studio, sameVideo } = await import('../src/server/studio.ts'), { mergeGlossary } = await import('../src/server/style.ts');
const clip = (file: string, seconds: number, size = '180x320') => run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=30:duration=${seconds}`, '-f', 'lavfi', '-i', `sine=440:duration=${seconds}`, '-shortest', '-pix_fmt', 'yuv420p', file]);
/** 找臉要另外開 Python，這裡不測 */
const make = () => { const s = new Studio(); s.ensureTracking = () => {}; return s; };
async function add(s: InstanceType<typeof Studio>, id: string, file: string) {
  const job = await s.jobs.wait(s.importMedia(id, file, 'claude').id, 30_000);
  if (job?.status !== 'done') throw new Error(`匯入失敗：${job?.error}`);
  return job.result as { media: string; summary: string };
}

beforeAll(async () => {
  await Promise.all([clip(join(dir, 'IMG_1.mov'), 2), clip(join(dir, 'other.mov'), 3)]);
}, 30_000);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe('原片不見了，再匯入一次', () => {
  it('同一支（檔名不同也認得）接回原本的素材，時間軸不動；別支照樣當新的', { timeout: 60_000 }, async () => {
    const old = make(), { id } = old.store.create('開箱');
    const first = await add(old, id, join(dir, 'IMG_1.mov'));
    expect(() => old.importMedia(id, join(dir, 'IMG_1.mov'), 'claude')).toThrow('已經匯入過了');
    const before = structuredClone(old.store.get(id));

    // 新電腦上只有剪輯紀錄；影片重傳後換了位置和檔名
    for (const part of ['work', 'out']) rmSync(join(projects, id, part), { recursive: true, force: true });
    cpSync(join(dir, 'IMG_1.mov'), join(dir, 'upload-7.mov'));
    rmSync(join(dir, 'IMG_1.mov'));
    const now = make();
    const back = await add(now, id, join(dir, 'upload-7.mov'));
    const p = now.store.get(id);
    expect(back.media).toBe(first.media);
    expect(back.summary).toContain('接回 m1');
    expect(p.tracks).toEqual(before.tracks);
    expect(p.media.m1).toMatchObject({ path: join(dir, 'upload-7.mov'), status: 'ready', transcript: before.media.m1!.transcript });
    expect(existsSync(join(projects, id, 'work/proxy/m1.mp4')) && existsSync(join(projects, id, 'work/audio/m1.wav'))).toBe(true);

    const more = await add(now, id, join(dir, 'other.mov'));
    expect(more.media).toBe('m2');
    expect(now.store.get(id).tracks.V1.length).toBe(before.tracks.V1.length + 1);
  });
  it('長度差一格以內才算同一支；大小、有沒有聲音不一樣就不是', () => {
    const m = { durationFrames: 60, width: 1080, height: 1920, hasAudio: true }, v = { duration: 2, width: 1080, height: 1920, hasAudio: true };
    expect(sameVideo(m, v, 30)).toBe(true);
    expect(sameVideo(m, { ...v, duration: 2.04 }, 30)).toBe(true);
    for (const x of [{ duration: 2.2 }, { width: 720 }, { hasAudio: false }]) expect(sameVideo(m, { ...v, ...x }, 30)).toBe(false);
  });
});

describe('自己的用字', () => {
  it('疊在共用的上面：名詞合在一起不重複，同一個錯字聽自己的', () => {
    const shared = { terms: ['LINE', 'Reels'], corrections: { 賴: 'LINE', 甲: '乙' } };
    expect(mergeGlossary(shared, { terms: ['月光麵包', 'LINE'], corrections: { 甲: '丙' } })).toEqual({ terms: ['LINE', 'Reels', '月光麵包'], corrections: { 賴: 'LINE', 甲: '丙' } });
    expect(mergeGlossary(shared, {})).toEqual(shared);
    expect(mergeGlossary({}, {})).toEqual({ terms: [] });
  });
  it('學員一開始拿到的空白用字檔讀得進來', async () => {
    const { parse } = await import('yaml');
    expect(mergeGlossary({ terms: ['a'] }, parse(readFileSync(new URL('../../student/glossary.start.yaml', import.meta.url), 'utf8')) as Record<string, unknown>)).toEqual({ terms: ['a'], corrections: {} });
  });
});
