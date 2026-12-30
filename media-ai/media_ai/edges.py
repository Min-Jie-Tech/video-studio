"""把逐字稿的時間修準：贅字的邊界、字裡面夾著的停頓。

聽寫（Whisper）的字時間會差 0.1–0.5 秒，照它剪「那」，常常只剪到停頓，「那」還聽得到；
「那我們」也常被聽成一個詞，沒辦法只剪「那」。這裡直接用聲音量：從不同的時間點開始聽，
問模型「比較像有那個贅字，還是沒有」，贅字剛好聽不到、下一個字又完整的那一刻就是邊界。

輸入 media_ai.transcribe 的 JSON，輸出同格式（字的時間修過、黏住的贅字拆開），多一個 fillers：
[{text, start, end, ok, head, context}]，ok=false 是量不出乾淨的邊界（剪了會聽到殘音，建議留著）。
贅字的字會多一個 filler：head 句子開頭、mid 句子中間、rough 量不出乾淨的邊界。

用法：python -m media_ai.edges --audio <16k 單聲道 wav> --raw <轉錄 JSON> --out <輸出 JSON>

手機剪片沒有把聲音傳出來，模型在手機上：這裡只決定要聽哪裡、問什麼，手機聽完把分數傳回來再算。
python -m media_ai.edges --loudness <每 10 毫秒的音量 JSON> --raw … --out … --asks <要問手機的> [--answers <手機回的>]
印 ASKS n：還有 n 題要問（寫在 --asks），答完連同之前的答案再跑一次；印 DONE：好了（寫在 --out）
"""

from __future__ import annotations

import argparse
import json
import re
import wave
from pathlib import Path

import numpy as np

from media_ai.speech import on_cpu

RATE = 16000
HOP = 0.01
# 哪裡都可能是贅字
ANYWHERE = ("嗯", "呃", "欸", "那個", "就是說", "然後")
# 前面有停頓（一句話的開頭）才可能是贅字
AFTER_PAUSE = ("那", "再來", "來", "好", "所以說")
# 句子中間也可能是（「拍照，來恭喜他們」），但「我們來參加」是動詞：量好邊界，剪不剪看語意。
# 後面有停頓、或在一句的最後（「隔天就會再來」「收藏起來」）是正常的詞尾，不是贅字
MID = ("來",)
# 比講話小聲這麼多，就只是氣音（dB）
BREATH_DB = 20
# 黏成一個詞的「那」：後面接這些才拆，「那個、那些、那邊、那麼、那是」不拆
GLUED = re.compile(r"^那(?=我|你|妳|您|他|她|它|咱|這|大家|今天|現在|接下來|如果|其實|當然)")
PUNCT = re.compile(r"[，。、！？；：,.!?;:…\s]+")


def bare(text: str) -> str:
    return PUNCT.sub("", text)


