// 學員專案（student/，DESIGN.md 14.28）：用真的 git 走一遍開工、存檔、換版。工具包和 GitHub 都是暫存資料夾裡的假的，不連網。
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { ROOT } from '../src/server/paths.ts';

const top = mkdtempSync(join(tmpdir(), 'student-')), TEMPLATE = join(ROOT, 'student', 'template');
const ID = ['-c', 'user.name=t', '-c', 'user.email=t@t'];
const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const put = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const read = (...p: string[]) => readFileSync(join(...p), 'utf8');

const kit = join(top, 'kit'), kitHub = join(top, 'kit.git');
let stopServer = () => {}, raw = '', log = '', n = 0;
/** 發一版假的工具包：只有學員專案用得到的那幾個檔案 */
function publish(note: string, extra: Record<string, string> = {}): string {
  for (const [f, t] of Object.entries(extra)) put(join(kit, f), t);
  git(kit, 'add', '-A');
  git(kit, ...ID, 'commit', '-q', '-m', note);
  const sha = git(kit, 'rev-parse', 'HEAD');
  const files = git(kit, '-c', 'core.quotepath=off', 'ls-tree', '-r', sha).split('\n').map((l) => /^(\d+) blob (\w+)\t(.+)$/.exec(l)!).filter((m) => m[3] !== 'student/RELEASE');
  put(join(kit, 'student', 'RELEASE'), [sha, `# 2026-12-28 ${note}`, ...files.map((m) => `${m[2]} ${m[1] === '100755' ? 'x' : '-'} ${m[3]}`), ''].join('\n'));
  git(kit, 'add', '-A');
  git(kit, ...ID, 'commit', '-q', '-m', `正式版 ${note}`);
  git(kit, 'push', '-q', kitHub, 'HEAD:main');
  return sha;
}
/** 從範本複製出一個學員的私人專案 */
function newStudent(): string {
  const hub = join(top, `student-${++n}.git`), seed = join(top, `seed-${n}`);
  cpSync(TEMPLATE, seed, { recursive: true });
  git(top, 'init', '-q', '--bare', '-b', 'main', hub);
  git(seed, 'init', '-q', '-b', 'main');
  git(seed, 'add', '-A');
  git(seed, ...ID, 'commit', '-q', '-m', 'Initial commit');
  git(seed, 'push', '-q', hub, 'main');
  return hub;
}
/** 開一個新對話：雲端電腦是新的，從 main 開一條自己的分支 */
function session(hub: string): string {
  const dir = join(top, `vm-${++n}`);
  git(top, 'clone', '-q', '--depth', '1', `file://${hub}`, dir);
  git(dir, 'checkout', '-q', '-b', `claude/${n}`);
  return dir;
}
const start = (dir: string, args: string[] = [], o: { input?: object; env?: Record<string, string> } = {}) => new Promise<{ code: number | null; out: string; err: string }>((ok) => {
  const c = spawn('bash', ['.claude/start.sh', ...args, ...(o.input ? ['--hook'] : [])], { cwd: dir, env: { ...process.env, VIDEO_STUDIO_RAW: raw, VIDEO_STUDIO_GIT: `file://${kitHub}`, VIDEO_STUDIO_NO_SETUP: '1', ...o.env } });
  let out = '', err = '';
  c.stdout.on('data', (d: Buffer) => (out += d.toString())); c.stderr.on('data', (d: Buffer) => (err += d.toString()));
  c.stdin.end(o.input ? JSON.stringify(o.input) : '');
  c.on('close', (code) => ok({ code, out, err }));
});
const T = (dir: string, ...p: string[]) => join(dir, '.toolkit', ...p);

function brand(dir: string, id = 'moon', name = '月光麵包') {
  put(T(dir, 'packs', id, 'pack.yaml'), `pack:\n  name: ${name}\nbrand_kit:\n  name: ${name}\n`);
  put(T(dir, 'brand/logo/local', id, 'dark.png'), 'png');
  put(T(dir, 'brand/local.yaml'), `# 說明\ndefault_pack: ${id}\n`);
}
const project = (dir: string, id: string, text = '{"updatedAt":"2026-12-28T01:00:00Z","media":{"m1":{"path":"/gone/a.mov"}}}') => put(T(dir, 'projects', id, 'project.json'), text);

