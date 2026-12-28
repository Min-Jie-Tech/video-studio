// 學員專案的開工和存檔（DESIGN.md 14.28）。學員專案的 .claude/start.sh 會呼叫，在學員專案的根目錄執行。只用 Node 內建的東西：開工時套件還沒裝。
//   prepare        把學員的品牌、影片紀錄放進工具包，裝好套件
//   status         印出現在的狀態和規則（給 Claude 看）
//   save [--hook]  有改過的存回學員專案、推到 GitHub 的 main；沒有改就什麼都不做
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = dirname(dirname(fileURLToPath(import.meta.url))), REPO = process.cwd(), STATE = join(KIT, '.student'), BASE = join(STATE, 'base');
const MAX = 40e6;

/** 學員專案裡的位置 ↔ 工具包裡的位置。影片只存紀錄，不存影片檔 */
export const PLACES = [
  { repo: '品牌/預設.yaml', kit: 'brand/local.yaml' },
  { repo: '品牌/用字.yaml', kit: 'brand/glossary.local.yaml' },
  { repo: '品牌/習慣.md', kit: 'brand/lessons.local.md' },
  { repo: '品牌/風格包', kit: 'packs', only: (rel) => !builtin().has(rel.split('/')[0]) },
  { repo: '品牌/logo', kit: 'brand/logo/local' },
  { repo: '品牌/字型', kit: 'library/fonts', only: (rel) => !rel.startsWith('.trash/') },
  { repo: '品牌/片尾草稿', kit: 'my-ending', only: (rel) => /^ending\.(js|json)$/.test(rel) },
  { repo: '影片', kit: 'projects', only: (rel) => /^[^./][^/]*\/(project\.json|pack\.yaml|pack\.lock\.json|ending\.js|cover\.json|caption\.md|transcripts\/[^/]+\.json|scenes\/[^/]+\.yaml|qa\/(report\.md|review\.md|waivers\.yaml))$/.test(rel) },
];

const release = () => (existsSync(join(STATE, 'RELEASE')) ? readFileSync(join(STATE, 'RELEASE'), 'utf8').split('\n') : []);
/** 工具包自己附的風格包，不是學員的 */
let packs;
const builtin = () => (packs ??= new Set(release().flatMap((l) => / packs\/([^/]+)\//.exec(l)?.[1] ?? [])));

const git = (args, o = {}) => {
  const r = spawnSync('git', args, { cwd: REPO, encoding: 'utf8', timeout: 100_000, maxBuffer: 1e8, ...o, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } });
  return { ok: r.status === 0, out: (r.stdout ?? '').trim(), err: (r.stderr || String(r.error ?? '')).trim() };
};
function walk(dir, rel = '') {
  if (!existsSync(join(dir, rel))) return [];
  if (statSync(join(dir, rel)).isFile()) return [rel];
  return readdirSync(join(dir, rel)).filter((n) => n !== '.DS_Store').flatMap((n) => walk(dir, rel ? `${rel}/${n}` : n));
}
const put = (file, data) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, data); };
const same = (a, b) => existsSync(a) && existsSync(b) && readFileSync(a).equals(readFileSync(b));

/** 工具包裡屬於學員的檔案：學員專案裡的位置 → 工具包裡的檔案 */
function mine() {
  const out = new Map();
  for (const p of PLACES) for (const rel of walk(join(KIT, p.kit))) {
    if (rel && p.only && !p.only(rel)) continue;
    out.set(rel ? `${p.repo}/${rel}` : p.repo, join(KIT, p.kit, rel));
  }
  return out;
}

/** 還沒有自己的，先放一份空白的。沒動過就不算學員的東西：雲端的電腦快照裡留著它，當成「改過」會蓋到存好的 */
const STARTS = { '品牌/習慣.md': 'lessons.start.md', '品牌/用字.yaml': 'glossary.start.yaml' };
/** 上次和學員專案對過的內容；還沒對過的，起始檔就是一開始的內容 */
const baseOf = (rel) => (existsSync(join(BASE, rel)) || !STARTS[rel] ? join(BASE, rel) : join(KIT, 'student', STARTS[rel]));

