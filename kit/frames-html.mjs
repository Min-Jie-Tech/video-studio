// 抽幾格看：把 HTML 動畫頁在指定秒數的畫面存成圖（不用算整支片）。頁面要有 window.render(t)，同 render-html.mjs。
// 用法：node kit/frames-html.mjs <頁面.html> <輸出資料夾> <秒數> [秒數...]
//   例：node kit/frames-html.mjs episodes/xxx/anim/anim.html /tmp/frames 1 5 12.5
// 輸出 <輸出資料夾>/t<秒數>.jpg；頁面的錯誤（console.error、例外）會印出來。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './cdp.mjs';

const [page, out, ...times] = process.argv.slice(2);
if (!page || !out || !times.length) {
  console.log('用法：node kit/frames-html.mjs <頁面.html> <輸出資料夾> <秒數> [秒數...]');
  process.exit(1);
}
mkdirSync(out, { recursive: true });
const url = pathToFileURL(resolve(page)).href;
const probe = await launch({ width: 400, height: 300 });
await probe.goto(url, 800);
const size = await probe.evaluate(`document.querySelector('meta[name=size]')?.content ?? ''`);
probe.close();
const [w, h] = /^\d+x\d+$/.test(size) ? size.split('x').map(Number) : [1080, 1920];
const p = await launch({ width: w, height: h });
try {
  await p.goto(url, 1000);
  for (const t of times) {
    const err = await p.evaluate(`Promise.resolve(render(${Number(t)}))
      .then(() => document.fonts.ready)
      .then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
      .then(() => '', (e) => String(e && e.stack || e))`);
    if (err) console.log(`t=${t} 出錯：${err}`);
    const r = await p.send('Page.captureScreenshot', { format: 'jpeg', quality: 90 });
    writeFileSync(join(out, `t${t}.jpg`), Buffer.from(r.result.data, 'base64'));
  }
  console.log(`${times.length} 格存在 ${out}`);
} finally {
  p.close();
}