beforeAll(async () => {
  mkdirSync(kit, { recursive: true });
  git(top, 'init', '-q', '--bare', '-b', 'main', kitHub);
  git(kitHub, 'config', 'uploadpack.allowAnySHA1InWant', 'true');
  git(kit, 'init', '-q', '-b', 'main');
  for (const f of ['get.mjs', 'student.mjs', 'RULES.md', 'lessons.start.md', 'glossary.start.yaml']) put(join(kit, 'student', f), read(ROOT, 'student', f));
  put(join(kit, 'CLAUDE.md'), '維護者的規則');
  put(join(kit, 'version.txt'), '1');
  put(join(kit, 'packs/oneclick-demo/pack.yaml'), 'pack:\n  name: 內建的\n');
  put(join(kit, '.claude/skills/oneclick-video/SKILL.md'), 'x');
  put(join(kit, '.claude/skills/rough-cut/SKILL.md'), '粗剪');
  put(join(kit, 'docs/有 空格 的說明.md'), '中文檔名');
  put(join(kit, 'studio/bin/studio-mcp'), '#!/bin/bash\necho mcp-ready\n');
  chmodSync(join(kit, 'studio/bin/studio-mcp'), 0o755);
  const at = join(top, 'raw.mjs');
  log = join(top, 'raw.log');
  writeFileSync(at, `import { createServer } from 'node:http'; import { execFileSync } from 'node:child_process'; import { appendFileSync } from 'node:fs';
const s = createServer((q, r) => { const [, ref, ...p] = decodeURIComponent(q.url).split('/'); appendFileSync(${JSON.stringify(log)}, p.join('/') + '\\n');
  try { r.end(execFileSync('git', ['--git-dir', ${JSON.stringify(kitHub)}, 'show', ref + ':' + p.join('/')], { stdio: ['ignore', 'pipe', 'ignore'] })); } catch { r.writeHead(404).end(); } }).listen(0, '127.0.0.1', () => console.log(s.address().port));`);
  const child = spawn(process.execPath, [at], { stdio: ['ignore', 'pipe', 'inherit'] });
  raw = `http://127.0.0.1:${await new Promise<string>((ok) => child.stdout.once('data', (d: Buffer) => ok(d.toString().trim())))}`;
  stopServer = () => void child.kill();
  publish('第一版');
}, 60_000);
afterAll(() => { stopServer(); rmSync(top, { recursive: true, force: true }); });

