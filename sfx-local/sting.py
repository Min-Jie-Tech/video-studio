"""OneClick logo 音：照結尾 logo 動畫的每個動作分層合成（2026-11-23；使用者要「搭配 OneClick、有科技感」）。

動畫時間（brand 結尾 LogoOutro，30fps，從結尾第 0 格算）：
  0–11 圓點掉下來 → 11 被點一下 → 12、15 漣漪 → 15–27 圓點彈到右上角 → 24 + i×3 八個字母跳出來 → 46 slogan
  → 54 留言卡、62 LINE 卡升上來 → 82 游標點留言卡 → 92 追蹤按鈕跳出來（整段 4.5 秒）
聲音一層一層對上去：點擊、漣漪（亮的掃頻＋空氣聲）、圓點彈跳（往上滑的電子音）、八個字母（往上的晶亮撥弦琶音）、最後收一個和弦。
可以再疊一層 AI 產生的亮光（--shimmer 檔案）。

用法（在專案根目錄）：
  uv run --project sfx-local python sfx-local/sting.py <輸出.wav> [--palette bright|jazzy] [--shimmer 檔案.wav] [--seed N]
  3 秒結尾（橫式品牌介紹片）：加 --line-only → library/sfx/oc/sting-02.wav
"""
import argparse
import wave
from pathlib import Path

import numpy as np

SR = 48000
FPS = 30
ROOT = Path(__file__).resolve().parent.parent
TAP = ROOT / 'library' / 'sfx' / 'oc' / 'tap-01.wav'
POP1 = ROOT / 'library' / 'sfx' / 'oc' / 'pop-01.wav'
POP2 = ROOT / 'library' / 'sfx' / 'oc' / 'pop-02.wav'


def t_of(frame):
    return frame / FPS


def read_wav(path):
    with wave.open(str(path)) as w:
        n, ch, sr = w.getnframes(), w.getnchannels(), w.getframerate()
        x = np.frombuffer(w.readframes(n), dtype=np.int16).astype(np.float32) / 32768
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    if sr != SR:
        x = np.interp(np.arange(int(len(x) * SR / sr)) * sr / SR, np.arange(len(x)), x)
    return x


def env(n, attack, decay):
    t = np.arange(n) / SR
    a = np.clip(t / max(attack, 1e-4), 0, 1)
    return a * np.exp(-np.maximum(t - attack, 0) / decay)


def pluck(freq, dur=0.35, decay=0.09, bright=1.0):
    """晶亮的電子撥弦：正弦＋輕微 FM＋高八度泛音，快速衰減"""
    n = int(dur * SR)
    t = np.arange(n) / SR
    mod = np.sin(2 * np.pi * freq * 2 * t) * 1.2 * bright * np.exp(-t / 0.04)
    x = np.sin(2 * np.pi * freq * t + mod) + 0.25 * bright * np.sin(2 * np.pi * freq * 2 * t)
    return x * env(n, 0.002, decay)


def tick(freq, dur):
    """很短的高頻「嗒」：帶衰減的正弦叢＋一點雜訊，讓點擊聽起來清脆"""
    n = int(max(dur, 0.004) * SR * 3)
    t = np.arange(n) / SR
    rng = np.random.default_rng(7)
    return (np.sin(2 * np.pi * freq * t) + 0.4 * rng.standard_normal(n)) * np.exp(-t / dur)


def glide(f0, f1, dur, decay):
    n = int(dur * SR)
    t = np.arange(n) / SR
    f = f0 * (f1 / f0) ** (t / dur)
    ph = 2 * np.pi * np.cumsum(f) / SR
    return (np.sin(ph) + 0.2 * np.sin(2 * ph)) * env(n, 0.004, decay)


def noise_swell(dur, rng, lo=2000, hi=9000):
    """空氣聲：白噪音經過往上掃的帶通（簡單的一階濾波近似），先大後小"""
    n = int(dur * SR)
    x = rng.standard_normal(n)
    y = np.zeros(n)
    t = np.arange(n) / SR
    fc = lo * (hi / lo) ** (t / dur)
    a = np.exp(-2 * np.pi * fc / SR)
    acc = 0.0
    for i in range(n):  # 低通
        acc = a[i] * acc + (1 - a[i]) * x[i]
        y[i] = x[i] - acc  # 高通部分＝亮的空氣聲
    return y * np.sin(np.pi * np.clip(t / dur, 0, 1)) ** 2


