// 照片 → 直式的插入畫面（2026-12-27，DESIGN.md 14.22）：自動認出照片裡的人和字，決定裁哪裡；只打亮講到的人；同一張照片第二次出現一定換構圖；避開路人，避不開就提醒。
// 用法：
//   node kit/render-photo.mjs look <照片>            先看：把照片畫上格線、每個人的編號（由左到右）、讀得到的字，存成 <照片>.look.jpg
//   node kit/render-photo.mjs <分鏡.yaml> --frames    每段抽三格排成 <分鏡>.sheet.jpg，列出提醒（幾秒鐘）
//   node kit/render-photo.mjs <分鏡.yaml> [段落 id…]   算影片：<分鏡>-<id>-v1.mp4（已經有就 -v2…）＋ .photo.json（構圖、名牌位置、音效、提醒）
// 分鏡.yaml（一支片寫一份，同一張照片的每一次都寫在裡面，才知道哪裡重複）：
//   project: <studio 專案 id>          要用字（span、at）對時間才需要
//   people: { 合照.jpg: [小明, 小華] }   照片裡的人由左到右；不認識的寫 null。沒寫名字的一律當路人
//   shots:
//     - id: sign
//       photo: 會場.jpg                相對於分鏡檔
//       span: [W00114, W00128]         蓋住哪幾個字；不接專案就寫 seconds: 3
//       show: [WE ARE OPEN]            一定要拍到的：照片上的字、人名，或位置 [左, 上, 寬, 高]（0–1）；沒寫就自己挑
//       move: push                     push 推近、pull 拉遠、pan 平移；沒寫就每次輪流換
//       fit: whole                     整張放進來（上下墊模糊的底）；沒寫就自動：拍不進直式的才整張
//     - id: friends
//       photo: 合照.jpg
//       span: [W00157, W00168]
//       beats:                         at 是講到的字、字的 ID，或從這段開頭算的秒數
//         - { at: 小華, light: 小華 }    只亮這個人（可以寫好幾個），其他人和背景壓到四成亮；all 全部亮
//         - { at: 1.9, snap: true, light: all }   對焦框＋按快門（閃光）
import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { LIMIT, onScreen, planPhoto, wholeAt } from './photo/plan.mjs';
import { snapCuts, timing } from './render-scene.mjs';

const KIT = dirname(fileURLToPath(import.meta.url)), ROOT = join(KIT, '..');
const YAML = createRequire(join(ROOT, 'studio', 'package.json'))('yaml');
const API = process.env.STUDIO_URL ?? 'http://127.0.0.1:7788';
const run = promisify(execFile);
const fail = (msg) => { throw new Error(msg); };
/** 沒被講到的人和背景：剩四成亮（規格是一半以下） */
const DIM = 0.6;