describe('學員專案', { timeout: 30_000 }, () => {
  it.concurrent('第一次開工：拿到正式版，說還沒設定品牌；維護者的規則不留給學員', async () => {
    const dir = session(newStudent()), r = await start(dir, ['open'], { input: { hook_event_name: 'SessionStart', source: 'startup' } });
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('【開工狀態】');
    expect(r.out).toContain('正式版 2026-12-28 第一版');
    expect(r.out).toContain('品牌：還沒設定');
    expect(r.out).toContain('存檔：正常');
    expect(r.out).toContain('# 規則（學員的剪片專案）');
    expect(r.out.length).toBeLessThan(10_000); // 超過會被 Claude Code 截掉
    expect(existsSync(T(dir, 'CLAUDE.md'))).toBe(false);
    expect(existsSync(T(dir, '.claude/skills/oneclick-video'))).toBe(false);
    expect(read(T(dir, '.claude/skills/rough-cut/SKILL.md'))).toBe('粗剪');
    expect(git(dir, 'status', '--porcelain')).toBe('');
  });

  it.concurrent('存檔直接進 main，下一個新對話就拿得回來；只存紀錄，不存影片和內建的風格包', async () => {
    const hub = newStudent(), a = session(hub);
    await start(a);
    brand(a); project(a, '開箱');
    put(T(a, 'projects/開箱/transcripts/m1.json'), '{}');
    put(T(a, 'projects/開箱/work/proxy/m1.mp4'), 'big');
    put(T(a, 'projects/開箱/out/開箱-v3.mp4'), 'big');
    put(T(a, 'library/music/mine.mp3'), 'mp3');
    const saved = await start(a, ['save']);
    expect(saved.out).toContain('存好了');
    expect(saved.out).toContain('品牌 moon');
    expect(saved.out).toContain('影片 開箱');
    expect(git(hub, '-c', 'core.quotepath=off', 'ls-tree', '-r', '--name-only', 'main').split('\n').filter((f) => /^(品牌|影片)/.test(f)).sort()).toEqual([
      '品牌/logo/moon/dark.png', '品牌/說明.md', '品牌/預設.yaml', '品牌/風格包/moon/pack.yaml', '影片/說明.md', '影片/開箱/project.json', '影片/開箱/transcripts/m1.json',
    ].sort());
    expect(git(a, 'status', '--porcelain')).toBe('');
    expect((await start(a, ['save'])).out).toContain('沒有新的東西要存');

    const b = session(hub), r = await start(b);
    expect(r.out).toContain('品牌：月光麵包（風格包 moon）；固定片尾：還沒選');
    expect(r.out).toContain('開箱（2026-12-28）：原片不在這台電腦');
    expect(read(T(b, 'packs/moon/pack.yaml'))).toBe(read(T(a, 'packs/moon/pack.yaml')));
    expect((await start(b, ['save'])).out).toContain('沒有新的東西要存');
  });

  it.concurrent('git 被擋：改成一個一個檔案下載，內容、中文檔名、執行權限都一樣', async () => {
    const dir = session(newStudent()), r = await start(dir, [], { env: { VIDEO_STUDIO_NO_GIT: '1' } });
    expect(r.out).toContain('正式版');
    expect(read(T(dir, 'docs/有 空格 的說明.md'))).toBe('中文檔名');
    expect(statSync(T(dir, 'studio/bin/studio-mcp')).mode & 0o111).not.toBe(0);
    expect(existsSync(T(dir, '.git'))).toBe(false);
    expect(git(dir, 'rev-parse', '--show-toplevel')).toContain('vm-'); // 不會動到學員自己的專案
  });

  it.concurrent('兩個對話同時改：習慣兩邊都留，其他以後存的為準並說出來；沒改到的不會被舊的蓋掉', async () => {
    const hub = newStudent(), a = session(hub);
    await start(a);
    brand(a); await start(a, ['save']);
    const b = session(hub);
    await start(b);
    const habits = (d: string, line: string) => writeFileSync(T(d, 'brand/lessons.local.md'), `${read(T(d, 'brand/lessons.local.md'))}${line}\n`);
    habits(a, '- [固定] 字幕大一點'); put(T(a, 'packs/moon/pack.yaml'), 'a 改的'); await start(a, ['save']);
    habits(b, '- [偏好] 不要音效'); project(b, '新品');
    const r = await start(b, ['save']);
    expect(r.out).toContain('兩邊的都留著');
    const main = (f: string) => git(hub, 'show', `main:${f}`);
    expect(main('品牌/習慣.md')).toContain('字幕大一點');
    expect(main('品牌/習慣.md')).toContain('不要音效');
    expect(read(T(b, 'brand/lessons.local.md'))).toContain('字幕大一點');
    expect(main('品牌/風格包/moon/pack.yaml')).toBe('a 改的');
    expect(read(T(b, 'packs/moon/pack.yaml'))).toBe('a 改的'); // 別的對話改的，存檔時順便拿進來
    put(T(a, 'packs/moon/pack.yaml'), 'a 又改'); await start(a, ['save']);
    put(T(b, 'packs/moon/pack.yaml'), 'b 改的');
    expect((await start(b, ['save'])).out).toContain('以這次的為準');
    expect(main('品牌/風格包/moon/pack.yaml')).toBe('b 改的');
  });

  /** 雲端會把第一次開工後的電腦留成快照：下一個對話的專案是新的，工具包卻是那時候的 */
  const fromSnapshot = (hub: string, shot: string, minutes: number) => {
    const dir = session(hub), at = new Date(Date.now() - minutes * 60_000);
    cpSync(shot, T(dir), { recursive: true });
    utimesSync(T(dir, '.ready'), at, at);
    return dir;
  };
  const withYaml = (dir: string) => { mkdirSync(T(dir, 'studio/node_modules'), { recursive: true }); symlinkSync(join(ROOT, 'studio/node_modules/yaml'), T(dir, 'studio/node_modules/yaml')); };
  const words = (terms: string, fixes: string) => `# 我的用字\nterms: [${terms}]\ncorrections:\n${fixes}`;

  it.concurrent('沿用上次的電腦快照：空白的起始檔不會蓋到或接進存好的用字；剛做好的快照也讀得到品牌', async () => {
    const hub = newStudent(), a = session(hub), shot = join(top, `shot-${++n}`);
    await start(a); withYaml(a);
    cpSync(T(a), shot, { recursive: true });
    brand(a); put(T(a, 'brand/glossary.local.yaml'), words('月光麵包', '  嘰: 機\n'));
    writeFileSync(T(a, 'brand/lessons.local.md'), `${read(T(a, 'brand/lessons.local.md'))}- [固定] 字幕大一點\n`);
    await start(a, ['save']);
    const main = (f: string) => git(hub, 'show', `main:${f}`), before = main('品牌/用字.yaml'), top1 = git(hub, 'rev-parse', 'main');
    for (const minutes of [1, 30]) {
      const b = fromSnapshot(hub, shot, minutes), r = await start(b, ['open'], { input: { hook_event_name: 'SessionStart', source: 'startup' } });
      expect(r.out, `${minutes} 分鐘前的快照`).toContain('品牌：月光麵包');
      expect(read(T(b, 'brand/glossary.local.yaml')).trim()).toBe(before);
      expect(read(T(b, 'brand/lessons.local.md'))).toContain('字幕大一點');
      expect((await start(b, ['save'])).out).toContain('沒有新的東西要存');
      expect(git(hub, 'rev-parse', 'main')).toBe(top1);
    }
  });

  it.concurrent('兩個對話都改用字：一條一條合，不會同一欄寫兩次；別的對話改的品牌也拿進來', async () => {
    const hub = newStudent(), a = session(hub), file = 'brand/glossary.local.yaml';
    await start(a); withYaml(a);
    brand(a); put(T(a, file), words('月光麵包, 舊名', '  嘰: 機\n  疊盤: 碟盤\n')); await start(a, ['save']);
    const b = session(hub);
    await start(b); withYaml(b);
    put(T(a, file), words('月光麵包, 可頌', '  嘰: 機\n  疊盤: 碟盤\n  剎車: 煞車\n')); put(T(a, 'packs/moon/pack.yaml'), 'pack:\n  name: 月光\n'); await start(a, ['save']);
    put(T(b, file), words('月光麵包, 舊名, 吐司', '  嘰: 機\n  疊盤: 疊盤\n'));
    expect((await start(b, ['save'])).out).toContain('兩邊的都留著');
    const saved = git(hub, 'show', 'main:品牌/用字.yaml');
    expect(parse(saved)).toEqual({ terms: ['月光麵包', '可頌', '吐司'], corrections: { 嘰: '機', 疊盤: '疊盤', 剎車: '煞車' } });
    expect(saved).toContain('# 我的用字');
    expect(read(T(b, file)).trim()).toBe(saved);
    expect(read(T(b, 'packs/moon/pack.yaml'))).toContain('月光');
    expect((await start(b, ['save'])).out).toContain('沒有新的東西要存');
  });

  it.concurrent('用字檔以前被接壞過：開工時自己修好，字一個都不少', async () => {
    const hub = newStudent(), a = session(hub), file = 'brand/glossary.local.yaml';
    await start(a); withYaml(a);
    const shot = join(top, `shot-${++n}`);
    cpSync(T(a), shot, { recursive: true });
    brand(a); put(T(a, file), '# 我的用字\nterms: [月光麵包, 可頌]\nterms: []\ncorrections: {}\nterms: [月光麵包]\ncorrections:\n  嘰: 機\n'); await start(a, ['save']);
    const b = fromSnapshot(hub, shot, 30);
    await start(b);
    expect(parse(read(T(b, file)))).toEqual({ terms: ['月光麵包', '可頌'], corrections: { 嘰: '機' } });
    expect((await start(b, ['save'])).out).toContain('存好了：用字');
    expect(parse(git(hub, 'show', 'main:品牌/用字.yaml'))).toEqual({ terms: ['月光麵包', '可頌'], corrections: { 嘰: '機' } });
  });

  it.concurrent('存不進去：叫 Claude 告訴使用者怎麼處理，一次對話只提醒一次；修好就自己存進去', async () => {
    const hub = newStudent(), dir = session(hub), hook = join(hub, 'hooks/pre-receive');
    await start(dir); brand(dir);
    put(hook, '#!/bin/bash\necho "Claude doesn\'t have GitHub access" >&2; exit 1\n'); chmodSync(hook, 0o755);
    const stop = { hook_event_name: 'Stop', stop_hook_active: false };
    expect((await start(dir, ['save'], { input: { hook_event_name: 'PreToolUse' } })).code).toBe(0); // 不能擋住問問題
    const r = await start(dir, ['save'], { input: stop });
    expect(r.code).toBe(2);
    expect(r.err).toContain('https://github.com/apps/claude/installations/new');
    expect((await start(dir, ['save'], { input: stop })).code).toBe(0);
    expect((await start(dir, ['save'])).code).toBe(1);
    rmSync(hook);
    expect(await start(dir, ['save'], { input: stop })).toEqual({ code: 0, out: '', err: '' });
    expect(git(hub, 'show', 'main:品牌/預設.yaml')).toContain('moon');
  });

  it.concurrent('連不到下載的地方：說清楚，不會假裝準備好', async () => {
    const r = await start(session(newStudent()), [], { env: { VIDEO_STUDIO_RAW: 'http://127.0.0.1:9' } });
    expect(r.out).toContain('【開工沒完成】');
    expect(r.out).not.toContain('【開工狀態】');
  });
});