def chord(freqs, dur, attack, decay, detune=0.003):
    n = int(dur * SR)
    t = np.arange(n) / SR
    x = sum(np.sin(2 * np.pi * f * (1 + d) * t) for f in freqs for d in (-detune, detune))
    return x / (2 * len(freqs)) * env(n, attack, decay)


PALETTES = {
    # 明亮科技：E 大調五聲往上（E5 G#5 B5 C#6 E6 G#6 B6 C#7），收 E 加九和弦
    'bright': {'arp': [659.3, 830.6, 987.8, 1108.7, 1318.5, 1661.2, 1975.5, 2217.5], 'chord': [329.6, 415.3, 493.9, 740.0, 987.8], 'jump': (700, 1900)},
    # 帶一點爵士味的科技：D 大七、加九往上，收 Dmaj9
    'jazzy': {'arp': [587.3, 740.0, 880.0, 1108.7, 1318.5, 1480.0, 1760.0, 2217.5], 'chord': [293.7, 370.0, 440.0, 554.4, 659.3], 'jump': (620, 1660)},
}


def build(palette='bright', shimmer=None, seed=1, length=4.5, ui=True, click='mouse', click_gain=1.8, line_only=False):
    rng = np.random.default_rng(seed)
    pal = PALETTES[palette]
    out = np.zeros(int(length * SR))

    def put(x, at, gain):
        i = int(at * SR)
        j = min(len(out), i + len(x))
        out[i:j] += x[: j - i] * gain

    # 圓點掉下來：很輕的往下滑（0–11 格）
    put(glide(1400, 700, t_of(11), 0.2) * np.linspace(0, 1, int(t_of(11) * SR)), 0, 0.12)
    # 11 格：被點一下（品牌音效包的點擊音）＋一個短的低頻「咚」讓它有份量
    if TAP.exists():
        put(read_wav(TAP), t_of(11), 0.9)
    put(glide(220, 140, 0.18, 0.06), t_of(11), 0.5)
    # 12、15 格：漣漪＝亮的空氣聲往外擴＋下滑的玻璃感正弦
    put(noise_swell(0.55, rng), t_of(12), 0.18)
    put(glide(2600, 1500, 0.5, 0.18), t_of(12), 0.12)
    # 15–27 格：圓點沿弧線彈上去＝往上滑的電子音
    f0, f1 = pal['jump']
    put(glide(f0, f1, t_of(12), 0.12), t_of(15), 0.35)
    # 24 + i×3：八個字母，往上的晶亮撥弦
    for i, f in enumerate(pal['arp']):
        put(pluck(f, decay=0.08 + 0.01 * i, bright=0.8 + 0.05 * i), t_of(24 + i * 3), 0.32)
    # 45 格起：收一個和弦（慢一點起音），配 slogan
    put(chord(pal['chord'], 1.2, 0.04, 0.45), t_of(45), 0.55)
    put(pluck(pal['arp'][-1] * 2, dur=0.6, decay=0.25, bright=0.6), t_of(45), 0.15)
    if shimmer:
        sh = read_wav(shimmer)
        put(sh, t_of(12), 0.5)
    # 結尾的介面動作（2026-11-23 使用者：箭頭點下去也要有聲音）：留言卡 54、LINE 卡 62 升上來配輕的「啵」，
    # 游標 82 點留言卡配點擊音（和開頭點圓點同一個音、同樣加一點低頻），追蹤按鈕 92 跳出來配「啵」
    if line_only:
        # 2026-12-01 橫式品牌介紹片的 3 秒結尾：只有 logo、slogan、LINE 卡（沒有留言卡、游標點擊、追蹤按鈕）
        pop2 = POP2.exists() and read_wav(POP2)
        if pop2 is not False:
            put(pop2, t_of(62), 0.3)
    elif ui:
        pop1, pop2 = POP1.exists() and read_wav(POP1), POP2.exists() and read_wav(POP2)
        if pop1 is not False:
            put(pop1, t_of(54), 0.35)
            put(pop1, t_of(92), 0.4)
        if pop2 is not False:
            put(pop2, t_of(62), 0.3)
        # 2026-11-23 使用者：箭頭點擊太沉，要清脆 → 不加低頻，用最亮的點擊音（tap-02、tap-04，頻譜重心約 2.4 kHz）加高頻
        oc = ROOT / 'library' / 'sfx' / 'oc'
        if click == 'mouse':      # 2026-11-23 使用者從網路上挑的滑鼠點擊（tap-05，Freesound CC0）
            put(read_wav(oc / 'tap-05.wav'), t_of(82), click_gain)
        elif click == 'crisp':    # 清脆的點擊＋很短的高頻「嗒」
            put(read_wav(oc / 'tap-02.wav'), t_of(82), 0.9)
            put(tick(5200, 0.012), t_of(82), 0.35)
        elif click == 'glass':    # 點擊＋一聲高的玻璃撥弦
            put(read_wav(oc / 'tap-04.wav'), t_of(82), 0.9)
            put(pluck(pal['arp'][7], dur=0.25, decay=0.05, bright=1.0), t_of(82), 0.28)
        elif click == 'none':     # 不放（試聽頁用：讓使用者在頁面上換不同的點擊音）
            pass
        else:                     # both：兩個點擊疊在一起＋高頻＋撥弦
            put(read_wav(oc / 'tap-02.wav'), t_of(82), 0.7)
            put(read_wav(oc / 'tap-04.wav'), t_of(82), 0.5)
            put(tick(6000, 0.01), t_of(82), 0.3)
            put(pluck(pal['arp'][7], dur=0.2, decay=0.04, bright=1.0), t_of(82), 0.18)
    # 簡單的空間感：兩個短回聲
    wet = np.zeros_like(out)
    for d, g in ((0.083, 0.25), (0.157, 0.15)):
        k = int(d * SR)
        wet[k:] += out[:-k] * g
    out = out + wet
    # 高通 150 Hz（一階）
    a = np.exp(-2 * np.pi * 150 / SR)
    y = np.zeros_like(out)
    prev_x = prev_y = 0.0
    for i, v in enumerate(out):
        prev_y = a * (prev_y + v - prev_x)
        prev_x = v
        y[i] = prev_y
    # 以 logo 那段（結尾前 50 格）的峰值為準調到 -6 dBFS，後面的介面聲音照相對音量，不會因為點擊變大而把整段壓小
    ref = np.max(np.abs(y[: int(t_of(50) * SR)])) + 1e-9
    y = y / ref * 10 ** (-6 / 20)
    y = np.clip(y, -0.89, 0.89)  # 最大不超過 -1 dBFS
    fade = int(0.3 * SR)
    y[-fade:] *= np.linspace(1, 0, fade)
    return y


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('out')
    ap.add_argument('--palette', default='bright', choices=list(PALETTES))
    ap.add_argument('--shimmer')
    ap.add_argument('--seed', type=int, default=1)
    ap.add_argument('--click', default='mouse', choices=['mouse', 'crisp', 'glass', 'both', 'none'], help='結尾游標點留言卡的聲音')
    ap.add_argument('--click-gain', type=float, default=1.8, help='游標點擊的音量倍數（2026-11-23 使用者要大聲一點：0.9 → 1.8，約 +6 dB）')
    ap.add_argument('--no-ui', action='store_true', help='只要 logo 那段，不要後面卡片、點擊、追蹤的聲音')
    ap.add_argument('--line-only', action='store_true', help='3 秒結尾（橫式品牌介紹片）：logo、slogan、LINE 卡，沒有留言卡、點擊、追蹤')
    a = ap.parse_args()
    length = 2.6 if a.no_ui else 3.0 if a.line_only else 4.5
    y = build(a.palette, a.shimmer, a.seed, length=length, ui=not a.no_ui, click=a.click, click_gain=a.click_gain, line_only=a.line_only)
    Path(a.out).parent.mkdir(parents=True, exist_ok=True)
    with wave.open(a.out, 'w') as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes((np.clip(y, -1, 1) * 32767).astype(np.int16).tobytes())
    print(a.out)


if __name__ == '__main__':
    main()
