// 把一個 HTML 動畫頁逐格算成影片（用 studio 的 headless Chrome，不另外下載東西）。
// 頁面要提供 window.render(t, ...args)：t 是秒，args 是命令列後面的數字或文字。render 可以是 async（回傳 Promise，等它好了才截圖）。
// 用法：node kit/render-html.mjs <頁面.html> <秒數> <輸出.mp4> [args...]
//   例：node kit/render-html.mjs kit/bg/bg.html 10 brand/motion/bg-loop.mp4
// 輸出 1080×1920、30fps（頁面可以用 <meta name="size" content="寬x高"> 改尺寸）。
// 2026-11-27 加速：開好幾個瀏覽器分段平行截圖（每個瀏覽器負責連續的一段格數），中間格用 JPEG。
//   RENDER_JOBS=1 改回單一瀏覽器（頁面的 render 不是只看 t、會記前一格的狀態時用）；RENDER_FORMAT=png 中間格改用 PNG。
//   頁面的 render(t) 一定要只看 t 決定畫面（逐格算圖本來就該這樣），分段平行才不會出錯。
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { cpus, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { launch } from './cdp.mjs';

const [page, secs, out, ...args] = process.argv.slice(2);
if (!page || !secs || !out) {
  console.log('用法：node kit/render-html.mjs <頁面.html> <秒數> <輸出.mp4> [args...]');
  process.exit(1);
}
const FPS = 30;
const url = pathToFileURL(resolve(page)).href;
const n = Math.round(Number(secs) * FPS);
const fmt = process.env.RENDER_FORMAT === 'png' ? 'png' : 'jpeg';
const ext = fmt === 'png' ? 'png' : 'jpg';
const jobs = Math.max(1, Math.min(Number(process.env.RENDER_JOBS) || Math.min(4, Math.max(1, Math.floor(cpus().length / 2))), Math.ceil(n / 30)));

let [w, h] = [1080, 1920];
const probe = await launch({ width: 400, height: 300 });
await probe.goto(url, 800);
const size = await probe.evaluate(`document.querySelector('meta[name=size]')?.content ?? ''`);
probe.close();
if (/^\d+x\d+$/.test(size)) [w, h] = size.split('x').map(Number);

const dir = mkdtempSync(join(tmpdir(), 'kit-frames-'));
const argv = JSON.stringify(args.map((a) => (isNaN(Number(a)) ? a : Number(a))));
const t0 = Date.now();
let done = 0, lastLog = 0;

// 每個瀏覽器負責 [from, to) 這段格數
async function worker(from, to) {
  const p = await launch({ width: w, height: h });
  try {
    await p.goto(url, 1000);
    await p.evaluate('document.fonts.ready.then(() => true)');
    for (let i = from; i < to; i++) {
      // 畫完要等字型載好、瀏覽器真的畫到畫面上（兩次 requestAnimationFrame）才截圖。
      // 2026-12-02：只在開頭等 document.fonts.ready 不夠——那時頁面還沒有字，字型是第一格 render 放上字才開始載，
      // 每個瀏覽器的第一格會截到沒有字的畫面；電腦很忙時截圖也可能拿到上一格（報價系統教學 2、4 的開場卡閃一格、圓圈轉場倒退）。
      await p.evaluate(`Promise.resolve(render(${i / FPS}, ...${argv}))
        .then(() => document.fonts.ready)
        .then(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))))
        .then(() => true)`);
      const r = await p.send('Page.captureScreenshot', fmt === 'png' ? { format: 'png' } : { format: 'jpeg', quality: 95 });
      writeFileSync(join(dir, `${String(i).padStart(5, '0')}.${ext}`), Buffer.from(r.result.data, 'base64'));
      done++;
      if (n > 300 && Date.now() - lastLog > 30000) {
        lastLog = Date.now();
        console.log(`算圖 ${done}/${n} 格（${Math.round((Date.now() - t0) / 1000)} 秒）`);
      }
    }
  } finally {
    p.close();
  }
}

try {
  const per = Math.ceil(n / jobs);
  await Promise.all(Array.from({ length: jobs }, (_, k) => worker(k * per, Math.min(n, (k + 1) * per))).filter((_, k) => k * per < n));
  mkdirSync(resolve(out, '..'), { recursive: true });
  execFileSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-framerate', String(FPS), '-i', join(dir, `%05d.${ext}`), '-vf', 'format=yuv420p', '-c:v', 'libx264', '-crf', '14', '-preset', 'slow', out]);
  console.log(`${out}：${n} 格（${w}×${h}，${jobs} 個瀏覽器，${Math.round((Date.now() - t0) / 1000)} 秒）`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
