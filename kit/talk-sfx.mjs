// 真人片自動配音效（2026-11-27）：把 kit/render-talk.mjs 輸出的音效事件表（<成片>.events.json）套到 studio 的成片專案。
// 用法：node kit/talk-sfx.mjs <單集資料夾> <studio 專案 id> [--apply]
//   不加 --apply：只列計畫（照用途從品牌音效包挑哪個音、音量），不改專案
//   --apply：真的放上去（studio 的 sfx_auto，同一格已經有音效的會跳過）
// 單集資料夾裡要有 talk.json（讀它的 out，預設 publish/talk.mp4）。studio 服務要開著（http://localhost:7788）。
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

const [epArg, project] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const apply = process.argv.includes('--apply');
if (!epArg || !project) {
  console.log('用法：node kit/talk-sfx.mjs <單集資料夾> <studio 專案 id> [--apply]');
  process.exit(1);
}
const ep = resolve(epArg);
const spec = JSON.parse(readFileSync(join(ep, 'talk.json'), 'utf8'));
const evPath = join(ep, `${spec.out ?? 'publish/talk.mp4'}.events.json`);
if (!existsSync(evPath)) {
  console.log(`✗ 找不到音效事件表 ${evPath}：先跑 node kit/render-talk.mjs ${epArg}/talk.json`);
  process.exit(1);
}
const { sfx } = JSON.parse(readFileSync(evPath, 'utf8'));
const base = process.env.STUDIO_URL ?? 'http://127.0.0.1:7788';
const r = await fetch(`${base}/api/projects/${encodeURIComponent(project)}/sfx-auto`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-studio': '1' },
  body: JSON.stringify({ dryRun: !apply, kinds: ['cue'], cues: sfx, by: 'claude' }),
});
const out = await r.json();
if (!r.ok) {
  console.log(`✗ ${out.error ?? r.status}`);
  process.exit(1);
}
console.log(out.summary);
if (!apply) console.log('\n這是計畫，沒有改專案。確定要放就加 --apply 再跑一次。');