def loudness(audio: np.ndarray) -> np.ndarray:
    """每 10 毫秒的音量（dB），前後各多看 5 毫秒"""
    n, size = int(HOP * RATE), int(2 * HOP * RATE)
    count = max(1, len(audio) // n)
    pad = np.concatenate([audio, np.zeros(size, audio.dtype)])
    return np.array([20 * np.log10(np.sqrt(np.mean(pad[i * n : i * n + size] ** 2)) + 1e-6) for i in range(count)])


def quiet_line(db: np.ndarray, at: float) -> float:
    """多小聲算沒在講話：看前後各 4 秒，離最安靜的地方近、離講話的音量遠"""
    i = int(at / HOP)
    near = db[max(0, i - 400) : i + 400]
    floor, voice = np.percentile(near, 8), np.percentile(near, 85)
    return float(floor + min(8.0, max(3.0, (voice - floor) * 0.3)))


def quiet_runs(db: np.ndarray, start: float, end: float, line: float, at_least: float) -> list[tuple[float, float]]:
    """這段時間裡沒在講話的地方；不到 30 毫秒的小聲響不算中斷"""
    a, b = max(0, int(start / HOP)), min(len(db), int(np.ceil(end / HOP)))
    runs: list[list[int]] = []
    for i in range(a, b):
        if db[i] >= line:
            continue
        if runs and i - runs[-1][1] <= 3:
            runs[-1][1] = i + 1
        else:
            runs.append([i, i + 1])
    return [(x * HOP, y * HOP) for x, y in runs if (y - x) * HOP >= at_least]


def breath_line(db: np.ndarray, at: float) -> float:
    """
    字尾多小聲就只是氣音。在安靜的地方錄，安靜線會比講話小聲 30 dB 以上，字講完後很輕的氣音過不了那條線，
    被當成還在講話。只用在字尾：字頭的「ㄕ、ㄙ」本來就這麼小聲。
    """
    i = int(at / HOP)
    voice = np.percentile(db[max(0, i - 400) : i + 400], 85)
    return float(max(quiet_line(db, at), voice - BREATH_DB))


def tail_end(db: np.ndarray, start: float, end: float) -> float:
    """這段聲音（後面是停頓）講到哪裡：最後面的氣音不算"""
    runs = quiet_runs(db, start, end, breath_line(db, start), 0.0)
    return runs[-1][0] if runs and end - runs[-1][1] <= 0.03 else end


def pauses_in(db: np.ndarray, start: float, end: float) -> list[tuple[float, float]]:
    """
    這段聲音裡的停頓：從講完（只剩氣音）的地方，到真的安靜的最後一刻。
    開始看氣音線、結束看安靜線：下一個字很輕的字頭要留著。
    """
    line, out = quiet_line(db, start), []
    for a, b in quiet_runs(db, start, end, breath_line(db, start), 0.15):
        still = quiet_runs(db, a, b, line, 0.0)
        # 真的安靜不到 0.15 秒的，加上氣音要夠長（會被剪掉的長度）才算，不然只是「特地」中間那一下閉口
        if still and (max(y - x for x, y in still) >= 0.15 - 1e-6 or still[-1][1] - a >= 0.25):
            out.append((a, still[-1][1]))
    return out


def pull_out_pauses(words: list[dict], db: np.ndarray) -> int:
    """停頓被算進字裡：把停頓還給字和字中間。停頓前面的聲音是上一個字的收尾"""
    n = 0
    for i, w in enumerate(words):
        if w["end"] - w["start"] < 0.3:
            continue
        runs = pauses_in(db, w["start"], w["end"])
        if not runs:
            continue
        a, b = max(runs, key=lambda r: r[1] - r[0])
        before, after = a - w["start"], w["end"] - b
        if before <= 0.25 and (after >= 0.06 or before < 0.1):  # 停頓在前面：字從停頓後面開始
            if i and w["start"] - words[i - 1]["end"] < 0.05:
                words[i - 1]["end"] = round(max(words[i - 1]["end"], a), 3)
            w["start"] = round(b, 3)
            if after < 0.06:  # 幾乎整個字都是停頓：真正的聲音被算到下一個字，分一點回來
                w["end"] = round(b + 0.08, 3)
                if i + 1 < len(words) and words[i + 1]["start"] < w["end"] < words[i + 1]["end"]:
                    words[i + 1]["start"] = w["end"]
            n += 1
        elif before >= 0.1 and after < 0.06:  # 停頓在後面
            w["end"] = round(a, 3)
            n += 1
        elif b - a >= 0.2 and before > 0.25:  # 停頓夾在中間：字是其中一邊，另一邊是隔壁字的聲音
            n += pause_in_the_middle(words, i, db, a, b)
    return n


def pause_in_the_middle(words: list[dict], i: int, db: np.ndarray, a: float, b: float) -> int:
    """
    停頓前後都有聲音。多半是上一個字的尾音（或氣音）→ 停頓 → 這個字，所以字從停頓後面開始；
    前面明顯比較大聲，或後面短到唸不完這個字，才是字在前面。另一邊的聲音交給隔壁的字，隔壁沒有緊接著就不動：
    聲音沒有字認領，去停頓時會被剪掉。
    """
    w = words[i]
    top = lambda x, y: float(db[int(x / HOP) : max(int(x / HOP) + 1, int(np.ceil(y / HOP)))].max())
    prev, after = (words[i - 1] if i else None), (words[i + 1] if i + 1 < len(words) else None)
    if top(w["start"], a) >= top(b, w["end"]) + 6 or w["end"] - b < 0.05 * len(bare(w["text"])):
        if not after or after["start"] - w["end"] >= 0.05:
            return 0
        w["end"], after["start"] = round(a, 3), round(b, 3)
    else:
        if not prev or w["start"] - prev["end"] >= 0.05:
            return 0
        prev["end"], w["start"] = round(a, 3), round(b, 3)
    return 1


def trim_heads(words: list[dict], db: np.ndarray) -> int:
    """停頓後面的字標得太早，開頭還是沒聲音（短的字也會）：往後移到快出聲的地方，留 30 毫秒給輕聲的字頭"""
    n = 0
    for i, w in enumerate(words):
        if w.get("filler") or (i and w["start"] - words[i - 1]["end"] < 0.08):
            continue
        # 線放寬 3 dB：已經知道前面是停頓，環境音忽大忽小也算沒出聲
        runs = quiet_runs(db, w["start"], w["end"], quiet_line(db, w["start"]) + 3, 0.08)
        if not runs or runs[0][0] - w["start"] > 0.03:
            continue
        start = runs[0][1] - 0.03
        if w["end"] - start >= 0.06:
            w["start"] = round(start, 3)
            n += 1
    return n


def trim_tails(words: list[dict], db: np.ndarray) -> int:
    """停頓前面的字標得太晚，最後面只剩氣音：往前移到講完的地方，留 30 毫秒給收尾。等字頭都修好再做"""
    n = 0
    for i, (w, after) in enumerate(zip(words, words[1:])):
        gap = after["start"] - w["end"]
        if w.get("filler") or gap < 0.08:
            continue
        if i and w["start"] - words[i - 1]["end"] > gap and db[int(w["start"] / HOP) : int(np.ceil(w["end"] / HOP))].max() < quiet_line(db, w["start"]) + 3:
            # 整個字被標在停頓裡、離下一個字比較近（聲音算到下一個字去了）：靠過去
            w["start"], w["end"] = round(after["start"] - 0.08, 3), after["start"]
            n += 1
            continue
        end = tail_end(db, w["start"], w["end"]) + 0.03
        if w["end"] - end >= 0.05 and end - w["start"] >= 0.08 * len(bare(w["text"])):
            w["end"] = round(end, 3)
            n += 1
    return n


def split_glued(words: list[dict]) -> None:
    """「那我們」拆成「那」「我們」，時間先照字數分，之後再量"""
    i = 0
    while i < len(words):
        w = words[i]
        if len(bare(w["text"])) > 1 and GLUED.match(w["text"]):
            mid = round(w["start"] + (w["end"] - w["start"]) / len(bare(w["text"])), 3)
            words[i : i + 1] = [{**w, "text": "那", "end": mid}, {**w, "text": w["text"][1:], "start": mid}]
        i += 1


def candidates(words: list[dict]) -> list[tuple[int, int, str, bool]]:
    """可能是贅字的地方：第幾個字到第幾個字、內容、是不是在一句話的開頭"""
    out: list[tuple[int, int, str, bool]] = []
    i = 0
    while i < len(words):
        paused = i == 0 or words[i]["start"] - words[i - 1]["end"] >= 0.1 or words[i].get("head", False)
        hit = None
        for f in sorted(ANYWHERE + (AFTER_PAUSE if paused else MID), key=len, reverse=True):
            text, j = "", i
            while j < len(words) and len(text) < len(f):
                text += bare(words[j]["text"])
                j += 1
            if text == f and j < len(words):
                if not paused and f in MID and (words[j]["start"] - words[j - 1]["end"] >= 0.1 or words[j].get("head", False)):
                    continue
                hit = (i, j, f, paused)
                break
        if hit:
            out.append(hit)
            i = hit[1]
        else:
            i += 1
    return out


def pick(times: np.ndarray, have: np.ndarray, gone: np.ndarray, late: np.ndarray, db: np.ndarray) -> float | None:
    """從分數挑邊界。have：有贅字的可能，gone：剛好沒有，late：連下一個字都切掉了"""
    lead = gone - np.maximum(have, late)
    top = float(lead.max())
    if top < 2.5:
        return None
    # 平台：贅字聽不到、後面又認得清楚。取最早的，才不會切到下一個字
    best = gone[lead > top / 2].max()
    score = lead - (best - gone)
    at = float(times[int(np.argmax(score >= 0.8 * score.max()))])
    # 附近 50 毫秒內有明顯的音量凹處，就切在那裡
    i = int(round(at / HOP))
    lo = max(0, i - 5)
    near = db[lo : i + 6]
    return round((lo + int(np.argmin(near))) * HOP, 3) if near.min() <= db[i] - 3 else round(at, 3)


class Listener:
    """同一個聽寫模型，但只算開頭那幾秒，比整段算快很多"""

    step, pick = 0.04, staticmethod(pick)
    stages = ((3.0, 200), (4.0, 300))  # 先聽短的（快）；量不出來再聽長一點的：幾秒、模型裡幾格

    def __init__(self, audio: np.ndarray, model: str):
        import mlx.core as mx
        from mlx_whisper.load_models import load_model
        from mlx_whisper.tokenizer import get_tokenizer
        from opencc import OpenCC

        self.audio, self.simple = audio, OpenCC("t2s")
        self.model = load_model(model, dtype=mx.float16)
        self.tok = get_tokenizer(self.model.is_multilingual, num_languages=self.model.num_languages, language="zh", task="transcribe")

    @staticmethod
    def hopeless(stage, have, gone, late) -> bool:
        return False

    def hear(self, times: np.ndarray, seconds: float, frames: int):
        import mlx.core as mx
        import mlx.nn as nn
        from mlx_whisper.audio import N_SAMPLES, log_mel_spectrogram

        e = self.model.encoder
        clips = [self.audio[int(t * RATE) : int((t + seconds) * RATE)] for t in times]
        x = mx.stack([log_mel_spectrogram(c, n_mels=self.model.dims.n_mels, padding=N_SAMPLES)[: frames * 2] for c in clips]).astype(mx.float16)
        x = nn.gelu(e.conv2(nn.gelu(e.conv1(x))))
        x = x + e._positional_embedding[: x.shape[1]].astype(x.dtype)
        for block in e.blocks:
            x, _, _ = block(x)
        x = e.ln_post(x)
        mx.eval(x)
        return x

    def rate(self, texts: list[str], heard) -> list[np.ndarray]:
        return [self.score(t, heard) for t in texts]

    def score(self, text: str, heard) -> np.ndarray:
        """聽起來像這段字的可能（對數）；繁體、簡體取高的"""
        import mlx.core as mx

        pre, best = list(self.tok.sot_sequence_including_notimestamps), None
        for v in {text, self.simple.convert(text)}:
            ids = self.tok.encode(v)
            logits = self.model.logits(mx.array([pre + ids] * heard.shape[0]), heard).astype(mx.float32)
            logits = logits - mx.logsumexp(logits, -1, keepdims=True)
            s = np.array(sum(logits[:, len(pre) - 1 + i, k] for i, k in enumerate(ids)))
            best = s if best is None else np.maximum(best, s)
        return best


# 雲端量贅字時，先每隔幾個時間點聽一個
COARSE = 3


class CpuListener(Listener):
    """雲端（一般處理器）用的：同一個模型，換 CTranslate2 算"""

    def __init__(self, audio: np.ndarray, model: str):
        from opencc import OpenCC

        from media_ai.speech import cpu_model

        self.audio, self.simple, self.model = audio, OpenCC("t2s"), cpu_model(model)
        tok = self.model.hf_tokenizer
        self.start = [tok.token_to_id(t) for t in ("<|startoftranscript|>", "<|zh|>", "<|transcribe|>")]

    @staticmethod
    def hopeless(stage, have, gone, late) -> bool:
        """沒有一個時間點比較像「剛好沒有」：再聽長一點也量不出來，不多花時間（和手機同一個規則）"""
        return float((gone - np.maximum(have, late)).max()) < 0

    def hear(self, times: np.ndarray, seconds: float, frames: int):
        """重聽很花時間，先記下來，rate 決定要聽哪幾個"""
        return times, seconds, frames

    def rate(self, texts: list[str], heard) -> list[np.ndarray]:
        """先每隔幾個聽一個，再把邊界附近的補齊；沒聽的用前後的分數推，少重聽很多次"""
        times, seconds, frames = heard
        known: dict[int, list[float]] = {}

        def listen(which) -> None:
            new = sorted({int(k) for k in which if 0 <= k < len(times)} - set(known))
            if new:
                x = self.encode(times[new], seconds, frames)
                known.update(zip(new, zip(*(self.score(t, x) for t in texts))))

        listen([*range(0, len(times), COARSE), len(times) - 1])
        at = sorted(known)
        have, gone, late = np.array([known[k] for k in at]).T
        lead = gone - np.maximum(have, late)
        # 要的是「剛好聽不到贅字」最早的那一點：補它前後的
        first = at[int(np.argmax(lead > lead.max() / 2))]
        listen(range(first - COARSE + 1, first + COARSE))
        at = sorted(known)
        return [np.interp(np.arange(len(times)), at, [known[k][n] for k in at]) for n in range(len(texts))]

    def encode(self, times: np.ndarray, seconds: float, frames: int):
        import ctranslate2

        silence = np.zeros(30 * RATE, np.float32)
        clips = [self.audio[int(t * RATE) : int((t + seconds) * RATE)] for t in times]
        x = np.stack([self.model.feature_extractor(np.concatenate([c, silence]))[:, : frames * 2] for c in clips])
        return self.model.model.encode(ctranslate2.StorageView.from_array(np.ascontiguousarray(x, np.float32))), len(clips), frames

    def score(self, text: str, heard) -> np.ndarray:
        x, n, frames = heard
        best = None
        for v in {text, self.simple.convert(text)}:
            ids = self.model.hf_tokenizer.encode(v, add_special_tokens=False).ids
            got = self.model.model.align(x, self.start, [ids] * n, frames * 2)
            s = np.array([np.log(np.maximum(r.text_token_probs[: len(ids)], 1e-12)).sum() for r in got])
            best = s if best is None else np.maximum(best, s)
        return best


# 手機的分數：贏這麼多才算量得到（一起聽的要更有把握，不然改成單獨聽）；平台是最高分的幾成
LEAST, SURE, PLATEAU = 2.5, 4.0, 0.6


def valley(times: np.ndarray, have: np.ndarray, gone: np.ndarray, late: np.ndarray, db: np.ndarray, least: float = LEAST) -> float | None:
    """手機的模型一次一定要聽 30 秒，分數的邊界比較鈍：先找出「贅字聽不到、後面又完整」的那一段，切在裡面最安靜的一點"""
    lead = gone - np.maximum(have, late)
    k = int(np.argmax(lead))
    if lead[k] < least:
        return None
    a = b = k
    while a > 0 and lead[a - 1] >= PLATEAU * lead[k]:
        a -= 1
    while b + 1 < len(lead) and lead[b + 1] >= PLATEAU * lead[k]:
        b += 1
    lo, hi = max(0, int(round(times[a] / HOP)) - 2), int(round(times[b] / HOP)) + 3
    return round((lo + int(np.argmin(db[lo:hi]))) * HOP, 3)


class Waiting(Exception):
    """這題手機還沒回答"""


class Answers:
    """手機當耳朵：answers 是 {題目: {字: [每個時間點的分數]}}，還沒回答的記在 asks"""

    step, least = 0.08, LEAST
    # 手機的模型一次一定要跑 30 秒：先把很多題的時間點放在一起聽（快六倍，五支片 23 個贅字和電腦的差距
    # 跟單獨聽一樣，只是比較常量不出來），量不出來的才單獨聽
    stages = ((3.0, True), (3.0, False), (4.0, False))

    def __init__(self, answers: dict):
        from opencc import OpenCC

        self.answers, self.asks, self.simple = answers, [], OpenCC("t2s")

    @staticmethod
    def hopeless(stage, have, gone, late) -> bool:
        """單獨聽了，還是沒有一個時間點比較像「剛好沒有」：再聽長一點也量不出來，不多花手機的時間"""
        return not stage[1] and float((gone - np.maximum(have, late)).max()) < 0

    def pick(self, times, have, gone, late, db) -> float | None:
        return valley(times, have, gone, late, db, self.least)

    def hear(self, times: np.ndarray, seconds: float, together: bool):
        self.least = SURE if together else LEAST
        return [round(float(t), 3) for t in times], seconds, together

    def rate(self, texts: list[str], heard) -> list[np.ndarray]:
        """texts 是 [贅字還在, 剛好沒有, 下一個字也被切掉]"""
        times, seconds, together = heard
        spoken = [list(dict.fromkeys((t, self.simple.convert(t)))) for t in texts]
        alone = f"{times[0]}-{len(times)}-{seconds:g}-{texts[0]}"
        ask = {"id": alone.replace(f"-{seconds:g}-", f"-{seconds:g}+-", 1) if together else alone, "times": times, "seconds": seconds, "texts": list(dict.fromkeys(v for s in spoken for v in s))}
        got = self.answers.get(ask["id"], self.answers.get(alone))  # 單獨聽過的不用再一起聽
        if got is None:
            # gone、win：「剛好沒有」贏不到 win 的時間點不可能是邊界（valley 的平台），手機算到一半就能停，結果一樣
            self.asks.append({**ask, "together": together, "gone": spoken[1], "win": round(self.least * PLATEAU, 3)})
            raise Waiting
        return [np.max([got[v] for v in s], axis=0) for s in spoken]


def measure(words: list[dict], db: np.ndarray, listener) -> list[dict]:
    """量每個贅字的邊界，直接改 words 的時間；回傳贅字清單"""
    out: list[dict] = []
    todo = candidates(words)
    for n, (i, j, text, head) in enumerate(todo):
        print(f"MEASURE {n + 1}/{len(todo)}", flush=True)
        # 下文只比到停頓為止：接到下一句，模型的分數會被拉偏
        rest = ""
        for k in range(j, len(words)):
            if len(rest) >= 6 or (len(rest) >= 2 and words[k]["start"] - words[k - 1]["end"] >= 0.25):
                break
            rest += bare(words[k]["text"])
        line = quiet_line(db, words[i]["start"])
        # 贅字前面有停頓的話，從停頓後面開始量
        runs = quiet_runs(db, max(0.0, words[i]["start"] - 0.35), words[j - 1]["end"], line, 0.08) if head else []
        onset = runs[-1][1] if runs and runs[-1][1] < words[j]["end"] - 0.05 else words[i]["start"]
        until = min(max(words[j]["end"], onset + 0.35) + 0.2, onset + 1.4, len(db) * HOP - 0.3)
        times = np.arange(max(0.0, onset - 0.04), until, listener.step)
        entry = {"text": text, "start": words[i]["start"], "end": words[j - 1]["end"], "ok": False, "head": head, "context": text + rest}
        if len(times) >= 4 and len(rest) >= 2:
            cut = None
            for stage in listener.stages:
                try:
                    scores = listener.rate([text + rest, rest, rest[1:]], listener.hear(times, *stage))
                except Waiting:
                    break
                cut = listener.pick(times, *scores, db)
                if cut is not None and onset + 0.03 < cut < words[j]["end"] + 0.15:
                    break
                cut = None
                if listener.hopeless(stage, *scores):
                    break
            if cut is not None:
                span = [w["end"] - w["start"] for w in words[i:j]]
                t = words[i]["start"] = round(min(onset, cut - 0.03), 3)
                room, was = cut - t, words[j]["start"]
                for w, d in zip(words[i:j], span):  # 贅字有兩個字以上（再來）：照原本的比例分
                    w["start"] = round(t, 3)
                    t += d / max(sum(span), 1e-6) * room
                    w["end"] = round(min(t, cut), 3)
                words[j - 1]["end"] = words[j]["start"] = cut
                # 贅字後面有停頓（「然後……門口」）：停頓留在字和字中間，算進下一個字就剪不掉了
                pause = quiet_runs(db, cut, was, line, 0.15)
                if pause:
                    words[j]["start"] = round(max(cut, pause[-1][1] - 0.03), 3)
                words[j]["end"] = max(words[j]["end"], round(cut + 0.05, 3))
                if j + 1 < len(words):
                    words[j + 1]["start"] = max(words[j + 1]["start"], words[j]["end"])
                # 上一個字的收尾留完：到真的沒聲音為止
                if i:
                    p = words[i - 1]
                    tail = next((a for a, _ in quiet_runs(db, max(p["start"], p["end"] - 0.05), words[i]["start"], line, 0.03)), None)
                    p["end"] = round(min(tail + 0.03 if tail is not None else p["end"], words[i]["start"]), 3)
                entry.update(start=words[i]["start"], end=cut, ok=True)
        for w in words[i:j]:  # 逐字稿帶著記號，剪接工具才知道哪幾個字能乾淨剪掉
            w["filler"] = ("head" if head else "mid") if entry["ok"] else "rough"
        out.append(entry)
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--audio")
    ap.add_argument("--raw", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--model", default="mlx-community/whisper-large-v3-turbo")
    ap.add_argument("--loudness")
    ap.add_argument("--answers")
    ap.add_argument("--asks")
    a = ap.parse_args()
    raw = json.loads(Path(a.raw).read_text("utf8"))
    if a.loudness:
        db = np.array(json.loads(Path(a.loudness).read_text("utf8")), dtype=float)
    else:
        with wave.open(a.audio) as w:
            audio = np.frombuffer(w.readframes(w.getnframes()), np.int16).astype(np.float32) / 32768
        db = loudness(audio)
    # 整支一起看：上一個字常常在前一段
    words: list[dict] = []
    for k, seg in enumerate(raw["segments"]):
        split_glued(seg["words"])
        for n, w in enumerate(seg["words"]):
            w["seg"], w["head"] = k, n == 0
            words.append(w)
    pauses = pull_out_pauses(words, db)
    found: list[dict] = []
    if candidates(words):
        ear = Answers(json.loads(Path(a.answers).read_text("utf8")) if a.answers else {}) if a.loudness else (CpuListener if on_cpu() else Listener)(audio, a.model)
        found = measure(words, db, ear)
        if a.loudness and ear.asks:
            Path(a.asks).write_text(json.dumps(ear.asks, ensure_ascii=False), "utf8")
            print(f"ASKS {len(ear.asks)}")
            return
    pauses += trim_heads(words, db) + trim_tails(words, db)
    for k, seg in enumerate(raw["segments"]):
        seg["words"] = [{x: v for x, v in w.items() if x not in ("seg", "head")} for w in words if w["seg"] == k]
        if seg["words"]:
            seg["start"], seg["end"] = seg["words"][0]["start"], seg["words"][-1]["end"]
    raw["fillers"] = found
    Path(a.out).write_text(json.dumps(raw, ensure_ascii=False), "utf8")
    print(f"DONE 贅字 {len(found)} 個，{sum(f['ok'] for f in found)} 個量到乾淨的邊界；{pauses} 處停頓從字裡拿出來")


if __name__ == "__main__":
    main()
