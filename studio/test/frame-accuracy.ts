// 手動檢查（要真的開瀏覽器，約 1 分鐘）：輸出成片時主軌每一格都對到素材的同一格，不掉格、不重複格。
// 成片是兩段式：ffmpeg 剪接（renderSegments）→ Remotion 用 OffthreadVideo 讀剪接檔、疊字幕特效。
// Remotion 依「格數 ÷ fps」秒去剪接檔裡找畫面，剪接檔的時間戳記沒有剛好落在 1/fps 格線上就會拿到前一格
// （2026-12-01：中間檔用 mkv，時間戳記被進位到毫秒，成片每 3 格重複 1 格，見 DESIGN.md 決策紀錄 2026-12-01）。
// 改了 src/media/ffmpeg.ts 的 renderSegments、src/server/parts.ts，或升級 Remotion、ffmpeg 後跑：cd studio && npx tsx test/frame-accuracy.ts
import { execFileSync } from 'node:child_process';
import { copyFileSync, createReadStream, mkdtempSync, rmSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { renderSegments } from '../src/media/ffmpeg.ts';
import { DEFAULT_PROPS } from '../src/remotion/props.ts';
import { compareFrames, makeBarcodeClip, offGrid, range, readFrameIndices, videoPts } from './frames.ts';

const { renderVideo } = await import('../src/server/remotion.ts');

const dir = mkdtempSync(join(tmpdir(), 'frame-accuracy-'));
const fps = 30;
const width = 640;
const height = 360;
const src = join(dir, 'source.mp4');
makeBarcodeClip(src, { fps, seconds: 7, width, height });

// 三段：起點不在整秒、長度各不相同（3 的倍數、餘 1、餘 2 都有）
const plan = [
  { start: 15, frames: 37 },
  { start: 63, frames: 41 },
  { start: 130, frames: 45 },
];
const want = plan.flatMap((s) => range(s.start, s.frames));

// 讓 Remotion 下載剪接檔（跟服務一樣用 http 提供）
const server = createServer((req, res) => {
  const file = join(dir, basename(decodeURIComponent(req.url ?? '')));
  try {
    res.writeHead(200, { 'content-type': 'video/mp4', 'content-length': statSync(file).size });
    createReadStream(file).pipe(res);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

let failed = 0;
const report = (name: string, ok: boolean, detail: string) => {
  if (!ok) failed += 1;
  console.log(`${ok ? '✓' : '✗'} ${name}${detail ? `：${detail}` : ''}`);
};

for (const quality of ['full', 'preview'] as const) {
  const cut = join(dir, `cut-${quality}.mp4`);
  await renderSegments({
    segments: plan.map((s) => ({ src, hasAudio: false, start: s.start / fps, frames: s.frames })),
    fps,
    width,
    height,
    fadeMs: 30,
    fit: 'fill',
    quality,
    workDir: join(dir, `work-${quality}`),
    out: cut,
  });
  const bad = offGrid(videoPts(cut), fps);
  report(`剪接檔時間戳記在格線上（${quality}）`, bad.length === 0, bad.length ? `${bad.length} 格不在格線上，例如 ${bad.slice(0, 5).join('、')} 秒` : '');
  const c = compareFrames(readFrameIndices(cut), want);
  report(`剪接檔逐格對到素材（${quality}）`, c.mismatches === 0, c.mismatches ? `${c.mismatches} 格不對，例如 ${JSON.stringify(c.wrong.slice(0, 5))}` : '');

  const out = join(dir, `out-${quality}.mp4`);
  await renderVideo(
    { ...DEFAULT_PROPS, fps, width, height, durationInFrames: want.length, video: { kind: 'baked', src: `${base}/${basename(cut)}` } },
    out,
    { scale: 1, crf: 12 },
  );
  const r = compareFrames(readFrameIndices(out), want, 12);
  report(
    `Remotion 成片逐格對到素材（${quality}）`,
    r.mismatches === 0,
    r.mismatches ? `${r.mismatches}/${want.length} 格不對、重複格 ${r.repeats}，出錯的格：${r.wrong.map((w) => `第 ${w.at} 格拿到素材 ${w.got}（應為 ${w.want}）`).join('、')}` : '',
  );
}

// 只重算有變的片段（src/server/parts.ts）：切段、沿用、補畫、接起來之後，每一格還是對的；接錯了抽查要抓得到
{
  const { checkReused, drawPicture, joinParts } = await import('../src/server/parts.ts');
  const total = want.length;
  const job = {
    props: { ...DEFAULT_PROPS, fps, width, height, durationInFrames: total, video: { kind: 'baked' as const, src: `${base}/cut-full.mp4` } },
    main: [{ from: 0, frames: total, data: 'cut-full' }],
    also: null,
    dir: join(dir, 'parts-test'),
    scale: 1,
    crf: 12,
    signal: new AbortController().signal,
  };
  const wav = join(dir, 'silence.wav');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-t', String(total / fps), wav]);
  const join1 = async (name: string) => {
    const drawn = await drawPicture(job);
    const out = join(dir, `${name}.mov`);
    await joinParts(drawn.files, wav, job.props, out);
    return { drawn, out, wrong: compareFrames(readFrameIndices(out), want).mismatches };
  };
  const first = await join1('first');
  report('分段畫、接起來，逐格對到素材', first.wrong === 0 && first.drawn.frames === total, `重畫 ${first.drawn.frames} 格，${first.wrong} 格不對`);
  rmSync(first.drawn.files[1]!);
  const again = await join1('again');
  report('少了中間一段，只補畫那一段', again.wrong === 0 && again.drawn.frames === 60, `重畫 ${again.drawn.frames} 格，${again.wrong} 格不對`);
  const seen = await checkReused(job, again.drawn, again.out);
  report('抽查沿用的畫面', seen.frames.length > 0, `看了第 ${seen.frames.join('、')} 格，最多差 ${seen.worst.toFixed(2)}`);
  copyFileSync(again.drawn.files[1]!, again.drawn.files[0]!);
  const wrongPart = await join1('wrong');
  const caught = await checkReused(job, wrongPart.drawn, wrongPart.out).then(() => '', (e: Error) => e.message);
  report('沿用到錯的片段，抽查抓得到', caught.includes('不一樣'), caught);
}

server.close();
rmSync(dir, { recursive: true, force: true });
console.log(failed ? `${failed} 項失敗` : '全部通過');
process.exit(failed ? 1 : 0);
