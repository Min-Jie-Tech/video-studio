// 情境模型 → 示意動畫（2026-12-24，DESIGN.md 14.15）：模型（零件怎麼連）＋分鏡（講到哪個字時發生什麼事）＋品牌，算成一段可以當 B-roll 的影片。
// 用法：
//   node kit/render-scene.mjs <分鏡.yaml> --frames     先看：每一拍一格，排成 <分鏡>.sheet.jpg，列出推演結果和版面問題（幾秒鐘）
//   node kit/render-scene.mjs <分鏡.yaml>              算影片：<分鏡>-v1.mp4（已經有就 -v2…，studio 用檔名認素材）＋ .events.json（音效）
//   node kit/render-scene.mjs check <模型 id 或檔案>    檢查模型，並把每個零件堵住、漏掉時會怎樣列出來
//   node kit/render-scene.mjs suggest <studio 專案 id>  逐字稿有沒有講到現成模型的東西
//   node kit/render-scene.mjs models                   列出現成的模型
// 分鏡.yaml：
//   model: bath-drain                 模型 id；先找 models/（自己的），再找 kit/scene/models/（範例）
//   project: <studio 專案 id>          時間、字幕位置、品牌都從這裡來
//   span: [W00256, W00310]            這段動畫蓋住哪幾個字（或 seconds: 8，不接專案、自己算秒數）
//                                     或 voice: ../voice/timing.json（AI 配音的片，還沒進 studio；from、to 是第幾句）
//   person: left                      講話的人站哪邊（left、center、right；主軌有人就自動放，false 不放）
//   beats:                            at 是講到的字（在 span 裡依序往後找）、字的 ID，或從動畫開頭算的秒數
//     - { at: 如果只有, fault: { trap: { block: hair } }, look: all }
//     - { at: 存水彎, say: trap }
//   一拍可以寫：fault 出事、fix 修好（或 all）、use 正在用（會流水）、look 鏡頭看哪裡（零件、清單或 all）、say 標籤指哪個零件（text 換字）、
//   go 帶路的主角走過去、check 沒事的打勾、marks: false 不要記號、already 一開場就是這樣（只有第一拍）、keep 標籤留到最後、pos [x, y] 標籤位置（畫面比例）、zoom 最多推近幾倍
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const KIT = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.STUDIO_ROOT ?? join(KIT, '..');
const YAML = createRequire(join(KIT, '..', 'studio', 'package.json'))('yaml');
createRequire(import.meta.url)('./scene/solve.js');
const S = globalThis.SCENE;
const readYaml = (f) => YAML.parse(readFileSync(f, 'utf8')) ?? {};
const fail = (msg) => { throw new Error(msg); };

export const FINISH = ['flat', 'paper', 'blueprint'];
export const MOTION = ['liquid', 'snap', 'grow', 'heavy'];
const hash = (s) => [...String(s)].reduce((h, ch) => (h * 31 + ch.codePointAt(0)) % 9973, 7);