/** 用字一條一條合：一行一行接會同一欄寫兩次，整個專案就打不開。回傳 null 是這裡讀不了 YAML（套件還沒裝） */
const WORDS = '品牌/用字.yaml';
function joinWords(base, mine, theirs) {
  let lib;
  try { lib = createRequire(join(KIT, 'studio', 'package.json'))('yaml'); } catch { return null; }
  const read = (text) => {
    const doc = lib.parseDocument(text, { uniqueKeys: false }), out = { terms: [], corrections: {}, twice: false };
    if (doc.errors.length || (doc.contents && !lib.isMap(doc.contents))) return null;
    // 以前接壞的檔案同一欄有好幾份，全部收在一起
    for (const { key, value } of doc.contents?.items ?? []) {
      const k = String(key), v = value?.toJS ? value.toJS(doc) : null;
      out.twice ||= doc.contents.items.filter((i) => String(i.key) === k).length > 1;
      if (k === 'terms') out.terms.push(...(Array.isArray(v) ? v : []));
      else if (k === 'corrections') Object.assign(out.corrections, v);
      else out[k] = v;
    }
    return out;
  };
  const b = read(base) ?? { terms: [], corrections: {} }, m = read(mine), t = read(theirs);
  if (!m || !t) return m ? mine : t ? theirs : null;
  if (mine === theirs && !m.twice) return mine;
  // 兩邊都有的留；只有一邊有的，是新加的就留、是另一邊刪掉的就不留；兩邊改得不一樣，以這次的為準
  const one = (old, a, c) => (JSON.stringify(a) === JSON.stringify(old) ? c : a);
  const both = (old, a, c) => Object.fromEntries([...new Set([...Object.keys(c), ...Object.keys(a)])].map((k) => [k, one(old[k], a[k], c[k])]).filter(([, v]) => v !== undefined));
  const terms = [...new Set([...t.terms, ...m.terms])].filter((x) => (m.terms.includes(x) && t.terms.includes(x)) || !b.terms.includes(x));
  const doc = lib.parseDocument(t.twice ? theirs.split('\n').filter((l) => l.startsWith('#')).join('\n') : theirs);
  const { terms: _t, corrections: _c, twice: _w, ...more } = both(b, m, t);
  doc.contents ??= doc.createNode({});
  for (const [k, v] of Object.entries({ terms, corrections: both(b.corrections, m.corrections, t.corrections), ...more })) doc.set(k, doc.createNode(v, { flow: Array.isArray(v) || !Object.keys(v ?? {}).length }));
  return doc.toString({ lineWidth: 0, flowCollectionPadding: false });
}

/** 別的對話存的，拿進這個對話。這裡改過、還沒存的不動，存檔的時候會合 */
function take(only = '') {
  for (const p of PLACES) for (const rel of walk(join(REPO, p.repo))) {
    if (rel && p.only && !p.only(rel)) continue;
    const name = rel ? `${p.repo}/${rel}` : p.repo, from = join(REPO, name), to = join(KIT, p.kit, rel);
    if (!name.startsWith(only) || same(from, join(BASE, name))) continue;
    if (existsSync(to) && !same(to, baseOf(name)) && !same(to, from)) continue;
    put(to, readFileSync(from));
    put(join(BASE, name), readFileSync(from));
  }
}

/** 學員專案 → 工具包 */
function restore() {
  let n = 0;
  for (const p of PLACES) for (const rel of walk(join(REPO, p.repo))) {
    if (rel && p.only && !p.only(rel)) continue;
    const from = join(REPO, p.repo, rel), data = readFileSync(from);
    put(join(KIT, p.kit, rel), data);
    put(join(BASE, p.repo, rel), data);
    n++;
  }
  return n;
}

