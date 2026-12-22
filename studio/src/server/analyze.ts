// 參考影片分析（/trend-scan 用）：量出一支短影音的剪接節奏、響度、聲音密度、語速、字幕位置和大小，
// 再和目前的 brand/style.yaml 對照。結果存在 references/<名稱>/（報告、數據、縮圖總表），原檔不動。
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { audioStats, detectCuts, type OcrResult, shotStats, speechStats, textBands } from '../media/analyze.ts';
import { extractAudio, probe, run } from '../media/ffmpeg.ts';
import { OpError } from '../model/ops.ts';
import type { RawTranscript } from '../model/transcript.ts';
import type { JobManager } from './jobs.ts';
import { ensureDir, MEDIA_AI_DIR, ROOT } from './paths.ts';
import { loadBrand } from './style.ts';

export const REFERENCES_DIR = join(ROOT, 'references');

const VIDEO_EXT = new Set(['.mp4', '.mov', '.m4v', '.webm', '.mkv']);

/** 從 PCM WAV 檔讀出 16-bit 樣本（找 data 區塊，不假設標頭長度） */
function readPcm(file: string): Int16Array {
  const buf = readFileSync(file);
  let off = 12;
  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4);
    const size = buf.readUInt32LE(off + 4);
    if (id === 'data') return new Int16Array(buf.buffer.slice(buf.byteOffset + off + 8, buf.byteOffset + off + 8 + Math.min(size, buf.length - off - 8)));
    off += 8 + size + (size % 2);
  }
  return new Int16Array();
}

export interface AnalyzeOptions {
  transcribe?: boolean;
  ocr?: boolean;
}