describe('學員專案（會動到正式版的，一個一個跑）', { timeout: 30_000 }, () => {
  it('發新版：新對話拿到新版，品牌一個字都沒變；進行中的對話不換；退版也一樣', async () => {
    const hub = newStudent(), old = session(hub);
    await start(old);
    brand(old, 'river', '河邊修車');
    await start(old, ['save']);
    const before = read(T(old, 'packs/river/pack.yaml')), v1 = read(kit, 'student/RELEASE');

    publish('第二版', { 'version.txt': '2' });
    for (const source of ['resume', 'compact']) await start(old, ['open'], { input: { hook_event_name: 'SessionStart', source } });
    expect(read(T(old, 'version.txt'))).toBe('1');
    const now = session(hub), r = await start(now, ['open'], { input: { hook_event_name: 'SessionStart', source: 'startup' } });
    expect(r.out).toContain('第二版');
    expect(read(T(now, 'version.txt'))).toBe('2');
    expect(read(T(now, 'packs/river/pack.yaml'))).toBe(before);

    put(join(kit, 'student/RELEASE'), v1);
    git(kit, ...ID, 'commit', '-qam', '退版');
    git(kit, 'push', '-q', kitHub, 'HEAD:main');
    const back = session(hub);
    await start(back);
    expect(read(T(back, 'version.txt'))).toBe('1');
    expect(read(T(back, 'packs/river/pack.yaml'))).toBe(before);
  });

  it('剪片工具和自動開工同時跑：只準備一次，兩邊都接得上', async () => {
    const dir = session(newStudent());
    writeFileSync(log, '');
    const [mcp, open] = await Promise.all([start(dir, ['mcp']), start(dir, ['open'])]);
    expect(mcp.out).toBe('mcp-ready\n');
    expect(open.out).toContain('【開工狀態】');
    expect(read(log).match(/get\.mjs/g)).toHaveLength(1);
    expect(existsSync(join(dir, '.toolkit.lock'))).toBe(false);
  });
});

