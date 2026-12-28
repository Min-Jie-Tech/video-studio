// 專案儲存：唯一的寫入口。負責版本號、作者紀錄、復原／重做、變更通知。
import { EventEmitter } from 'node:events';
import { constants, cpSync, existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { OpError, type OpResult } from '../model/ops.ts';
import { createProject, slugify } from '../model/project.ts';
import type { Author, Project, Transcript } from '../model/types.ts';
import { ensureDir, PROJECTS_DIR, projectDir } from './paths.ts';

/**
 * 復原會還原的「剪輯狀態」：主軌、設定、字幕、特效、多軌道、主軌原音、封面、調色。
 * 不包含素材清單與 ID 計數器（避免復原把匯入的素材弄不見、或讓 ID 重複）。
 */
export const EDIT_KEYS = ['tracks', 'settings', 'captions', 'effects', 'layers', 'mainAudio', 'cover', 'grade'] as const;
type EditState = Pick<Project, (typeof EDIT_KEYS)[number]>;

/** 取出剪輯狀態（沒有的欄位記成 null，還原時才會正確移除） */
export function editState(p: Project): EditState {
  return Object.fromEntries(EDIT_KEYS.map((k) => [k, p[k] ?? null])) as unknown as EditState;
}

/**
 * 把剪輯狀態套回專案：null 代表那個欄位原本不存在（刪除）；
 * 快照裡完全沒有的欄位（M2 以前的舊紀錄只存主軌和設定）保留目前的值。
 */
export function applyState(p: Project, state: Partial<EditState>): Project {
  const next = structuredClone(p) as unknown as Record<string, unknown>;
  for (const k of EDIT_KEYS) {
    if (!(k in state)) continue;
    const v = (state as Record<string, unknown>)[k];
    if (v === null || v === undefined) delete next[k];
    else next[k] = structuredClone(v);
  }
  return next as unknown as Project;
}

export interface LogEntry {
  version: number;
  at: string;
  by: Author;
  op: string;
  summary: string;
}

interface History {
  undo: { version: number; op: string; state: EditState }[];
  redo: { version: number; op: string; state: EditState }[];
  log: LogEntry[];
}

export interface ChangeEvent {
  project: string;
  version: number;
  by: Author;
  op: string;
  summary: string;
}

const MAX_UNDO = 100;
const MAX_LOG = 500;
/** 正在刪的專案暫時放這裡 */
export const REMOVING = '.removing';

function writeJson(path: string, data: unknown) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 1));
  renameSync(tmp, path);
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

export class ProjectStore extends EventEmitter {
  private projects = new Map<string, Project>();
  private transcriptCache = new Map<string, Transcript[]>();
  private locks = new Map<string, Promise<unknown>>();

  constructor() {
    super();
    ensureDir(PROJECTS_DIR);
  }