export function analyzeReference(jobs: JobManager, path: string, opts: AnalyzeOptions = {}) {
  if (!existsSync(path)) throw new OpError(`找不到檔案：${path}`);
  if (!VIDEO_EXT.has(extname(path).toLowerCase())) throw new OpError('只能分析影片檔（mp4、mov、m4v、webm、mkv）');
  const name = basename(path, extname(path)).replace(/[/\\:*?"<>|]/g, '_');
  const dir = ensureDir(join(REFERENCES_DIR, name));
  return jobs.create('analyze', '_reference', `分析參考影片 ${basename(path)}`, async (update) => {
    const info = await probe(path);
    if (!info.hasVideo || !info.duration) throw new OpError('讀不到影片內容');
    const duration = info.duration;

    // 1. 剪接點：每一格的畫面變化分數 → 確定換鏡頭＋疑似跳剪
    update({ progress: 0.05, message: '偵測剪接點' });
    const sceneFile = join(dir, 'scenes.txt');
    await run('ffmpeg', ['-hide_banner', '-nostats', '-i', path, '-an', '-vf', `scale=320:-2,select='gte(scene,0)',metadata=print:file=${sceneFile}`, '-f', 'null', '-']);
    const scores = [...readFileSync(sceneFile, 'utf8').matchAll(/pts_time:([\d.]+)\s+lavfi\.scene_score=([\d.]+)/g)].map((m) => ({ t: Number(m[1]), score: Number(m[2]) }));
    const cuts = detectCuts(scores);
    const shots = shotStats([...cuts.hard, ...cuts.soft], duration);

    // 2. 聲音：響度、聲音密度、安靜比例
    let loudness: { lufs: number; truePeak: number } | null = null;
    let audio = null;
    const wav = join(dir, 'audio.wav');
    if (info.hasAudio) {
      update({ progress: 0.25, message: '量響度' });
      const { stderr } = await run('ffmpeg', ['-hide_banner', '-nostats', '-i', path, '-vn', '-af', 'loudnorm=print_format=json', '-f', 'null', '-']);
      const m = JSON.parse(stderr.slice(stderr.lastIndexOf('{'), stderr.lastIndexOf('}') + 1)) as Record<string, string>;
      loudness = { lufs: Number(m.input_i), truePeak: Number(m.input_tp) };
      await extractAudio(path, wav);
      audio = audioStats(readPcm(wav), 16000);
    }

    // 3. 語速（本機轉錄，不上傳）
    let speech = null;
    if (info.hasAudio && opts.transcribe !== false) {
      update({ progress: 0.35, message: '轉錄（算語速）' });
      const out = join(dir, 'transcript.json');
      await run('uv', ['run', '--project', MEDIA_AI_DIR, 'python', '-m', 'media_ai.transcribe', '--audio', wav, '--out', out, '--prompt', ''], { cwd: MEDIA_AI_DIR });
      speech = speechStats(JSON.parse(readFileSync(out, 'utf8')) as RawTranscript, duration);
    }

    // 4. 畫面文字：字幕、字卡的位置和大小（macOS Vision）
    let bands = null;
    if (opts.ocr !== false) {
      update({ progress: 0.7, message: '辨識畫面文字' });
      const out = join(dir, 'ocr.json');
      const count = Math.min(30, Math.max(12, Math.round(duration * 1.5)));
      await run('uv', ['run', '--project', MEDIA_AI_DIR, 'python', '-m', 'media_ai.ocr', '--video', path, '--out', out, '--duration', String(duration), '--count', String(count)], {
        cwd: MEDIA_AI_DIR,
        onStdout: (s) => {
          const m = /PROGRESS (\d+)\/(\d+)/.exec(s);
          if (m) update({ progress: 0.7 + (0.2 * Number(m[1])) / Number(m[2]), message: `辨識畫面文字 ${m[1]}/${m[2]}` });
        },
      });
      bands = textBands(JSON.parse(readFileSync(out, 'utf8')) as OcrResult);
    }

    // 5. 縮圖總表：平均取 12 格，6×2
    update({ progress: 0.92, message: '做縮圖總表' });
    const sheet = join(dir, 'sheet.jpg');
    await run('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', '-i', path, '-vf', `fps=${(12.5 / duration).toFixed(5)},scale=200:-2,tile=6x2`, '-frames:v', '1', '-q:v', '4', sheet]);

    const data = { file: path, analyzedAt: new Date().toISOString(), duration, width: info.width, height: info.height, fps: info.fps, cuts, shots, loudness, audio, speech, textBands: bands };
    writeFileSync(join(dir, 'report.json'), JSON.stringify(data, null, 1));
    const report = referenceText(data);
    writeFileSync(join(dir, 'report.md'), `# ${basename(path)}\n\n${report}\n`);
    // 中間檔不留（音訊、每格分數）；保留報告、數據、逐字稿、文字辨識、縮圖總表
    rmSync(wav, { force: true });
    rmSync(sceneFile, { force: true });
    return { summary: report, file: sheet, dir };
  });
}

type ReferenceData = {
  file: string;
  duration: number;
  width: number;
  height: number;
  fps: number;
  cuts: { hard: number[]; soft: number[] };
  shots: ReturnType<typeof shotStats>;
  loudness: { lufs: number; truePeak: number } | null;
  audio: ReturnType<typeof audioStats> | null;
  speech: ReturnType<typeof speechStats> | null;
  textBands: ReturnType<typeof textBands> | null;
};

const pct = (n: number) => `${Math.round(n * 100)}%`;
const fmtTimes = (ts: number[]) => (ts.length ? `（${ts.slice(0, 8).map((t) => t.toFixed(1)).join('、')}${ts.length > 8 ? '…' : ''} 秒）` : '');

/** 報告：每一項後面附上目前 style.yaml 的設定，方便對照 */
export function referenceText(d: ReferenceData): string {
  const brand = loadBrand();
  const style = brand.captions;
  const s = d.shots;
  const lines = [
    `長度 ${d.duration.toFixed(1)} 秒｜${d.width}×${d.height}｜${d.fps.toFixed(2)} fps${d.height > d.width ? '' : '（不是直式）'}`,
    `目前目標長度：${brand.shorts.targetSeconds.join('–')} 秒`,
    '',
    '剪接節奏（畫面跳動）',
    `  明顯換鏡頭 ${d.cuts.hard.length} 次${fmtTimes(d.cuts.hard)}；疑似跳剪或字卡進出 ${d.cuts.soft.length} 次${fmtTimes(d.cuts.soft)}`,
    `  合計每 10 秒 ${s.cutsPer10s} 次；每段平均 ${s.avgShot} 秒、中位數 ${s.medianShot} 秒（最短 ${s.shortest}、最長 ${s.longest}）`,
    `  第一次跳動在 ${s.firstCut ?? '—'} 秒；每段長度：<1 秒 ${pct(s.buckets.under1)}、1–2 秒 ${pct(s.buckets.s1to2)}、2–4 秒 ${pct(s.buckets.s2to4)}、≥4 秒 ${pct(s.buckets.over4)}`,
    '  （畫面幾乎沒變的跳剪偵測不到，實際剪接可能更密；對照縮圖總表判斷）',
  ];
  if (d.loudness && d.audio) {
    lines.push(
      '',
      '聲音',
      `  響度 ${d.loudness.lufs} LUFS、峰值 ${d.loudness.truePeak} dBTP（目前輸出目標 ${brand.audio.loudnessLufs} LUFS）`,
      `  聲音起伏每秒 ${d.audio.onsetsPerSec} 次（說話、音效、節拍都算）；安靜時間 ${pct(d.audio.silentRatio)}，最長安靜 ${d.audio.longestSilence} 秒`,
    );
  }
  if (d.speech) {
    lines.push(
      '',
      '說話',
      `  語速每秒 ${d.speech.charsPerSec} 字；說話時間佔 ${pct(d.speech.speechRatio)}`,
      `  開頭第一句：「${d.speech.firstLine.slice(0, 40)}」`,
    );
  }
  if (d.textBands) {
    lines.push('', `畫面文字（目前字幕：位置 ${style.look.positionY}、字級 ${style.look.size}px、每頁最多 ${style.rules.maxChars} 字）`);
    if (!d.textBands.length) lines.push('  幾乎沒有畫面文字（可能沒有燒進畫面的字幕）');
    for (const b of d.textBands.slice(0, 4)) {
      lines.push(`  高度 ${b.y}：字高約 ${b.px1920}px（1920 高）、一行約 ${b.charsPerLine} 字、${pct(b.coverage)} 的畫面有字｜例：${b.samples.map((x) => `「${x}」`).join('')}`);
    }
  }
  return lines.join('\n');
}