const mainBranch = () => git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD']).out.replace(/^origin\//, '') || 'main';
export const NO_ACCESS = '這個專案還沒讓 Claude 寫入：請使用者打開 https://github.com/apps/claude/installations/new ，選自己的帳號，把這個專案加進去（選 All repositories 也可以），再回來說「再存一次」。在那之前，品牌和紀錄只在這台會被收走的電腦上';
const explain = (err) => (/403|401|denied|access|could not read Username|Authentication/i.test(err) ? NO_ACCESS : `連不上 GitHub：${err.split('\n').at(-1)}`);

/** 學員看得懂的「存了什麼」 */
function what(paths) {
  const videos = new Set(), brand = new Set();
  for (const p of paths) {
    const [top, a, b] = p.split('/');
    if (top === '影片') videos.add(a);
    else brand.add({ '風格包': `品牌 ${b}`, logo: 'logo', '字型': '字型', '用字.yaml': '用字', '習慣.md': '習慣', '預設.yaml': '預設品牌', '片尾草稿': '片尾草稿' }[a] ?? a);
  }
  return [...brand, ...[...videos].map((v) => `影片 ${v}`)].join('、');
}

/** 有改過的才存。回傳 { saved, notes, error } */
export function save() {
  const all = mine(), notes = [], changed = [];
  for (const [rel, file] of all) {
    if (same(file, baseOf(rel))) continue;
    if (statSync(file).size > MAX) { notes.push(`${rel} 太大（${Math.round(statSync(file).size / 1e6)} MB），沒有存`); continue; }
    changed.push(rel);
  }
  if (!changed.length) return { saved: '', notes };
  // 先記住這一刻的內容：存到一半剪片服務還可能在寫
  const now = new Map(changed.map((rel) => [rel, readFileSync(all.get(rel))]));
  const main = mainBranch();
  for (let turn = 1; ; turn++) {
    const f = git(['fetch', '-q', 'origin', main]);
    if (!f.ok) return { error: explain(f.err), notes };
    const top = git(['rev-parse', 'FETCH_HEAD']).out, tmp = mkdtempSync(join(tmpdir(), 'save-')), tree = join(tmp, 'tree');
    try {
      const w = git(['worktree', 'add', '-q', '--detach', tree, top]);
      if (!w.ok) return { error: w.err, notes };
      for (const [rel, data] of now) {
        const to = join(tree, rel), base = baseOf(rel);
        const theirs = existsSync(to) && !(existsSync(base) && same(to, base)) && !readFileSync(to).equals(data);
        const words = theirs && rel === WORDS ? joinWords(existsSync(base) ? readFileSync(base, 'utf8') : '', data.toString(), readFileSync(to, 'utf8')) : null;
        if (words !== null) {
          put(to, words);
          if (turn === 1) notes.push(`${rel} 在別的對話也改過，兩邊的都留著`);
        } else if (theirs && rel === '品牌/習慣.md') {
          // 兩個對話都改過，兩邊的都留
          const a = join(tmp, 'mine'), b = join(tmp, 'base');
          put(a, data); put(b, existsSync(base) ? readFileSync(base) : '');
          const both = spawnSync('git', ['merge-file', '-p', '--union', a, b, to]);
          put(to, both.status === 0 ? both.stdout : data);
          if (turn === 1) notes.push(`${rel} 在別的對話也改過，兩邊的都留著`);
        } else {
          put(to, data);
          if (theirs && turn === 1) notes.push(`${rel} 在別的對話也改過，以這次的為準（舊的在 GitHub 的紀錄裡找得回來）`);
        }
      }
      const inTree = (...a) => git(a, { cwd: tree });
      inTree('add', '-A', '--', ...now.keys());
      const saved = what(now.keys());
      if (!inTree('diff', '--cached', '--quiet').ok) {
        const who = git(['config', 'user.email']).ok ? [] : ['-c', 'user.name=剪片', '-c', 'user.email=video-studio@localhost'];
        const c = inTree(...who, 'commit', '-q', '-m', `存檔：${saved}`);
        if (!c.ok) return { error: c.err, notes };
        const p = inTree('push', '-q', 'origin', `HEAD:refs/heads/${main}`);
        if (!p.ok) {
          if (/\[rejected\]|fetch first|non-fast-forward|cannot lock ref/i.test(p.err) && turn < 5) continue;
          return { error: explain(p.err), notes };
        }
      }
      const at = inTree('rev-parse', 'HEAD').out;
      for (const rel of now.keys()) {
        const kept = readFileSync(join(tree, rel));
        put(join(BASE, rel), kept);
        // 兩邊合起來的內容放回工具包，除非這段時間又改了
        if (!kept.equals(now.get(rel)) && readFileSync(all.get(rel)).equals(now.get(rel))) put(all.get(rel), kept);
      }
      git(['merge', '-q', '--ff-only', at]); // 讓學員專案的檔案也是最新的；接不上就算了，已經推上去了
      take('品牌/'); // 別的對話剛改的品牌、習慣也用上
      return { saved, notes };
    } finally {
      git(['worktree', 'remove', '--force', tree]);
      rmSync(tmp, { recursive: true, force: true });
    }
  }
}