/** 看照片（人、臉、字、每個人的去背）；同一個檔案只看一次 */
function look(photo, work) {
  if (!existsSync(photo)) fail(`找不到照片 ${photo}`);
  const s = statSync(photo), dir = join(work, createHash('sha1').update(`3|${photo}|${s.size}|${s.mtimeMs}`).digest('hex').slice(0, 12));
  if (!existsSync(join(dir, 'photo.json'))) execFileSync('uv', ['run', '--quiet', 'python', '-m', 'media_ai.photo', '--photo', photo, '--out', dir], { cwd: join(ROOT, 'media-ai'), stdio: ['ignore', 'ignore', 'inherit'] });
  return { dir, ...JSON.parse(readFileSync(join(dir, 'photo.json'), 'utf8')) };
}

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function lookSheet(photo) {
  const tmp = mkdtempSync(join(tmpdir(), 'photo-'));
  try {
    const p = look(resolve(photo), tmp), W = 1000, H = Math.round((W * p.height) / p.width), px = (b) => [b[0] * W, b[1] * H, b[2] * W, b[3] * H];
    const grid = [...Array(9)].map((_, i) => (i + 1) / 10).map((v) => `<path d="M${v * W} 0V${H}M0 ${v * H}H${W}" stroke="#fff" stroke-opacity=".35"/><text x="${v * W + 4}" y="18">.${v * 10}</text><text x="4" y="${v * H - 4}">.${v * 10}</text>`).join('');
    const box = (b, color, label) => { const [x, y, w, h] = px(b); return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="none" stroke="${color}" stroke-width="3"/><text x="${x + 6}" y="${y + 30}" style="font-size:28px;fill:${color}">${esc(label)}</text>`; };
    writeFileSync(join(tmp, 'look.html'), `<meta charset="utf-8"><meta name="size" content="${W}x${H}"><style>*{margin:0}text{font:700 16px sans-serif;fill:#fff;paint-order:stroke;stroke:#000;stroke-width:4px}</style><svg width="${W}" height="${H}"><image href="${pathToFileURL(join(p.dir, 'photo.jpg')).href}" width="${W}" height="${H}"/>${grid}${p.texts.map((t) => box(t.box, '#4FC3FF', t.text)).join('')}${p.people.map((q, i) => box(q.box, '#FFD54A', `第 ${i + 1} 個人`)).join('')}</svg><script>window.render=()=>{}</script>`);
    execFileSync('node', [join(KIT, 'frames-html.mjs'), join(tmp, 'look.html'), join(tmp, 'f'), '0'], { stdio: ['ignore', 'ignore', 'inherit'] });
    const out = `${resolve(photo).replace(/\.\w+$/, '')}.look.jpg`;
    writeFileSync(out, readFileSync(join(tmp, 'f', 't0.jpg')));
    console.log(`${p.people.length} 個人（由左到右編號）、讀得到的字：${p.texts.map((t) => t.text).join('、') || '沒有'}\n${relative(process.cwd(), out)}`);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** 分鏡 → 每一段的資料（給 photo.html 畫） */
async function prepare(file) {
  const spec = YAML.parse(readFileSync(file, 'utf8')) ?? {}, dir = dirname(file), shots = spec.shots ?? fail('分鏡沒有 shots');
  let props = null, words = [];
  if (shots.some((s) => s.span)) {
    if (!spec.project) fail('寫了 span 就要寫 project');
    const r = await fetch(`${API}/api/projects/${encodeURIComponent(spec.project)}/short-props`).catch(() => fail(`連不上 studio（${API}）：先開 studio/bin/studio-daemon`));
    if (!r.ok) fail(`studio 回應 ${r.status}`);
    props = await r.json();
    for (const g of props.captions?.pages ?? []) g.words.forEach((w, i) => words.push({ ...w, until: g.words[i + 1]?.start ?? g.end }));
  }
  const KEYS = ['id', 'photo', 'span', 'seconds', 'show', 'move', 'fit', 'window', 'beats'], list = shots.map((s, i) => {
    const bad = Object.keys(s).filter((k) => !KEYS.includes(k));
    if (!s.id || !s.photo) fail(`第 ${i + 1} 段要寫 id 和 photo`);
    if (bad.length) fail(`${s.id} 的「${bad.join('、')}」不認得，可用：${KEYS.join('、')}`);
    if (s.move && !['push', 'pull', 'pan'].includes(s.move)) fail(`${s.id} 的 move 只能是 push、pull、pan`);
    const beats = (s.beats ?? []).map((b) => ({ ...b, light: b.light === undefined ? undefined : [].concat(b.light) }));
    let tm = timing({ ...s, beats: beats.length ? beats : [{ at: 0 }] }, s.span ? words : [], props?.fps ?? 30);
    if (s.span) tm = snapCuts(tm, props.video?.segments ?? [], props.fps);
    return { ...s, photo: resolve(dir, s.photo), show: s.show === undefined ? [] : typeof s.show[0] === 'number' ? [s.show] : [].concat(s.show), light: [...new Set(beats.flatMap((b) => b.light ?? []))], tm };
  });
  const out = [];
  for (const photo of new Set(list.map((s) => s.photo))) {
    const p = look(photo, join(dir, 'work', 'photo')), names = Object.entries(spec.people ?? {}).find(([k]) => resolve(dir, k) === photo)?.[1] ?? [];
    if (names.length > p.people.length) fail(`${basename(photo)} 只認出 ${p.people.length} 個人，people 卻寫了 ${names.length} 個。用 look 看編號`);
    p.people.forEach((q, i) => { q.name = names[i] ?? null; });
    const mine = list.filter((s) => s.photo === photo), ratio = p.width / p.height;
    planPhoto(p, mine).forEach((plan, i) => {
      const s = mine[i], w = plan.to, beats = s.tm.beats.filter((b) => b.light || b.snap).map((b) => ({ t: b.t, snap: b.snap === true, ...(b.light && { light: b.light.includes('all') ? 'all' : b.light.map((n) => p.people.findIndex((q) => q.name === n)) }) }));
      // 名牌放在頭上面一點（studio 的 label 字卡 pos 用）
      const labels = Object.fromEntries(p.people.filter((q) => q.name).map((q) => { const [x, y] = onScreen(w, ratio, q.head); return [q.name, [Math.round(x * 1e4) / 1e4, Math.round((y - 62 / 1920) * 1e4) / 1e4]]; }).filter(([, v]) => v[0] > 0.03 && v[0] < 0.97 && v[1] > 0.05));
      const heads = p.people.filter((q) => q.name).map((q) => onScreen(w, ratio, q.head)), top = heads.length ? Math.min(...heads.map((h) => h[1])) * 1920 - 80 : 460, frame = [70, Math.max(300, top), 940, 0];
      frame[3] = Math.min(1290, frame[1] + 800) - frame[1];
      out.push({ s, plan, photo: p, labels, data: { photo: pathToFileURL(join(p.dir, 'photo.jpg')).href, masks: p.people.map((_, k) => pathToFileURL(join(p.dir, `p${k + 1}.png`)).href), seconds: s.tm.seconds, from: plan.from, to: plan.to, move: plan.move, whole: wholeAt(ratio), beats, dim: DIM, frame } });
    });
  }
  return out.sort((a, b) => list.indexOf(a.s) - list.indexOf(b.s));
}

async function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--'))), [cmd, ...rest] = argv.filter((a) => !a.startsWith('--'));
  if (!cmd) { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).slice(1, 5).map((l) => l.slice(3)).join('\n')); process.exit(1); }
  if (cmd === 'look') return lookSheet(rest[0] ?? fail('要給照片'));
  const file = resolve(cmd), base = file.replace(/\.ya?ml$/, ''), all = await prepare(file), todo = rest.length ? all.filter((x) => rest.includes(x.s.id)) : all, tmp = mkdtempSync(join(tmpdir(), 'photo-'));
  if (rest.length && todo.length !== rest.length) fail(`沒有這一段：${rest.filter((r) => !all.some((x) => x.s.id === r)).join('、')}`);
  try {
    const html = readFileSync(join(KIT, 'photo', 'photo.html'), 'utf8'), frames = [], wait = [];
    for (const { s, plan, labels, data } of todo) {
      const page = join(tmp, `${s.id}.html`), MOVE = { push: '推近', pull: '拉遠', pan: '平移', still: '停住' };
      writeFileSync(page, html.replace('__DATA__', () => JSON.stringify(data).replaceAll('<', '\\u003c')));
      console.log(`${s.id}｜${basename(s.photo)}｜${data.seconds.toFixed(2)} 秒｜${plan.to.whole ? '整張' : `裁寬 ${Math.round(plan.to.w * 100)}%`}、${MOVE[plan.move]}${Object.keys(labels).length ? `｜名牌位置 ${Object.entries(labels).map(([n, v]) => `${n} (${v.join(', ')})`).join('、')}` : ''}`);
      for (const w of plan.warn) console.log(`  ⚠ ${w}`);
      if (flags.has('--frames')) {
        const times = [0.15, data.seconds / 2, data.seconds - 0.1].map((t) => String(Number(t.toFixed(2)))), dir = join(tmp, s.id);
        wait.push(run('node', [join(KIT, 'frames-html.mjs'), page, dir, ...times]));
        frames.push(...times.map((t) => join(dir, `t${t}.jpg`)));
        continue;
      }
      let v = 1; while (existsSync(`${base}-${s.id}-v${v}.mp4`)) v++;
      const out = `${base}-${s.id}-v${v}.mp4`;
      execFileSync('node', [join(KIT, 'render-html.mjs'), page, String(data.seconds), out], { stdio: ['ignore', 'ignore', 'inherit'] });
      const at = (t) => Math.round((t + s.tm.start) * 100) / 100;
      writeFileSync(`${out}.photo.json`, JSON.stringify({ shot: s.id, photo: relative(dirname(out), s.photo), ratio: Math.round((data.whole.w / data.whole.h) * 1e4) / 1e4, from: plan.from, to: plan.to, strangers: plan.strangers, labels, cues: data.beats.filter((b) => b.snap).map((b) => ({ t: at(b.t), role: 'shutter' })), warn: plan.warn }, null, 1));
      console.log(`  → ${relative(process.cwd(), out)}${s.span ? `；放進 studio：media_import → items_edit 放 B-roll 軌（at: ${s.span[0]}${Math.round((s.tm.shift ?? 0) * 1000) ? `、offset_ms: ${Math.round(s.tm.shift * 1000)}` : ''}、duration_ms: ${Math.round(data.seconds * 1000)}）` : ''}`);
    }
    await Promise.all(wait);
    if (frames.length) {
      const n = frames.length, cols = Math.min(6, n), f = frames.map((_, i) => `[${i}]scale=300:534[s${i}]`).join(';');
      execFileSync('ffmpeg', ['-v', 'error', '-y', ...frames.flatMap((x) => ['-i', x]), '-filter_complex', `${f};${frames.map((_, i) => `[s${i}]`).join('')}xstack=inputs=${n}:layout=${frames.map((_, i) => `${(i % cols) * 300}_${Math.floor(i / cols) * 534}`).join('|')}:fill=black[o]`, '-map', '[o]', '-frames:v', '1', '-update', '1', '-q:v', '3', `${base}.sheet.jpg`]);
      console.log(`每段三格：${relative(process.cwd(), `${base}.sheet.jpg`)}`);
    }
    if (todo.some((x) => x.plan.warn.length)) console.log(`有提醒的段落要先處理，或告訴使用者（重疊的標準是低於 ${LIMIT.overlap * 100}%）`);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).catch((e) => { console.log(`✗ ${e.message}`); process.exit(1); });