// ── 模型 ──
const MODEL_DIRS = () => [join(ROOT, 'models'), join(KIT, 'scene', 'models')];
export function listModels() {
  const out = new Map();
  for (const d of MODEL_DIRS()) if (existsSync(d)) for (const f of readdirSync(d).filter((x) => /\.ya?ml$/.test(x))) { const m = readYaml(join(d, f)), id = m.id ?? f.replace(/\.ya?ml$/, ''); if (!out.has(id)) out.set(id, { id, name: m.name ?? id, say: m.say ?? [], file: join(d, f), mine: d === MODEL_DIRS()[0] }); }
  return [...out.values()];
}
export function loadModel(ref) {
  const file = existsSync(ref) && /\.ya?ml$/.test(ref) ? ref : listModels().find((m) => m.id === ref)?.file;
  if (!file) fail(`找不到模型「${ref}」。現成的：${listModels().map((m) => m.id).join('、') || '（沒有）'}`);
  return { file, raw: readYaml(file) };
}
/** 模型本身寫錯的地方（分鏡開始之前就擋下來） */
export function modelProblems(raw, art = readYaml(join(KIT, 'scene', 'art.yaml'))) {
  const m = S.build(raw, art), bad = [...m.bad];
  for (const p of Object.values(m.parts)) if (p.art && !raw.art?.[p.art] && !art[p.art]) bad.push(`parts.${p.id} 的 art「${p.art}」沒有這張圖：在模型檔的 art: 畫，或用圖庫的 ${Object.keys(art).join('、')}`);
  for (const [id, a] of Object.entries(raw.art ?? {})) {
    if (!Array.isArray(a.box) || a.box.length !== 4) bad.push(`art.${id} 沒寫 box: [左, 上, 右, 下]`);
    if (!a.draw?.length) bad.push(`art.${id} 沒有 draw`);
    for (const [i, d] of (a.draw ?? []).entries()) { if (!d.path && !d.rect && !d.circle) bad.push(`art.${id} 第 ${i + 1} 筆沒寫 path、rect 或 circle`); if (!d.fill && !d.stroke) bad.push(`art.${id} 第 ${i + 1} 筆沒寫 fill 或 stroke`); }
  }
  for (const r of m.rules) { if (!r.why) bad.push(`規則 ${JSON.stringify(r.when)} → ${JSON.stringify(r.then)} 沒寫 why（為什麼）`); if (!['said', 'known', 'claude'].includes(r.src)) bad.push(`規則「${r.why ?? JSON.stringify(r.then)}」沒寫 src：said（他自己講的）、known（查證過）、claude（補的）`); }
  if (!raw.say?.length) bad.push('沒寫 say：逐字稿講到哪些字時會想到這個模型');
  return bad;
}

// ── 品牌：色票來自風格包；材質、動法、主角寫在風格包的 scene:，沒寫就照品牌名固定挑一種（同一個品牌每次一樣，不同品牌不一樣）──
export function lookFor(packId, extra = {}) {
  const base = readYaml(join(ROOT, 'brand', 'style.yaml')), pf = packId && join(ROOT, 'packs', packId, 'pack.yaml');
  const pack = pf && existsSync(pf) ? readYaml(pf) : {};
  const name = pack.brand_kit?.name ?? base.brand_kit?.name ?? 'OneClick';
  const own = pack.scene ?? (name === base.brand_kit?.name ? base.scene : null) ?? {};
  const h = hash(name), look = { finish: FINISH[h % FINISH.length], motion: MOTION[Math.floor(h / 7) % MOTION.length], tone: 'dark', ...own, ...extra };
  if (!FINISH.includes(look.finish)) fail(`scene.finish「${look.finish}」不認得，可用：${FINISH.join('、')}`);
  if (!MOTION.includes(look.motion)) fail(`scene.motion「${look.motion}」不認得，可用：${MOTION.join('、')}`);
  return { ...look, brand: name, colors: { ...base.brand_kit?.colors, ...pack.brand_kit?.colors, ...own.colors, ...extra.colors } };
}
const packOf = (project) => {
  const lock = project && join(ROOT, 'projects', project, 'pack.lock.json');
  if (lock && existsSync(lock)) return JSON.parse(readFileSync(lock, 'utf8')).pack;
  const local = join(ROOT, 'brand', 'local.yaml');
  return existsSync(local) ? readYaml(local).default_pack : 'oneclick-bright';
};

