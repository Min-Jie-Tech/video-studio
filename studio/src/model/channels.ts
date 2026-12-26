// 左右聲道不平均（手機錄的口播常見，量到過差 3.4 dB 和 9 dB）：判斷要不要把大聲的那一邊放到左右兩邊。純函式，不碰檔案。
//
// 不處理的話人聲偏一邊，尖峰也集中在那一邊，響度標準化的限幅器會壓掉太多，成片過不了響度檢查（2026-12-26，DESIGN.md 14.19）。
// 只留大聲的那一邊等於丟掉另一邊，所以要先確定另一邊沒有自己的內容（兩支麥克風分開收、真的立體聲）。
import type { ChannelGap, Media, Settings } from './types.ts';

/** 左右差多少才算不平均（dB） */
export const CHANNEL_GAP_DB = 3;
/** 小聲的那一邊低這麼多，就當成沒收到聲音（只插一支麥克風的底噪），不用比內容 */
const EMPTY_DB = 30;
/** 比整段平均低這麼多的小段是停頓，不看 */
const PAUSE_DB = 15;
/** 小聲的那一邊有超過這個比例的小段反而比較大聲：它有自己的聲音。手機錄影實測是 0，兩支麥克風分開收約 0.25 */
const REVERSED_SHARE = 0.02;
/** 兩邊波形相關低於這個值：內容不同。手機錄影實測 0.5–0.7（兩支麥克風位置不同），所以門檻不能高 */
const SAME_CORRELATION = 0.3;

/** 一小段（約 0.25 秒）聲音的平方和，和左右相乘的和 */
export interface ChannelWindow {
  left: number;
  right: number;
  cross: number;
}

/** 左右交錯的 PCM → 每小段的能量；最後不滿一段的丟掉 */
export function channelWindows(pcm: Int16Array, size: number): ChannelWindow[] {
  const out: ChannelWindow[] = [];
  for (let at = 0; at + size * 2 <= pcm.length; at += size * 2) {
    const w = { left: 0, right: 0, cross: 0 };
    for (let i = at; i < at + size * 2; i += 2) {
      const [l, r] = [pcm[i]!, pcm[i + 1]!];
      w.left += l * l;
      w.right += r * r;
      w.cross += l * r;
    }
    out.push(w);
  }
  return out;
}

const db = (ratio: number) => 10 * Math.log10(ratio);

/** 左右差超過門檻才回傳；兩邊內容不同的標 stereo，輸出時不處理 */
export function judgeChannels(windows: readonly ChannelWindow[]): ChannelGap | null {
  const total = (ws: readonly ChannelWindow[], k: keyof ChannelWindow) => ws.reduce((n, w) => n + w[k], 0);
  const [left, right] = [total(windows, 'left'), total(windows, 'right')];
  if (left + right <= 0) return null;
  const louder = left >= right ? 'left' : 'right';
  const quieter = louder === 'left' ? 'right' : 'left';
  // 一邊完全沒有聲音時比值是無限大，記成 60 dB
  const diffDb = Math.min(60, Math.abs(db(left / right)));
  if (diffDb < CHANNEL_GAP_DB) return null;
  const gap: ChannelGap = { louder, diffDb: Math.round(diffDb * 10) / 10 };
  if (diffDb >= EMPTY_DB) return gap;
  const floor = (Math.max(left, right) / windows.length) * 10 ** (-PAUSE_DB / 10);
  const active = windows.filter((w) => Math.max(w.left, w.right) > floor);
  const reversed = active.filter((w) => w[quieter] > w[louder] * 10 ** 0.1).length / active.length;
  const correlation = Math.abs(total(active, 'cross')) / Math.sqrt(total(active, 'left') * total(active, 'right'));
  return reversed > REVERSED_SHARE || correlation < SAME_CORRELATION ? { ...gap, stereo: true } : gap;
}

/** 主軌的這個素材要把哪一個聲道放到左右兩邊；不用處理是 undefined */
export function mainChannel(m: Pick<Media, 'channels'>, settings: Pick<Settings, 'balanceVoice'>): ChannelGap['louder'] | undefined {
  if (!m.channels || m.channels.stereo || settings.balanceVoice === false) return undefined;
  return m.channels.louder;
}

/** 放到兩邊之後，整合響度會大多少（響度是左右能量相加）：配樂音量依人聲響度決定時用 */
export function centeredGainDb(diffDb: number): number {
  return db(2 / (1 + 10 ** (-diffDb / 10)));
}

/** 給人看的一行說明；左右平均的素材是 null */
export function channelNote(m: Pick<Media, 'channels'>, settings: Pick<Settings, 'balanceVoice'>): string | null {
  const gap = m.channels;
  if (!gap) return null;
  const [loud, quiet] = gap.louder === 'left' ? ['左', '右'] : ['右', '左'];
  const what = gap.diffDb >= EMPTY_DB ? `聲音只在${loud}聲道` : `聲音偏${loud}（${loud}聲道比${quiet}聲道大 ${gap.diffDb.toFixed(1)} dB）`;
  if (gap.stereo) return `${what}，但左右內容不同（立體聲，或兩支麥克風分開收），輸出時不處理`;
  if (settings.balanceVoice === false) return `${what}，自動處理已關掉，輸出時維持原樣`;
  return `${what}，輸出時主軌會把${loud}聲道放到左右兩邊，原始檔不動（不要的話 project_settings 的 balance_voice 設 false）`;
}
