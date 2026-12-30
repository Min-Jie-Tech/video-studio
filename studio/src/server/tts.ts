// 配音：預設用 macOS 內建的台灣中文語音（不用下載、離線可用）。引擎做成可替換，之後可以接聲音克隆模型。
import { rmSync } from 'node:fs';
import { run } from '../media/ffmpeg.ts';
import { OpError } from '../model/ops.ts';

export const VOICES = ['Meijia', 'Eddy', 'Flo', 'Grandma', 'Grandpa', 'Reed', 'Rocko', 'Sandy', 'Shelley'] as const;

/** 和中國大陸版同名的聲線要用完整名稱，才不會選到大陸口音 */
function sayVoice(voice: string): string {
  return voice === 'Meijia' ? 'Meijia' : `${voice} (中文（台灣）)`;
}

export interface TtsOptions {
  voice?: string;
  /** 每分鐘字數，預設 190 */
  rate?: number;
  /** 唸法替換（來自 glossary 的 pronunciation） */
  pronunciation?: Record<string, string>;
}

/** 合成成 48kHz 立體聲 wav，並裁掉頭尾靜音 */
export async function synthesize(text: string, out: string, opts: TtsOptions = {}) {
  const voice = opts.voice ?? 'Meijia';
  if (!(VOICES as readonly string[]).includes(voice)) throw new OpError(`聲線只能是 ${VOICES.join('、')}`);
  if (process.platform !== 'darwin') throw new OpError('草稿配音用的是 Mac 內建的聲音，這台電腦沒有。發布用的旁白用 voice-cloud/narrate.py（Gemini）');
  const rate = Math.max(90, Math.min(360, Math.round(opts.rate ?? 190)));
  let spoken = text.trim();
  if (!spoken) throw new OpError('配音文字是空的');
  for (const [term, say] of Object.entries(opts.pronunciation ?? {})) spoken = spoken.replaceAll(term, say);
  const raw = `${out}.raw.wav`;
  await run('say', ['-v', sayVoice(voice), '-r', String(rate), '--file-format=WAVE', '--data-format=LEI16@48000', '-o', raw, spoken]);
  await run('ffmpeg', [
    '-y', '-hide_banner', '-loglevel', 'error', '-i', raw,
    // 只裁頭尾的靜音：反轉後再裁一次開頭，句中的停頓不會被動到
    '-af', 'silenceremove=start_periods=1:start_threshold=-50dB,areverse,silenceremove=start_periods=1:start_threshold=-50dB,areverse,aresample=48000',
    '-ac', '2', '-c:a', 'pcm_s16le', out,
  ]);
  rmSync(raw, { force: true });
}