// ── 時間：從 studio 拿每個字在成片的第幾格 ──
const API = process.env.STUDIO_URL ?? 'http://127.0.0.1:7788';
async function api(path) {
  let r;
  try { r = await fetch(`${API}${path}`); } catch { fail(`連不上 studio（${API}）：先開 studio/bin/studio-daemon`); }
  if (!r.ok) fail(`studio 回應 ${r.status}：${path}`);
  return r.json();
}
/** 分鏡的 at（字、字的 ID、秒數）→ 從動畫開頭算的秒數；words = [{ id, text, start, end }]（成片的格） */
export function timing(spec, words, fps) {
  const beats = spec.beats ?? [];
  if (!beats.length) fail('分鏡沒有 beats');
  if (!spec.span && !words.length) {
    if (!spec.seconds) fail('分鏡要寫 span（蓋住哪幾個字）、voice（配音的 timing.json）或 seconds');
    for (const [k, b] of beats.entries()) if (b.at !== undefined && typeof b.at !== 'number') fail(`第 ${k + 1} 拍的 at「${b.at}」是字，但這份分鏡沒有逐字稿：改寫秒數，或加 span、voice`);
    return { start: 0, seconds: spec.seconds, words: [], beats: beats.map((b) => ({ ...b, t: b.at ?? 0 })) };
  }
  if (!spec.span) spec = { ...spec, span: [words[0].id, words[words.length - 1].id] };
  const i0 = words.findIndex((w) => w.id === spec.span[0]), i1 = words.findIndex((w) => w.id === spec.span[1]);
  if (i0 < 0 || i1 < 0) fail(`span 的 ${i0 < 0 ? spec.span[0] : spec.span[1]} 不在成片裡（可能剪掉或藏起來了）`);
  if (i1 < i0) fail('span 的順序反了');
  const W = words.slice(i0, i1 + 1), start = W[0].start, text = W.map((w) => w.text).join('');
  const owner = W.flatMap((w, i) => [...w.text].map(() => i));
  let from = 0;
  const out = beats.map((b, k) => {
    if (typeof b.at === 'number' || b.at === undefined) return { ...b, t: b.at ?? 0 };
    const byId = W.findIndex((w) => w.id === b.at);
    if (byId >= 0) { from = owner.indexOf(byId); return { ...b, t: (W[byId].start - start) / fps }; }
    const q = String(b.at).replace(/\s/g, ''), hit = [...text].join('').indexOf(q, from);
    if (hit < 0) fail(`第 ${k + 1} 拍的 at「${b.at}」在這段話裡找不到（要照逐字稿的字，順序往後）：${text}`);
    from = [...text.slice(0, hit)].length;
    const w = W[owner[from]]; from += 1;
    return { ...b, t: (w.start - start) / fps };
  });
  for (let k = 1; k < out.length; k++) if (out[k].t < out[k - 1].t) fail(`第 ${k + 1} 拍比前一拍早`);
  return { start: start / fps, seconds: (W[W.length - 1].until - start) / fps, words: W, beats: out };
}

/** 頭尾離主軌的剪接點很近（0.25 秒內）就貼齊：不然進出場會閃一兩格別的鏡頭 */
export function snapCuts(tm, segments, fps, near = 0.25) {
  const cuts = [...new Set(segments.flatMap((s) => [s.from, s.from + s.duration]))].map((f) => f / fps);
  const to = (t) => cuts.filter((c) => Math.abs(c - t) <= near).sort((a, b) => Math.abs(a - t) - Math.abs(b - t))[0] ?? t;
  const start = to(tm.start), end = to(tm.start + tm.seconds), d = tm.start - start;
  if (end - start < 1) return tm;
  return { ...tm, start, seconds: end - start, shift: start - tm.start, beats: tm.beats.map((b, i) => ({ ...b, t: typeof b.at === 'number' || b.at === undefined ? b.t : !i && b.t + d < near ? 0 : Math.max(0, b.t + d) })) };
}