/** 維護者用的規則和 OneClick 專用的流程，學員的 Claude 不該讀到 */
const NOT_FOR_STUDENTS = ['CLAUDE.md', '.claude/skills/oneclick-video', '.claude/skills/talking-head', '.claude/skills/getting-started', 'student/template'];

function prepare() {
  const log = [];
  if (existsSync(BASE)) { // 不是第一次：先把還沒存的存好，再拿別的對話存的
    const r = save();
    if (r.error) throw new Error(`上次的東西還沒存回去，先不更新：${r.error}`);
    git(['pull', '-q', '--ff-only']);
  }
  mkdirSync(BASE, { recursive: true });
  restore();
  for (const f of NOT_FOR_STUDENTS) rmSync(join(KIT, f), { recursive: true, force: true });
  if (!existsSync(join(KIT, 'brand/lessons.local.md'))) put(join(KIT, 'brand/lessons.local.md'), readFileSync(join(KIT, 'student', 'lessons.start.md')));
  if (!existsSync(join(KIT, 'brand/glossary.local.yaml'))) put(join(KIT, 'brand/glossary.local.yaml'), readFileSync(join(KIT, 'student', 'glossary.start.yaml')));
  const t = Date.now();
  const setup = process.env.VIDEO_STUDIO_NO_SETUP ? { status: 0, stdout: '' } : spawnSync('bash', [process.platform === 'linux' ? 'studio/bin/cloud-setup' : 'studio/bin/doctor'], { cwd: KIT, encoding: 'utf8', timeout: 840_000 });
  const ok = setup.status === 0;
  if (!ok) log.push(...`${setup.stdout ?? ''}${setup.stderr ?? ''}`.split('\n').filter((l) => /^\s*✗|^    /.test(l)).slice(0, 20));
  writeFileSync(join(STATE, 'state.json'), JSON.stringify({ ok, seconds: Math.round((Date.now() - t) / 1000), log }));
  writeFileSync(join(KIT, '.ready'), release()[0] ?? '');
}

