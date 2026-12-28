// 發版：把現在這個提交標成學員用的正式版（只改 student/RELEASE，提交並推上 main）。維護者用，DESIGN.md 14.28。
//   node student/release.mjs '<改了什麼>'                    把現在的 main 標成正式版
//   node student/release.mjs '<為什麼退>' --to <提交編號>     退回（或換成）某一版
//   加 --dry 只寫檔、不提交
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
const git = (...a) => execFileSync('git', ['-c', 'core.quotepath=off', ...a], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1e8 }).trim();
const stop = (why) => { console.error(why); process.exit(1); };

const args = process.argv.slice(2), dry = args.includes('--dry'), to = args.includes('--to') ? args[args.indexOf('--to') + 1] : undefined;
const note = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--to');
if (!note) stop("要寫這一版改了什麼：node student/release.mjs '<改了什麼>'");

/** 一行一個檔案：內容的指紋、能不能執行、路徑。git 下載不了的時候，學員那邊照這份清單拿、照指紋核對 */
export const filesOf = (sha) => git('ls-tree', '-r', sha).split('\n').flatMap((l) => {
  const [, mode, type, blob, path] = /^(\d+) (\w+) (\w+)\t(.+)$/.exec(l);
  return type === 'blob' && path !== 'student/RELEASE' ? [`${blob} ${mode === '100755' ? 'x' : '-'} ${path}`] : [];
});

git('fetch', '-q', 'origin', 'main');
if (git('status', '--porcelain')) stop('還有沒提交的修改，先提交再發版');
if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) stop('這台和 GitHub 的 main 不一樣，先推上去（或拉下來）再發版');
const sha = git('rev-parse', to ? `${to}^{commit}` : 'HEAD');
try { git('merge-base', '--is-ancestor', sha, 'origin/main'); } catch { stop(`${to} 不在 GitHub 的 main 上，學員下載不到`); }
const files = filesOf(sha);
if (!files.some((f) => f.endsWith(' student/student.mjs'))) stop('那一版還沒有學員專案的功能，不能當正式版');
writeFileSync(join(ROOT, 'student', 'RELEASE'), [sha, `# ${new Date().toLocaleDateString('sv-SE')} ${note}`, ...files, ''].join('\n'));
if (dry) { console.log(`寫好 student/RELEASE（${sha.slice(0, 7)}，${files.length} 個檔案），沒有提交`); process.exit(0); }
git('add', 'student/RELEASE');
git('commit', '-q', '-m', `學員正式版：${note}（${sha.slice(0, 7)}）`);
git('push', '-q', 'origin', 'HEAD:main');
console.log(`正式版：${sha.slice(0, 7)}，${files.length} 個檔案。學員下次開新對話就會拿到（GitHub 的快取最多慢 5 分鐘）`);
