// 工作佇列：匯入、轉錄、輸出這類耗時工作在背景執行，同類型依序排隊。
import { EventEmitter } from 'node:events';

export type JobType = 'import' | 'transcribe' | 'render' | 'grade' | 'track' | 'analyze' | 'beats' | 'captions' | 'ending';
export type JobStatus = 'queued' | 'running' | 'done' | 'error' | 'canceled';
/** 已經結束（不管成功、失敗、取消） */
export const isOver = (s: JobStatus) => s === 'done' || s === 'error' || s === 'canceled';

export interface Job {
  id: string;
  type: JobType;
  project: string;
  label: string;
  status: JobStatus;
  progress: number;
  message: string;
  result?: unknown;
  error?: string;
  createdAt: string;
  endedAt?: string;
}

export type JobUpdate = (patch: Partial<Pick<Job, 'progress' | 'message'>>) => void;

type JobRun = (update: JobUpdate, signal: AbortSignal) => Promise<unknown>;

const CONCURRENCY: Record<JobType, number> = { import: 2, transcribe: 1, render: 1, grade: 1, track: 1, analyze: 1, beats: 1, captions: 1, ending: 1 };

export class JobManager extends EventEmitter {
  private jobs = new Map<string, Job>();
  private running: Record<JobType, number> = { import: 0, transcribe: 0, render: 0, grade: 0, track: 0, analyze: 0, beats: 0, captions: 0, ending: 0 };
  private waiting: { job: Job; fn: JobRun }[] = [];
  private stops = new Map<string, AbortController>();
  private seq = 0;

  create(type: JobType, project: string, label: string, fn: JobRun): Job {
    this.seq += 1;
    const job: Job = {
      id: `j${Date.now().toString(36)}${this.seq}`,
      type,
      project,
      label,
      status: 'queued',
      progress: 0,
      message: '排隊中',
      createdAt: new Date().toISOString(),
    };
    this.jobs.set(job.id, job);
    this.waiting.push({ job, fn });
    this.emit('job', job);
    this.pump();
    return job;
  }

  private pump() {
    for (const item of [...this.waiting]) {
      const { job, fn } = item;
      if (this.running[job.type] >= CONCURRENCY[job.type]) continue;
      this.waiting.splice(this.waiting.indexOf(item), 1);
      this.running[job.type] += 1;
      job.status = 'running';
      job.message = '執行中';
      this.emit('job', job);
      let lastEmit = 0;
      const update: JobUpdate = (patch) => {
        Object.assign(job, patch);
        const now = Date.now();
        if (now - lastEmit > 300) {
          lastEmit = now;
          this.emit('job', job);
        }
      };
      const stop = new AbortController();
      this.stops.set(job.id, stop);
      fn(update, stop.signal)
        .then((result) => {
          job.status = 'done';
          job.progress = 1;
          job.result = result;
          job.message = '完成';
        })
        .catch((err: unknown) => {
          if (stop.signal.aborted) {
            job.status = 'canceled';
            job.message = String(stop.signal.reason);
            return;
          }
          job.status = 'error';
          job.error = err instanceof Error ? err.message : String(err);
          job.message = '失敗';
        })
        .finally(() => {
          job.endedAt = new Date().toISOString();
          this.stops.delete(job.id);
          this.running[job.type] -= 1;
          this.emit('job', job);
          this.pump();
        });
    }
  }

  /** 取消：排隊中的直接拿掉；執行中的發出停止訊號，由工作自己在下一個可以停的地方收尾 */
  cancel(id: string, why: string) {
    const job = this.jobs.get(id);
    if (!job || isOver(job.status)) return;
    const i = this.waiting.findIndex((w) => w.job === job);
    if (i >= 0) {
      this.waiting.splice(i, 1);
      Object.assign(job, { status: 'canceled', message: why, endedAt: new Date().toISOString() } satisfies Partial<Job>);
      this.emit('job', job);
      return;
    }
    this.stops.get(id)?.abort(why);
  }

  get(id: string): Job | undefined {
    return this.jobs.get(id);
  }

  list(project?: string): Job[] {
    return [...this.jobs.values()].filter((j) => !project || j.project === project).slice(-30);
  }

  /** 等到工作結束或逾時 */
  wait(id: string, timeoutMs: number): Promise<Job | undefined> {
    const job = this.jobs.get(id);
    if (!job || isOver(job.status) || timeoutMs <= 0) return Promise.resolve(job);
    return new Promise((resolve) => {
      const onJob = (j: Job) => {
        if (j.id === id && isOver(j.status)) finish();
      };
      const finish = () => {
        clearTimeout(timer);
        this.off('job', onJob);
        resolve(job);
      };
      const timer = setTimeout(finish, timeoutMs);
      this.on('job', onJob);
    });
  }
}