export function beatProblems(m, beats, raw, art = {}) {
  const bad = [], KEYS = ['at', 't', 'fault', 'fix', 'use', 'look', 'say', 'text', 'go', 'from', 'over', 'check', 'marks', 'already', 'keep', 'hush', 'pos', 'zoom', 'px', 'fly', 'flyText', 'alert', 'note', 'tool'];
  beats.forEach((b, i) => {
    const who = `第 ${i + 1} 拍`;
    for (const k of Object.keys(b)) if (!KEYS.includes(k)) bad.push(`${who}的「${k}」不認得，可用：${KEYS.filter((x) => x !== 't').join('、')}`);
    if (b.tool) {
      if (!m.parts[b.tool.at]) bad.push(`${who}的 tool.at「${b.tool.at}」不是模型裡的零件`);
      if (raw && !raw.art?.[b.tool.art] && !art[b.tool.art]) bad.push(`${who}的 tool.art「${b.tool.art}」沒有這張圖：畫在模型的 art 裡（往右畫，tip 是出口）`);
      for (const k of Object.keys(b.tool)) if (!['art', 'at', 'side', 'gap', 'dy', 'tilt', 'scale', 'blow'].includes(k)) bad.push(`${who}的 tool 有不認得的「${k}」`);
    }
    if (b.over !== undefined && !(b.over > 0)) bad.push(`${who}的 over 要寫秒數`);
    const ref = (v, k) => { for (const id of [].concat(v ?? [])) if (id !== 'all' && !m.any(id)) bad.push(`${who}的 ${k}「${id}」不在模型裡：${[...Object.keys(m.parts), ...Object.keys(m.links)].join('、')}`); };
    ref(b.look, 'look'); ref(b.say, 'say'); ref(b.go, 'go'); ref(b.from, 'from'); ref(b.use, 'use'); ref(b.fix, 'fix'); ref(Object.keys(b.fault ?? {}), 'fault');
    for (const [id, f] of Object.entries(b.fault ?? {})) for (const s of typeof f === 'string' ? [f] : Array.isArray(f) ? f : Object.keys(f)) if (!S.STATES[s]) bad.push(`${who}的狀態「${s}」不認得，可用：${Object.keys(S.STATES).join('、')}`); else if (id && S.nameOf(m, id) === id && b.say === id && !b.text) bad.push(`${who}要標「${id}」，但它沒有名字：在模型補 name 或這一拍寫 text`);
  });
  if (raw?.name === undefined) bad.push('模型沒寫 name');
  return bad;
}
/** 音效：離太近的只留重要的（brand/motion.yaml 的 sfx_density） */
export function thinSfx(events, gap = 1.5) {
  const RANK = { whoosh: 0, impact: 0, notify: 1, pop: 2, swipe: 3 }, kept = [];
  for (const e of [...events].sort((a, b) => (RANK[a.role] ?? 4) - (RANK[b.role] ?? 4) || a.t - b.t)) if (kept.every((k) => Math.abs(k.t - e.t) >= gap - 1e-6)) kept.push(e);
  return kept.sort((a, b) => a.t - b.t).map((e) => ({ t: Math.round(e.t * 100) / 100, role: e.role }));
}