  list(): Project[] {
    return readdirSync(PROJECTS_DIR, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(PROJECTS_DIR, d.name, 'project.json')))
      .map((d) => this.get(d.name))
      .toSorted((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
  }

  exists(id: string) {
    return existsSync(join(projectDir(id), 'project.json'));
  }

  create(name: string, opts: Parameters<typeof createProject>[2] = {}): Project {
    let id = slugify(name);
    for (let n = 2; this.exists(id); n++) id = `${slugify(name)}-${n}`;
    const p = createProject(id, name, opts);
    const dir = ensureDir(projectDir(id));
    for (const sub of ['transcripts', 'work', 'out']) ensureDir(join(dir, sub));
    writeJson(join(dir, 'project.json'), p);
    writeJson(join(dir, 'history.json'), { undo: [], redo: [], log: [] } satisfies History);
    this.projects.set(id, p);
    this.emit('change', { project: id, version: p.version, by: 'system', op: 'create', summary: `建立專案 ${name}` });
    return p;
  }

  /** 複製成新專案：時間軸、字幕、風格包、逐字稿和算好的代理檔一起帶過去；原本的專案不動，復原紀錄和輸出不帶 */
  copy(from: string, name: string): Project {
    const src = this.get(from);
    let id = slugify(name);
    for (let n = 2; this.exists(id); n++) id = `${slugify(name)}-${n}`;
    const now = new Date().toISOString();
    const p: Project = { ...structuredClone(src), id, name, version: 1, createdAt: now, updatedAt: now };
    const dir = ensureDir(projectDir(id));
    for (const sub of ['transcripts', 'work', 'out']) ensureDir(join(dir, sub));
    // 代理檔很大：用檔案系統的寫入時複製，不多佔空間
    for (const part of ['transcripts', 'pack.yaml', 'pack.lock.json', 'work/proxy', 'work/audio', 'work/asr', 'work/track', 'work/loud', 'work/person']) {
      const at = join(projectDir(from), part);
      if (existsSync(at)) cpSync(at, join(dir, part), { recursive: true, mode: constants.COPYFILE_FICLONE });
    }
    writeJson(join(dir, 'project.json'), p);
    writeJson(join(dir, 'history.json'), { undo: [], redo: [], log: [] } satisfies History);
    this.projects.set(id, p);
    this.emit('change', { project: id, version: p.version, by: 'system', op: 'create', summary: `從 ${src.name} 複製出 ${name}` });
    return p;
  }

  /**
   * 整支刪掉，救不回來（手機的中繼服務用；電腦版不刪專案）。
   * 排在還沒寫完的修改後面；之後才到的修改會找不到專案，不會把資料夾寫回來。
   * 先換到 .removing 再刪：刪到一半被關掉，也不會留下一支讀不了的片。
   */
  remove(id: string): Promise<void> {
    return this.serialize(id, () => {
      if (!id || !this.exists(id)) throw new OpError(`找不到專案 ${id}`);
      const gone = join(ensureDir(join(PROJECTS_DIR, REMOVING)), `${id}-${Date.now()}`);
      renameSync(projectDir(id), gone);
      this.projects.delete(id);
      this.transcriptCache.delete(id);
      rmSync(gone, { recursive: true, force: true });
    });
  }

  get(id: string): Project {
    const cached = this.projects.get(id);
    if (cached) return cached;
    const file = join(projectDir(id), 'project.json');
    if (!existsSync(file)) {
      const ids = existsSync(PROJECTS_DIR) ? readdirSync(PROJECTS_DIR) : [];
      throw new OpError(`找不到專案 ${id}。現有專案：${ids.join(', ') || '（無）'}`);
    }
    const p = readJson<Project>(file);
    this.projects.set(id, p);
    return p;
  }

  transcripts(id: string): Transcript[] {
    const cached = this.transcriptCache.get(id);
    if (cached) return cached;
    const dir = join(projectDir(id), 'transcripts');
    const list = existsSync(dir)
      ? readdirSync(dir)
          .filter((f) => f.endsWith('.json'))
          .map((f) => readJson<Transcript>(join(dir, f)))
          .filter((t) => this.get(id).media[t.media])
      : [];
    this.transcriptCache.set(id, list);
    return list;
  }

  transcript(id: string, media: string): Transcript | undefined {
    return this.transcripts(id).find((t) => t.media === media);
  }

  saveTranscript(id: string, t: Transcript) {
    writeJson(join(ensureDir(join(projectDir(id), 'transcripts')), `${t.media}.json`), t);
    this.transcriptCache.delete(id);
  }

  private history(id: string): History {
    const file = join(projectDir(id), 'history.json');
    return existsSync(file) ? readJson<History>(file) : { undo: [], redo: [], log: [] };
  }

  /** 同一個專案的寫入依序執行 */
  private serialize<T>(id: string, fn: () => Promise<T> | T): Promise<T> {
    const prev = this.locks.get(id) ?? Promise.resolve();
    const next = prev.then(fn, fn);
    this.locks.set(id, next.catch(() => undefined));
    return next;
  }

  private commit(id: string, next: Project, entry: Omit<LogEntry, 'version' | 'at'>, history: History) {
    next.version = this.get(id).version + 1;
    next.updatedAt = new Date().toISOString();
    const log: LogEntry = { ...entry, version: next.version, at: next.updatedAt };
    history.log = [...history.log, log].slice(-MAX_LOG);
    const dir = projectDir(id);
    writeJson(join(dir, 'project.json'), next);
    writeJson(join(dir, 'history.json'), history);
    this.projects.set(id, next);
    this.emit('change', { project: id, ...log } satisfies ChangeEvent);
  }

  /** 剪輯操作：可以復原 */
  edit(
    id: string,
    by: Author,
    op: string,
    fn: (p: Project) => OpResult,
    expectedVersion?: number,
  ): Promise<{ project: Project; summary: string; changed: boolean }> {
    return this.serialize(id, () => {
      const current = this.get(id);
      if (expectedVersion !== undefined && expectedVersion !== current.version) {
        throw new OpError(
          `專案已被修改（你看到的是 v${expectedVersion}，目前是 v${current.version}）。請先用 history（action: changes, since: ${expectedVersion}）查看變更再操作。`,
        );
      }
      const r = fn(current);
      if (!r.changed) return { project: current, summary: r.summary, changed: false };
      const history = this.history(id);
      history.undo = [...history.undo, { version: current.version, op, state: editState(current) }].slice(-MAX_UNDO);
      history.redo = [];
      this.commit(id, r.project, { by, op, summary: r.summary }, history);
      return { project: this.get(id), summary: r.summary, changed: true };
    });
  }

  /** 素材狀態等非剪輯變更：不進復原堆疊，但會更新版本並通知 */
  meta(id: string, op: string, summary: string, fn: (p: Project) => void): Promise<Project> {
    return this.serialize(id, () => {
      const next = structuredClone(this.get(id));
      fn(next);
      this.commit(id, next, { by: 'system', op, summary }, this.history(id));
      return this.get(id);
    });
  }

  undo(id: string, by: Author): Promise<{ project: Project; summary: string }> {
    return this.serialize(id, () => {
      const history = this.history(id);
      const last = history.undo.pop();
      if (!last) throw new OpError('沒有可以復原的操作');
      const current = this.get(id);
      history.redo.push({ version: current.version, op: last.op, state: editState(current) });
      const next = applyState(current, last.state);
      const summary = `復原「${last.op}」（回到 v${last.version} 的剪輯狀態）`;
      this.commit(id, next, { by, op: 'undo', summary }, history);
      return { project: this.get(id), summary };
    });
  }

  redo(id: string, by: Author): Promise<{ project: Project; summary: string }> {
    return this.serialize(id, () => {
      const history = this.history(id);
      const last = history.redo.pop();
      if (!last) throw new OpError('沒有可以重做的操作');
      const current = this.get(id);
      history.undo.push({ version: current.version, op: last.op, state: editState(current) });
      const next = applyState(current, last.state);
      const summary = `重做「${last.op}」`;
      this.commit(id, next, { by, op: 'redo', summary }, history);
      return { project: this.get(id), summary };
    });
  }

  log(id: string, sinceVersion = 0, limit = 50): LogEntry[] {
    return this.history(id)
      .log.filter((e) => e.version > sinceVersion)
      .slice(-limit);
  }

  /**
   * 某個版本當時的剪輯狀態：復原堆疊裡第一筆 version ≥ 這個版本的快照（之間只有素材狀態等非剪輯變更）。
   * 之後都沒有剪輯變更就回傳 null（＝跟現在一樣）。
   */
  stateAt(id: string, version: number): { version: number; state: Partial<EditState> } | null {
    const entry = this.history(id).undo.find((u) => u.version >= version);
    return entry ? { version: entry.version, state: entry.state } : null;
  }

  canUndo(id: string) {
    const h = this.history(id);
    return { undo: h.undo.length, redo: h.redo.length };
  }
}
