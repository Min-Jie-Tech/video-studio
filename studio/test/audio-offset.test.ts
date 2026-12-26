// 聲音比畫面晚開始的素材（手機常見：畫面先錄到，聲音軌晚 0.1–0.8 秒才開始）：
// 聽打用的聲音、代理檔、輸出，三邊的時間都要跟原檔一樣，字幕和剪接點才對得上。素材用 ffmpeg 合成。
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { extractAudio, makeProxy, renderSegments, timedPcm } from '../src/media/ffmpeg.ts';

const LATE = 0.77;
const RATE = 8000;
const dir = mkdtempSync(join(tmpdir(), 'audio-offset-'));
const [late, normal] = ['late.mp4', 'normal.mp4'].map((f) => join(dir, f)) as [string, string];
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** 4 秒畫面；聲音軌裡第 1 秒開始響 0.3 秒，整條聲音軌晚 offset 秒 */
function clip(out: string, offset: number) {
  const wav = `${out}.wav`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', "aevalsrc='0.5*sin(2*PI*440*t)*between(t,1,1.3)':s=48000:d=3", wav]);
  execFileSync('ffmpeg', [
    '-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=4', '-itsoffset', String(offset), '-i', wav,
    '-map', '0:v', '-map', '1:a', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out,
  ]);
}
/** 第幾秒開始有聲音（照播放器的時間：聲音軌晚開始的空白也算） */
async function soundAt(file: string) {
  const s = await timedPcm(file, RATE);
  return s.findIndex((v) => Math.abs(v) > 3000) / RATE;
}
const render = (src: string, start: number, name: string, speed?: number) => {
  const out = join(dir, `${name}.mp4`);
  return renderSegments({
    segments: [{ src, hasAudio: true, start, frames: 60, speed }], fps: 30, width: 320, height: 180, fadeMs: 0, fit: 'fill',
    quality: 'preview', workDir: join(dir, name), out,
  }).then(() => soundAt(out));
};

describe('聲音比畫面晚開始的素材', () => {
  beforeAll(() => {
    clip(late, LATE);
    clip(normal, 0);
  });

  it('聽打用的聲音：開頭的空白要留著，時間才和畫面一樣', async () => {
    const wav = join(dir, 'late.wav');
    await extractAudio(late, wav);
    // 直接看檔案裡的取樣，不靠播放時間
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', wav, '-ar', String(RATE), '-f', 's16le', '-'], { maxBuffer: 1 << 26 });
    const s = new Int16Array(new Uint8Array(raw).buffer);
    expect(s.findIndex((v) => Math.abs(v) > 3000) / RATE).toBeCloseTo(1 + LATE, 1);
  });
  it('代理檔（編輯台播的）時間一樣，而且聲音從 0 開始', async () => {
    const proxy = join(dir, 'proxy.mp4');
    await makeProxy(late, proxy, 30, true);
    expect(await soundAt(proxy)).toBeCloseTo(1 + LATE, 1);
    const start = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'a', '-show_entries', 'stream=start_time', '-of', 'csv=p=0', proxy], { encoding: 'utf8' });
    expect(Math.abs(Number(start.trim()))).toBeLessThan(0.03);
  });
  it('輸出：從素材開頭切、切在聲音開始之前、切在中間，聲音都在對的位置', async () => {
    expect(await render(late, 0, 'from-start')).toBeCloseTo(1 + LATE, 1);
    expect(await render(late, 0.5, 'before-audio')).toBeCloseTo(0.5 + LATE, 1);
    expect(await render(late, 1, 'middle')).toBeCloseTo(LATE, 1);
  });
  it('變速：開頭的空白跟著變', async () => {
    expect(await render(late, 0, 'fast', 1.5)).toBeCloseTo((1 + LATE) / 1.5, 1);
  });
  it('聲音本來就從 0 開始的素材不受影響', async () => {
    const wav = join(dir, 'normal.wav');
    await extractAudio(normal, wav);
    expect(await soundAt(wav)).toBeCloseTo(1, 1);
    expect(await render(normal, 0.5, 'normal-cut')).toBeCloseTo(0.5, 1);
  });
});