async function prepare(file, frames) {
  const spec = readYaml(file), { raw } = loadModel(spec.model), art = readYaml(join(KIT, 'scene', 'art.yaml'));
  const problems = modelProblems(raw, art);
  if (problems.length) fail(`模型要先修：\n  - ${problems.join('\n  - ')}`);
  let props = null, words = [], fps = 30;
  if (spec.span) {
    if (!spec.project) fail('寫了 span 就要寫 project');
    props = await api(`/api/projects/${encodeURIComponent(spec.project)}/short-props`); fps = props.fps;
    for (const pg of props.captions?.pages ?? []) pg.words.forEach((w, i) => words.push({ ...w, until: pg.words[i + 1]?.start ?? pg.end }));
    if (!words.length) fail('這個專案沒有字幕，拿不到每個字的時間（字幕先不要關）');
  }
  // AI 配音的片（還沒進 studio）：voice/timing.json 的每句 { text, start, dur }，字的時間平均分
  let lines = null;
  if (spec.voice || spec.lines) {
    lines = spec.lines ?? JSON.parse(readFileSync(resolve(dirname(file), spec.voice), 'utf8'));
    if (spec.from !== undefined) lines = lines.slice(spec.from - 1, spec.to ?? lines.length);
    fps = 30;
    lines.forEach((l, i) => { const cs = [...l.text.replace(/[，。！？、：；「」…\s]/g, '')], a = l.start * fps, b = (lines[i + 1]?.start ?? l.start + l.dur) * fps; cs.forEach((ch, k) => words.push({ id: `L${i + 1}.${k + 1}`, text: ch, start: a + (l.dur * fps * k) / cs.length, end: a + (l.dur * fps * (k + 1)) / cs.length, until: k === cs.length - 1 ? b : a + (l.dur * fps * (k + 1)) / cs.length })); });
  }
  const tm = props?.video?.segments ? snapCuts(timing(spec, words, fps), props.video.segments, fps) : timing(spec, words, fps), m = S.build(raw, art), wrong = beatProblems(m, tm.beats, raw, art);
  if (wrong.length) fail(`分鏡要先修：\n  - ${wrong.join('\n  - ')}`);
  const width = props?.width ?? spec.size?.[0] ?? 1080, height = props?.height ?? spec.size?.[1] ?? 1920;
  let captions = null;
  if (props) {
    const cap = props.captions, k = props.look, bold = cap.style === 'bold', margin = Math.max(k.safeLeft, k.safeRight) * width;
    captions = {
      y: k.positionY, size: k.size * (cap.scale ?? 1) * (bold ? 1.35 : 1), width: (width - margin * 2) * 0.94,
      pages: cap.pages.map((p) => ({ from: p.start / fps - tm.start, to: p.end / fps - tm.start, text: p.words.map((w, i) => (i && /[A-Za-z0-9]$/.test(p.words[i - 1].text) && /^[A-Za-z0-9]/.test(w.text) ? ' ' : '') + w.text).join('') })).filter((p) => p.to > 0 && p.from < tm.seconds),
    };
  }
  if (lines) captions = { y: spec.caption_y ?? 0.76, size: 96, width: width * 0.8, pages: lines.map((l, i) => ({ from: l.start - tm.start, to: (lines[i + 1]?.start ?? l.start + l.dur) - tm.start, text: l.text.replace(/[，。！？]/g, '') })) };
  const look = lookFor(spec.pack ?? packOf(spec.project), spec.look);
  // 真人口播：講話的人去背、融進動畫一起出現（使用者 2026-12-24：不要整個畫面只有動畫）。主軌上沒有人（螢幕錄影、整支動畫）就自動不放
  let person = null;
  if (props && spec.person !== false && !props.frame) {
    const o = typeof spec.person === 'object' ? spec.person : { side: spec.person ?? 'left' }, SIDES = ['left', 'center', 'right'];
    if (!SIDES.includes(o.side ?? 'left')) fail(`person「${o.side}」不認得，可用：${SIDES.join('、')}，或 false 不放人`);
    const { cutPerson } = await import('./person.mjs'), first = Math.round(tm.start * fps), count = Math.round(tm.seconds * fps);
    const got = await cutPerson({ api: API, props, first, count, work: join(dirname(file), 'work'), need: frames && sheetTimes(tm).map((t) => Math.round(t * fps)), log: console.log });
    if (got) person = { ...got, ...o, dir: pathToFileURL(got.dir).href, mask: pathToFileURL(got.mask).href, framing: props.framing ?? [], anchorY: props.effectLook?.anchorY ?? 0.35 };
  }
  return { spec, tm, fps, look, data: { fps, start: tm.start, person, width, height, seconds: tm.seconds, model: raw, art, beats: tm.beats, look, captions, safe: props?.safeZone ?? null } };
}
const sheetTimes = (tm) => tm.beats.map((b, i) => Math.min(Math.max(b.t, (tm.beats[i + 1]?.t ?? tm.seconds) - 0.2), tm.seconds - 0.45 > b.t ? tm.seconds - 0.45 : tm.seconds));
function writePage(dir, data) {
  const u = (p) => pathToFileURL(join(KIT, p)).href, page = join(dir, 'scene.html');
  writeFileSync(page, `<!doctype html><meta charset="utf-8"><meta name="size" content="${data.width}x${data.height}"><style>@font-face{font-family:'SC Noto';src:url('${u('../studio/remotion-public/fonts/NotoSansTC-Black.ttf')}')}body{margin:0;background:#000}canvas{display:block}</style><canvas></canvas><script>window.SCENE_DATA=${JSON.stringify(data).replace(/</g, '\\u003c')}</script><script src="${u('scene/solve.js')}"></script><script src="${u('scene/draw.js')}"></script>`);
  return page;
}
async function inspect(page, data) {
  const { launch } = await import('./cdp.mjs'), p = await launch({ width: data.width, height: data.height });
  try { await p.goto(pathToFileURL(page).href, 600); return await p.evaluate('sceneReport()'); } finally { p.close(); }
}
function printStory(rep, tm) {
  console.log('推演（對照他講的是不是這樣）：');
  for (const [i, s] of rep.story.entries()) if (!i || s.text !== rep.story[i - 1].text) console.log(`  ${s.t.toFixed(1)} 秒「${tm.beats[i].at ?? ''}」 ${s.text}`);
  const added = new Map(rep.story.flatMap((s) => s.chain).filter((x) => x.rule && x.src === 'claude').map((x) => [x.why, x]));
  if (added.size) { console.log('⚠ 這幾點他沒講過，是 Claude 補的，交片時要請他看一下對不對：'); for (const w of added.keys()) console.log(`  - ${w}`); }
  for (const x of rep.issues) console.log(`✗ 版面：${x}`);
  return [...added.keys()];
}

