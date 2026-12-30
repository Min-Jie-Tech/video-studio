"""聽寫模型放在哪裡、用哪個引擎算。Mac 和雲端（Linux）用同一個模型，斷句和剪點才會一樣。

Mac：mlx-whisper，用顯示晶片算，模型從 Hugging Face 下載。
Linux：faster-whisper（CTranslate2），用一般處理器算。mlx 的 Linux 版只用一顆核心，慢到不能用（2026-12-28 量過）。
      雲端電腦預設連不到 Hugging Face，模型改從這個專案的 GitHub Releases 下載（models.json 記網址和指紋），
      檔案是 tools/make_speech_model.py 從 Mac 那一份轉的，縮成 8 位元。
MEDIA_AI_ENGINE=cpu 可以在 Mac 上用雲端那個引擎（比對結果用）。
"""

from __future__ import annotations

import hashlib
import json
import os
import subprocess
import sys
import urllib.request
import wave
from functools import lru_cache
from pathlib import Path

DEFAULT_MODEL = "mlx-community/whisper-large-v3-turbo"
SOURCES = Path(__file__).resolve().parent.parent / "models.json"


def on_cpu() -> bool:
    return sys.platform != "darwin" or os.environ.get("MEDIA_AI_ENGINE") == "cpu"


def cache_dir() -> Path:
    return Path(os.environ.get("MEDIA_AI_MODELS") or Path.home() / ".cache" / "video-studio" / "models")


def fetch(url: str, to: Path, sha256: str, say=print) -> None:
    """下載一個檔案；指紋不對就丟掉，不會留下半個檔案"""
    to.parent.mkdir(parents=True, exist_ok=True)
    part = to.with_name(f"{to.name}.{os.getpid()}.part")
    digest, done, shown = hashlib.sha256(), 0, -1
    try:
        with urllib.request.urlopen(url, timeout=60) as r, open(part, "wb") as f:
            total = int(r.headers.get("Content-Length") or 0)
            while chunk := r.read(1 << 20):
                f.write(chunk)
                digest.update(chunk)
                done += len(chunk)
                pct = done * 100 // total if total else 0
                if total > 50e6 and pct // 10 > shown:
                    shown = pct // 10
                    say(f"MODEL {pct}%")
        if digest.hexdigest() != sha256:
            raise RuntimeError(f"下載的 {to.name} 不完整或不是原本的檔案")
        part.replace(to)
    finally:
        part.unlink(missing_ok=True)


def cpu_model_dir(model: str = DEFAULT_MODEL, sources: Path = SOURCES) -> str:
    """雲端引擎用的模型資料夾；還沒有就下載"""
    if Path(model).is_dir():
        return model
    known = json.loads(sources.read_text("utf8")).get(model) if sources.exists() else None
    if not known:
        raise SystemExit(f"沒有 {model} 的雲端版：用 tools/make_speech_model.py 轉一份，再登記到 models.json")
    folder = cache_dir() / known["name"]
    for f in known["files"]:
        if not (folder / f["name"]).exists():
            fetch(known["base"] + f["name"], folder / f["name"], f["sha256"], lambda s: print(s, flush=True))
    return str(folder)


@lru_cache(maxsize=1)
def cpu_model(model: str = DEFAULT_MODEL):
    from faster_whisper import WhisperModel

    return WhisperModel(cpu_model_dir(model), device="cpu", compute_type="int8", cpu_threads=os.cpu_count() or 4)


def read_wav(path: str):
    """16kHz 單聲道 wav → -1 到 1 的數字"""
    import numpy as np

    with wave.open(path) as w:
        return np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768


def read_any(path: str):
    """什麼格式都用 ffmpeg 轉成 16kHz 單聲道再讀（faster-whisper 自己的讀檔和新版 PyAV 不合，會直接失敗）"""
    import numpy as np

    cmd = ["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", "16000", "-f", "s16le", "-"]
    return np.frombuffer(subprocess.run(cmd, check=True, stdout=subprocess.PIPE).stdout, np.int16).astype(np.float32) / 32768


def clock(t: float) -> str:
    return f"{int(t // 60):02d}:{t % 60:06.3f}"


def listen_on_cpu(audio: str, model: str, language: str, prompt: str) -> dict:
    """和 mlx_whisper.transcribe 一樣的設定、一樣的結果格式"""
    found, info = cpu_model(model).transcribe(
        read_wav(audio),
        language=language,
        beam_size=1,
        word_timestamps=True,
        initial_prompt=prompt,
        condition_on_previous_text=False,
        hallucination_silence_threshold=2.0,
    )
    segments = []
    for s in found:
        print(f"[{clock(s.start)} --> {clock(s.end)}] {s.text}", flush=True)
        segments.append(
            {
                "start": float(s.start),
                "end": float(s.end),
                "text": s.text,
                "no_speech_prob": float(s.no_speech_prob),
                "avg_logprob": float(s.avg_logprob),
                "words": [{"word": w.word, "start": float(w.start), "end": float(w.end), "probability": float(w.probability)} for w in s.words or []],
            }
        )
    return {"language": info.language, "segments": segments}


def hear(audio: str, prompt: str, language: str = "zh", model: str = DEFAULT_MODEL) -> list[str]:
    """只要聽到什麼字、不要時間（檢查配音念得清不清楚用）；聲音檔什麼格式都可以"""
    if on_cpu():
        found, _ = cpu_model(model).transcribe(read_any(audio), language=language, beam_size=1, initial_prompt=prompt, condition_on_previous_text=False)
        return [s.text for s in found]
    import mlx_whisper

    said = mlx_whisper.transcribe(audio, path_or_hf_repo=model, language=language, initial_prompt=prompt, condition_on_previous_text=False)
    return [s["text"] for s in said["segments"]]