const yamlValue = (text, key) => new RegExp(`^\\s*${key}:\\s*["']?(.+?)["']?\\s*(?:#.*)?$`, 'm').exec(text)?.[1];
function brandLine() {
  const f = join(KIT, 'brand/local.yaml'), id = existsSync(f) ? yamlValue(readFileSync(f, 'utf8'), 'default_pack') : undefined;
  const pack = id && join(KIT, 'packs', id, 'pack.yaml');
  if (!pack || !existsSync(pack)) return '還沒設定 → 先做下面的「第一次」，不要先剪片';
  const text = readFileSync(pack, 'utf8'), ending = /^ending:\n((?: .*\n?)*)/m.exec(text)?.[1] ?? '';
  const act = yamlValue(ending, 'act');
  return `${yamlValue(text, 'name') ?? id}（風格包 ${id}）；固定片尾：${ending.includes('locked:') ? (act === 'own' ? `專屬「${yamlValue(ending, 'name')}」` : act) : '還沒選 → 剪第一支之前先選'}`;
}
function videoLines() {
  const dir = join(KIT, 'projects'), all = existsSync(dir) ? readdirSync(dir).filter((d) => existsSync(join(dir, d, 'project.json'))) : [];
  if (!all.length) return ['還沒有'];
  const list = all.map((id) => {
    const p = JSON.parse(readFileSync(join(dir, id, 'project.json'), 'utf8'));
    const lost = Object.values(p.media ?? {}).some((m) => !existsSync(m.path) || !existsSync(join(dir, id, 'work', 'proxy', `${m.id}.mp4`)));
    return { id, at: p.updatedAt ?? '', lost };
  }).sort((a, b) => (a.at < b.at ? 1 : -1));
  return [`${list.length} 支，最近的：`, ...list.slice(0, 5).map((v) => `  - ${v.id}（${v.at.slice(0, 10)}）${v.lost ? '：原片不在這台電腦' : ''}`)];
}
function status() {
  if (existsSync(BASE)) take(); // 電腦快照剛做好時不會重新開工，品牌要在這裡拿
  const words = join(KIT, 'brand/glossary.local.yaml'), text = existsSync(words) ? readFileSync(words, 'utf8') : '';
  const fixed = joinWords(text, text, text); // 以前接壞的修好，下次存檔就會存回去
  if (fixed && fixed !== text) writeFileSync(words, fixed);
  const s = existsSync(join(STATE, 'state.json')) ? JSON.parse(readFileSync(join(STATE, 'state.json'), 'utf8')) : { ok: false, log: ['還沒開工'] };
  const [sha = '', note = ''] = release(), push = git(['push', '--dry-run', '-q', 'origin', `HEAD:refs/heads/${mainBranch()}`]);
  const blocked = !push.ok && !/rejected|non-fast-forward/i.test(push.err);
  console.log(['【開工狀態】',
    `- 工具包：正式版 ${note.replace(/^#\s*/, '')}（${sha.slice(0, 7)}），這個對話固定用這一版`,
    s.ok ? `- 電腦：準備好了（${s.seconds} 秒）` : `- 電腦：還沒準備好，先重跑 bash .claude/start.sh：\n${s.log.map((l) => `  ${l}`).join('\n')}`,
    `- 品牌：${brandLine()}`,
    `- 影片：${videoLines().join('\n')}`,
    `- 存檔：${blocked ? `**存不回去**。${explain(push.err)}` : '正常，會自動存'}`,
    '', readFileSync(join(KIT, 'student', 'RULES.md'), 'utf8').trim()].join('\n'));
}

/** 自動存檔：存不進去只提醒一次，而且要讓 Claude 知道，不然學員會以為存好了 */
function saveCommand(hook) {
  const input = hook ? JSON.parse(readFileSync(0, 'utf8') || '{}') : {}, told = join(STATE, 'told');
  let r;
  try { r = save(); } catch (e) { r = { error: e.message, notes: [] }; }
  if (!r.error) {
    rmSync(told, { force: true });
    if (!hook) console.log([r.saved ? `存好了：${r.saved}` : '沒有新的東西要存', ...r.notes].join('\n'));
    return 0;
  }
  if (!hook) { console.error(`存不進去。${r.error}`); return 1; }
  if (input.hook_event_name !== 'Stop' || input.stop_hook_active || existsSync(told)) return 0;
  writeFileSync(told, r.error);
  console.error(`剛剛的品牌或剪輯紀錄存不進使用者的 GitHub 專案。用白話告訴使用者，並請他照做：${r.error}`);
  return 2;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === 'prepare') prepare();
  else if (cmd === 'status') status();
  else if (cmd === 'save') process.exitCode = saveCommand(rest.includes('--hook'));
  else { console.error('用法：node student.mjs prepare | status | save [--hook]'); process.exitCode = 1; }
}