/** 只要一張圖（首圖用）：分鏡 → 可以 render(t) 的網頁，和版面問題 */
export async function scenePage(file, dir) {
  const { data } = await prepare(resolve(file), true), page = writePage(dir, data);
  return { page, width: data.width, height: data.height, issues: (await inspect(page, data)).issues };
}

async function main(argv) {
  const flags = new Set(argv.filter((a) => a.startsWith('--'))), [cmd, arg] = argv.filter((a) => !a.startsWith('--'));
  if (!cmd) { console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\n').filter((l) => l.startsWith('//')).slice(1, 8).map((l) => l.slice(3)).join('\n')); process.exit(1); }
  if (cmd === 'models') { for (const m of listModels()) console.log(`${m.id}（${m.name}${m.mine ? '，自己的' : '，範例'}）：${m.say.join('、')}`); return; }
  if (cmd === 'check') {
    const { file, raw } = loadModel(arg), bad = modelProblems(raw);
    if (bad.length) fail(`${relative(ROOT, file)} 要修：\n  - ${bad.join('\n  - ')}`);
    const m = S.build(raw, readYaml(join(KIT, 'scene', 'art.yaml')));
    console.log(`✓ ${raw.name}：${Object.values(m.parts).filter((p) => p.art).length} 個零件、${Object.keys(m.links).length} 條線、${m.rules.length} 條規則`);
    for (const q of [...Object.values(m.parts).filter((p) => p.art), ...Object.values(m.links).filter((l) => l.name)]) for (const s of new Set(['block', 'leak', 'dirty', 'off', 'overload', ...m.rules.flatMap((r) => (r.when[q.id] ? [String(r.when[q.id]).split('@')[0]] : [])).filter((s) => !['overflow', 'gurgle', 'starved', 'pile'].includes(s))])) { const text = S.explain(m, S.solve(m, { [q.id]: s })); if (text.includes('→')) console.log(`  ${text}`); }
    return;
  }
  if (cmd === 'suggest') {
    const props = await api(`/api/projects/${encodeURIComponent(arg)}/short-props`), words = (props.captions?.pages ?? []).flatMap((p) => p.words), text = words.map((w) => w.text).join(''), at = words.flatMap((w) => [...w.text].map(() => w));
    const hits = listModels().map((m) => ({ m, hit: m.say.filter((s) => text.includes(s)) })).filter((x) => x.hit.length >= 2).sort((a, b) => b.hit.length - a.hit.length);
    if (!hits.length) return console.log('沒有現成的模型對得上這支片。片子有講「怎麼運作、為什麼會這樣」才考慮做新模型；沒有就照一般方式剪，不用硬塞。');
    for (const { m, hit } of hits) console.log(`${m.id}（${m.name}${m.mine ? '，自己的' : '，範例'}）講到：${hit.map((s) => { const w = at[[...text.slice(0, text.indexOf(s))].length]; return `${s} ${w.id}（${(w.start / props.fps).toFixed(1)} 秒）`; }).join('、')}`);
    return;
  }
  const file = resolve(cmd); if (!existsSync(file)) fail(`找不到 ${cmd}`);
  const { tm, look, data, spec } = await prepare(file, flags.has('--frames')), base = file.replace(/\.ya?ml$/, ''), tmp = mkdtempSync(join(tmpdir(), 'scene-'));
  try {
    const page = writePage(tmp, flags.has('--frames') || flags.has('--captions') ? { ...data, showCaptions: true, stamp: flags.has('--frames') } : data), rep = await inspect(page, data);
    console.log(`${data.model.name}｜${tm.seconds.toFixed(2)} 秒｜${look.brand}：材質 ${look.finish}、動法 ${look.motion}${look.guide ? '、有自己的主角' : ''}${data.person ? '、講話的人一起出現' : ''}`);
    const added = printStory(rep, tm);
    if (flags.has('--frames')) {
      const times = sheetTimes(tm).map((t) => t.toFixed(3)), dir = join(tmp, 'f');
      execFileSync('node', [join(KIT, 'frames-html.mjs'), page, dir, ...times], { stdio: ['ignore', 'ignore', 'inherit'] });
      const cols = Math.min(5, times.length), args = times.flatMap((t) => ['-i', join(dir, `t${Number(t)}.jpg`)].map((x) => (x.endsWith('.jpg') && !existsSync(x) ? join(dir, `t${t}.jpg`) : x)));
      const n = times.length, cell = 400, ch = Math.round((cell * data.height) / data.width), f = times.map((_, i) => `[${i}]scale=${cell}:${ch}[s${i}]`).join(';'), pos = times.map((_, i) => `${(i % cols) * cell}_${Math.floor(i / cols) * ch}`).join('|');
      execFileSync('ffmpeg', ['-v', 'error', '-y', ...args, '-filter_complex', n > 1 ? `${f};${times.map((_, i) => `[s${i}]`).join('')}xstack=inputs=${n}:layout=${pos}:fill=black[o]` : `[0]scale=${cell}:${ch}[o]`, '-map', '[o]', '-frames:v', '1', '-q:v', '3', `${base}.sheet.jpg`]);
      console.log(`每一拍一格（含字幕位置）：${relative(process.cwd(), `${base}.sheet.jpg`)}`);
      if (rep.issues.length) process.exitCode = 1;
      return;
    }
    let v = 1; while (existsSync(`${base}-v${v}.mp4`)) v++;
    const out = `${base}-v${v}.mp4`;
    execFileSync('node', [join(KIT, 'render-html.mjs'), page, String(tm.seconds), out], { stdio: 'inherit' });
    const gap = readYaml(join(KIT, '..', 'brand', 'motion.yaml')).sfx_density?.accent_min_gap_s ?? 1.5, sfx = thinSfx(rep.events, gap);
    const cues = sfx.map((e) => ({ t: Math.round((e.t + tm.start) * 100) / 100, role: e.role }));
    writeFileSync(`${out}.events.json`, JSON.stringify({ model: data.model.id, project: spec.project ?? null, start: tm.start, seconds: tm.seconds, sfx, cues, added, story: rep.story.map(({ t, text }) => ({ t, text })) }, null, 1));
    if (spec.span) console.log(`放進 studio：media_import ${basename(out)} → items_edit 放 B-roll 軌（at: ${spec.span[0]}${Math.round((tm.shift ?? 0) * 1000) ? `、offset_ms: ${Math.round(tm.shift * 1000)}` : ''}、duration_ms: ${Math.round(tm.seconds * 1000)}）→ sfx_auto 帶 cues：${JSON.stringify(cues)}\n剪輯改了這段的時間就要重算。`);
    if (rep.issues.length) process.exitCode = 1;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).catch((e) => { console.log(`✗ ${e.message}`); process.exit(1); });
