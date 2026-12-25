import { describe, expect, it } from 'vitest';
import { JobManager } from '../src/server/jobs.ts';

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('取消工作', () => {
  it('執行中的收到停止訊號，狀態是已取消、不是失敗，下一個接著跑', async () => {
    const jobs = new JobManager();
    const a = jobs.create('render', 'p', 'A', (_u, signal) => new Promise((_ok, no) => signal.addEventListener('abort', () => no(new Error('停了')))));
    const b = jobs.create('render', 'p', 'B', async () => 'ok');
    expect(b.status).toBe('queued');
    jobs.cancel(a.id, '專案改了');
    await tick();
    expect(a).toMatchObject({ status: 'canceled', message: '專案改了' });
    expect(a.error).toBeUndefined();
    expect(b.status).toBe('done');
  });
  it('排隊中的直接拿掉，不會執行；等它的人馬上有結果', async () => {
    const jobs = new JobManager();
    let ran = false;
    let finish = () => {};
    jobs.create('render', 'p', 'A', () => new Promise<void>((ok) => (finish = ok)));
    const b = jobs.create('render', 'p', 'B', async () => (ran = true));
    const waiting = jobs.wait(b.id, 1000);
    jobs.cancel(b.id, '不用了');
    expect((await waiting)?.status).toBe('canceled');
    finish();
    await tick();
    expect(ran).toBe(false);
  });
  it('已經做完的取消不了', async () => {
    const jobs = new JobManager();
    const a = jobs.create('render', 'p', 'A', async () => 1);
    await tick();
    jobs.cancel(a.id, 'x');
    expect(a.status).toBe('done');
  });
});
