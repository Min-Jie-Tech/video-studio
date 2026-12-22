"""音樂節拍偵測：找出 BPM、每一拍和每小節第一拍（重拍）的時間，給「卡點」用。

只用 numpy：起音強度（mel 頻譜通量）→ 自相關估 BPM → 動態規劃追蹤節拍（Ellis 2007）→ 低頻重音判斷小節起點（假設 4/4）。
輸出 JSON 到 stdout：{bpm, beats: [秒], downbeats: [秒], bars: [{t, loud, onset}], duration, confidence}

用法：python -m media_ai.beats <音訊或影片檔> [--max-seconds 600]
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys

import numpy as np

SR = 22050
N_FFT = 1024  # 46 毫秒的窗：窗越長，起音的位置抓得越早（2048 會早 33 毫秒）
HOP = 256  # 約 11.6 毫秒一格
N_MELS = 64
# 起音強度的尖峰比實際鼓點早一點（窗的一半跨到鼓點就開始上升）；用已知拍點的合成配樂量出來約 13 毫秒
LATENCY = 0.013


def load(path: str, max_seconds: float) -> np.ndarray:
    cmd = ["ffmpeg", "-v", "error", "-i", path, "-t", str(max_seconds), "-ac", "1", "-ar", str(SR), "-f", "f32le", "-"]
    raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    return np.frombuffer(raw, dtype=np.float32).copy()


def mel_filters(n_fft: int, n_mels: int, fmin: float = 30.0, fmax: float = 8000.0) -> np.ndarray:
    def hz_to_mel(f):
        return 2595.0 * np.log10(1.0 + f / 700.0)

    def mel_to_hz(m):
        return 700.0 * (10 ** (m / 2595.0) - 1.0)

    mels = np.linspace(hz_to_mel(fmin), hz_to_mel(fmax), n_mels + 2)
    hz = mel_to_hz(mels)
    bins = np.fft.rfftfreq(n_fft, 1.0 / SR)
    fb = np.zeros((n_mels, len(bins)), dtype=np.float32)
    for i in range(n_mels):
        lo, mid, hi = hz[i], hz[i + 1], hz[i + 2]
        up = (bins - lo) / (mid - lo)
        down = (hi - bins) / (hi - mid)
        fb[i] = np.maximum(0, np.minimum(up, down))
    return fb


def spectrogram(y: np.ndarray) -> np.ndarray:
    pad = np.pad(y, (N_FFT // 2, N_FFT // 2), mode="reflect")
    n = 1 + (len(pad) - N_FFT) // HOP
    frames = np.lib.stride_tricks.as_strided(pad, shape=(n, N_FFT), strides=(pad.strides[0] * HOP, pad.strides[0]))
    win = np.hanning(N_FFT).astype(np.float32)
    return np.abs(np.fft.rfft(frames * win, axis=1)).astype(np.float32)


def onset_strength(mag: np.ndarray, fb: np.ndarray, band: slice | None = None) -> np.ndarray:
    """mel 頻譜（dB）往上增加的量加總：音符、鼓點開始的地方會冒出尖峰"""
    mel = mag @ fb.T
    if band is not None:
        mel = mel[:, band]
    db = 10 * np.log10(np.maximum(mel, 1e-10))
    db = np.maximum(db, db.max() - 80)
    flux = np.maximum(0, np.diff(db, axis=0, prepend=db[:1]))
    env = flux.mean(axis=1)
    # 去掉緩慢變化（減去約 0.5 秒的移動平均），只留尖峰
    k = max(1, int(0.5 * SR / HOP))
    env = env - np.convolve(env, np.ones(k) / k, mode="same")
    env = np.maximum(env, 0)
    return env / (env.std() + 1e-9)


def estimate_tempo(env: np.ndarray) -> float:
    """起音強度的自相關，乘上以 115 BPM 為中心的偏好（短影音配樂常見 90–140），取最強的週期"""
    fps = SR / HOP
    n = len(env)
    x = env - env.mean()
    spec = np.fft.rfft(x, 2 * n)
    ac = np.fft.irfft(spec * np.conj(spec))[:n]
    ac /= ac[0] + 1e-9
    lags = np.arange(1, n)
    bpm = 60.0 * fps / lags
    ok = (bpm >= 60) & (bpm <= 200)
    prior = np.exp(-0.5 * (np.log2(bpm / 115.0) / 0.9) ** 2)
    # 一拍的週期，加上兩倍週期的自相關（同一個速度的倍數也會很強），比較穩
    score = np.zeros_like(bpm)
    l2 = np.minimum(lags * 2, n - 1)
    score[ok] = (ac[lags[ok]] + 0.5 * ac[l2[ok]]) * prior[ok]
    i = int(np.argmax(score))
    # 拋物線內插，週期精確到小數
    lag = float(lags[i])
    if 1 <= i < len(score) - 1:
        a, b, c = score[i - 1], score[i], score[i + 1]
        d = a - 2 * b + c
        if d < 0:
            lag += 0.5 * (a - c) / d
    return 60.0 * fps / lag


def track_beats(env: np.ndarray, bpm: float, tightness: float = 100.0) -> np.ndarray:
    """動態規劃：每一格的分數 = 起音強度 + 前一拍的最佳分數 − 和預期間隔差距的懲罰"""
    fps = SR / HOP
    period = 60.0 * fps / bpm
    n = len(env)
    # 起音稍微平滑（高斯，寬度約 1/32 拍）
    w = max(1, int(period / 32))
    g = np.exp(-0.5 * (np.arange(-3 * w, 3 * w + 1) / w) ** 2)
    local = np.convolve(env, g / g.sum(), mode="same")
    score = np.zeros(n)
    back = np.full(n, -1, dtype=np.int64)
    lo, hi = int(round(period / 2)), int(round(period * 2))
    offsets = np.arange(-hi, -lo + 1)
    penalty = -tightness * np.log(-offsets / period) ** 2
    for t in range(n):
        idx = t + offsets
        valid = idx >= 0
        if valid.any():
            cand = score[idx[valid]] + penalty[valid]
            j = int(np.argmax(cand))
            if cand[j] > 0:
                score[t] = local[t] + cand[j]
                back[t] = idx[valid][j]
                continue
        score[t] = local[t]
    # 從最後一拍附近分數最高的地方往回追
    tail = max(1, int(period))
    t = int(n - tail + np.argmax(score[n - tail :]))
    beats = []
    while t >= 0:
        beats.append(t)
        t = back[t]
    beats = np.array(beats[::-1])
    # 去掉開頭、結尾太弱的拍（前奏、淡出前的空白）
    strength = local[beats]
    thr = 0.15 * np.median(strength[strength > 0]) if (strength > 0).any() else 0
    keep = np.where(strength > thr)[0]
    if len(keep):
        beats = beats[keep[0] : keep[-1] + 1]
    return beats


def find_downbeats(beats: np.ndarray, low_env: np.ndarray, env: np.ndarray) -> int:
    """4/4：哪一個相位（第 0–3 拍）的低頻重音最強，就當成每小節的第一拍"""
    if len(beats) < 8:
        return 0
    s = [0.0] * 4
    for k in range(4):
        idx = beats[k::4]
        s[k] = float(low_env[idx].mean() * 2 + env[idx].mean())
    return int(np.argmax(s))


def bar_energy(y: np.ndarray, env: np.ndarray, down: np.ndarray, duration: float) -> list[dict]:
    """每一小節的響度（dB）和起音密度：找副歌、最熱鬧的段落用。沒有重拍時每 2 秒一段"""
    starts = list(down) if len(down) >= 2 else list(np.arange(0, duration, 2.0))
    if not starts or starts[0] > 0.5:
        starts = [0.0] + starts
    fps = SR / HOP
    out = []
    for i, t in enumerate(starts):
        end = starts[i + 1] if i + 1 < len(starts) else duration
        if end - t < 0.2:
            continue
        seg = y[int(t * SR) : int(end * SR)]
        rms = float(np.sqrt(np.mean(seg.astype(np.float64) ** 2))) if len(seg) else 0.0
        e = env[int(t * fps) : max(int(t * fps) + 1, int(end * fps))]
        out.append({"t": round(float(t), 3), "loud": round(20 * np.log10(max(rms, 1e-6)), 1), "onset": round(float(e.mean()) if len(e) else 0.0, 3)})
    return out


def analyze(path: str, max_seconds: float) -> dict:
    y = load(path, max_seconds)
    duration = len(y) / SR
    if duration < 2:
        return {"bpm": 0, "beats": [], "downbeats": [], "bars": [], "duration": round(duration, 3), "confidence": 0}
    mag = spectrogram(y)
    fb = mel_filters(N_FFT, N_MELS)
    env = onset_strength(mag, fb)
    low = onset_strength(mag, fb, slice(0, 10))  # 約 30–200 Hz：大鼓、貝斯
    bpm = estimate_tempo(env)
    beats = track_beats(env, bpm)
    fps = SR / HOP
    times = beats / fps + LATENCY
    # 用追蹤到的拍子重新算 BPM：拍點對拍數做直線擬合，比單一間隔精確（間隔只能是整數格）
    if len(times) > 4:
        slope = float(np.polyfit(np.arange(len(times)), times, 1)[0])
        if slope > 0:
            bpm = 60.0 / slope
    phase = find_downbeats(beats, low, env)
    down = times[phase::4]
    conf = float(env[beats].mean() / (env.mean() + 1e-9)) if len(beats) else 0.0
    return {
        "bars": bar_energy(y, env, down, duration),
        "bpm": round(bpm, 2),
        "beats": [round(float(t), 3) for t in times],
        "downbeats": [round(float(t), 3) for t in down],
        "duration": round(duration, 3),
        # 拍點上的起音強度是平均的幾倍：越高代表節奏越清楚（2 以上算可靠）
        "confidence": round(conf, 2),
    }


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("path")
    ap.add_argument("--max-seconds", type=float, default=600)
    args = ap.parse_args()
    json.dump(analyze(args.path, args.max_seconds), sys.stdout, ensure_ascii=False)


if __name__ == "__main__":
    main()
