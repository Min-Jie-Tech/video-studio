// 真人出鏡的提詞示意影片（2026-11-23 起，每份真人稿都要做；DESIGN.md 14.6）。
// 沒有聲音，1920×1200（MacBook 16:10）全螢幕播：中間 x 700–1220 是手機擋住的死區（稿子 dead_zone 可改），左區示意人物做完整的動作、手勢、表情，右區大字台詞、下一句、進度條。
// 用法：node kit/render-cue.mjs <稿子.cue.json> <輸出.mp4>
//   稿子格式：{ title, chars_per_second, pause_s, lines: [{ text, action, hand, face, gesture }] }（hand：手掌、手指怎麼擺，每句都要寫）（例：reports/真人版測試稿.cue.json）
//   gesture、face 的可用值寫在 kit/cue/cue.html 開頭。
import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { launch } from './cdp.mjs';

const [cuePath, out] = process.argv.slice(2);
if (!cuePath || !out) {
  console.log('用法：node kit/render-cue.mjs <稿子.cue.json> <輸出.mp4>');
  process.exit(1);
}
const here = dirname(fileURLToPath(import.meta.url));
const cue = JSON.parse(readFileSync(cuePath, 'utf8'));
const tpl = readFileSync(join(here, 'cue', 'cue.html'), 'utf8');
// 暫存頁放在 kit/cue/ 底下，../motion/ 的相對路徑才找得到
const tmp = join(here, 'cue', `.render-${process.pid}.html`);
writeFileSync(tmp, tpl.replace('<script src="../motion/tokens.js"></script>', `<script>window.CUE = ${JSON.stringify(cue)};</script>\n<script src="../motion/tokens.js"></script>`));
try {
  const p = await launch({ width: 400, height: 300 });
  await p.goto(`file://${tmp}`, 800);
  const total = await p.evaluate('window.CUE_TOTAL');
  p.close();
  execFileSync('node', [join(here, 'render-html.mjs'), tmp, String(Math.ceil(total * 10) / 10), resolve(out)], { stdio: 'inherit' });
  console.log(`提詞影片 ${total.toFixed(1)} 秒：${out}`);
} finally {
  rmSync(tmp, { force: true });
}
