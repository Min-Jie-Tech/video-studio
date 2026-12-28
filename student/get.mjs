// 下載工具包的正式版到學員專案的 .toolkit/（學員專案的 .claude/start.sh 會先下載這支再執行）。只用 Node 內建的東西。
// 用法：node get.mjs <放到哪裡> <RELEASE 檔> <raw 網址>
// 先用 git；被擋就從 raw 網址一個一個檔案拿，用 RELEASE 裡的指紋核對（DESIGN.md 14.28）。
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const [to, releaseFile, raw] = process.argv.slice(2), dir = resolve(to);
const release = readFileSync(releaseFile, 'utf8'), sha = release.split('\n')[0].trim();
if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`正式版的編號看不懂：${sha.slice(0, 60)}`);
const from = process.env.VIDEO_STUDIO_GIT ?? 'https://github.com/Min-Jie-Tech/video-studio';

const git = (...a) => spawnSync('git', ['--git-dir', join(dir, '.git'), '--work-tree', dir, ...a], { encoding: 'utf8', timeout: 240_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
function byGit() {
  if (process.env.VIDEO_STUDIO_NO_GIT) return '指定不用 git';
  for (const a of [['init', '-q'], ['fetch', '-q', '--depth', '1', from, sha], ['checkout', '-q', '-f', '--detach', sha]]) {
    const r = git(...a);
    if (r.status !== 0) return (r.stderr || String(r.error ?? '')).trim().split('\n').at(-1);
  }
  return null;
}

async function byFile() {
  const list = release.split('\n').slice(2).filter(Boolean).map((l) => /^([0-9a-f]{40}) (x|-) (.+)$/.exec(l)).filter(Boolean);
  if (!list.length) throw new Error('正式版沒有檔案清單');
  const todo = list.values();
  const one = async ([, want, mode, path]) => {
    let why = '';
    for (let n = 0; n < 4; n++) {
      if (n) await new Promise((ok) => setTimeout(ok, 500 * 2 ** n));
      try {
        const r = await fetch(`${raw}/${sha}/${path.split('/').map(encodeURIComponent).join('/')}`, { signal: AbortSignal.timeout(60_000) });
        if (!r.ok) { why = `HTTP ${r.status}`; continue; }
        const data = Buffer.from(await r.arrayBuffer());
        if (createHash('sha1').update(`blob ${data.length}\0`).update(data).digest('hex') !== want) { why = '內容和清單不一樣'; continue; }
        const file = join(dir, path);
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, data, { mode: mode === 'x' ? 0o755 : 0o644 });
        return;
      } catch (e) { why = e.cause?.message ?? e.message; }
    }
    throw new Error(`${path}：${why}`);
  };
  await Promise.all(Array.from({ length: 16 }, async () => { for (const f of todo) await one(f); }));
}

mkdirSync(dir, { recursive: true });
rmSync(join(dir, '.ready'), { force: true });
const problem = byGit();
if (problem) {
  console.error(`git 下載不了（${problem}），改用一個一個檔案下載`);
  rmSync(join(dir, '.git'), { recursive: true, force: true });
  await byFile();
}
if (!existsSync(join(dir, 'student', 'student.mjs'))) throw new Error('下載的工具包不完整');
mkdirSync(join(dir, '.student'), { recursive: true });
writeFileSync(join(dir, '.student', 'RELEASE'), release);