describe('範本和規則', () => {
  it('範本裡沒有會過期的東西：不寫死版本、不提別人的品牌、不寫這台電腦的路徑', () => {
    const files = git(ROOT, '-c', 'core.quotepath=off', 'ls-files', '-co', '--exclude-standard', 'student/template').split('\n');
    expect(files.length).toBeGreaterThan(6);
    for (const f of files) expect(read(ROOT, f), f).not.toMatch(/OneClick|\/Users\/|\/home\//i);
  });
  it('自動動作都指到 start.sh；規則裡提到的檔案真的存在', () => {
    const s = JSON.parse(read(TEMPLATE, '.claude/settings.json')) as { hooks: Record<string, { hooks: { command: string }[] }[]> };
    expect(Object.keys(s.hooks).sort()).toEqual(['PreToolUse', 'SessionStart', 'Stop']);
    for (const h of Object.values(s.hooks).flat().flatMap((x) => x.hooks)) expect(h.command).toContain('.claude/start.sh');
    const rules = read(ROOT, 'student/RULES.md');
    for (const f of ['kit/new_brand.py', '.claude/agents/video-reviewer.md', '.claude/skills/my-ending/SKILL.md', '.claude/skills/rough-cut/SKILL.md', 'studio/test/mcp-call.ts']) {
      expect(rules).toContain(f.replace(/^studio\//, ''));
      expect(existsSync(join(ROOT, f)), f).toBe(true);
    }
  });
});
