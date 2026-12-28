"""轉錄：mlx-whisper 逐字時間戳 → 過濾幻覺句 → OpenCC 轉繁體（台灣用語）。

輸出 JSON：{model, language, duration, segments: [{start, end, text, words: [{text, start, end, p}]}]}
進度：stdout 會印出 `[mm:ss.xxx --> mm:ss.xxx] 文字`（mlx-whisper 的 verbose 輸出），
第一行是 `DURATION <秒數>`，結束時印出 `DONE`。
--script：AI 配音的片給稿子（[{text, start, dur}]，秒），字用稿子、時間對齊 Whisper 聽到的字（media_ai/script_align.py），
         Whisper 漏掉的句子、聽錯的同音字都照稿子補上。
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import wave

from media_ai.speech import DEFAULT_MODEL, listen_on_cpu, on_cpu

BASE_PROMPT = "以下是繁體中文（台灣）的口語內容，包含標點符號。"

# Whisper 在靜音或雜訊處常見的幻覺句（轉換前可能是簡體）。
# 只收已知的特定句子：YouTuber 片尾真的會說「記得訂閱」，不能整類刪掉。
STRONG_HALLUCINATION = re.compile(
    r"Amara\.org|明[鏡镜][與与][點点][點点]|[點点][點点][欄栏]目|字幕志[願愿]者|字幕由.{0,12}提供|"
    r"[請请]不吝[點点][贊赞讚][訂订][閱阅][轉转][發发][打][賞赏]"
)
# 這類句子也可能是真的，只有模型同時判斷「不像說話」時才丟
WEAK_HALLUCINATION = re.compile(
    r"^\s*(([謝谢感][謝谢])(大家)?(的)?([觀观收]看)|ご視聴ありがとうございました)[!！。.\s]*$"
)


def audio_duration(path: str) -> float:
    try:
        with wave.open(path) as w:
            return w.getnframes() / float(w.getframerate())
    except (wave.Error, OSError):
        return 0.0


def make_converter(config: str):
    if config in ("", "none"):
        return None
    from opencc import OpenCC

    return OpenCC(config if config.endswith(".json") else f"{config}.json")


def convert_words(cc, words: list[dict]) -> None:
    """整句轉換以保留詞彙對應（例如 软件→軟體），長度不變時再按字數對回每個字。"""
    if cc is None or not words:
        return
    texts = [w["text"] for w in words]
    joined = "".join(texts)
    converted = cc.convert(joined)
    if len(converted) == len(joined):
        pos = 0
        for w, t in zip(words, texts):
            w["text"] = converted[pos : pos + len(t)]
            pos += len(t)
    else:
        for w in words:
            w["text"] = cc.convert(w["text"])


ASCII_WORD_END = re.compile(r"[A-Za-z0-9]$")


def continues_word(prev: str, fragment: str) -> bool:
    """字母片段接在英數字後面（C+la+ude、3+D），或數字接數字（20+26）才算同一個字。
    數字接在字母後面通常是新的字（tools 3個），不合併。"""
    if not ASCII_WORD_END.search(prev):
        return False
    if re.match(r"^[A-Za-z]", fragment):
        return True
    return bool(re.match(r"^[0-9]", fragment)) and prev[-1].isdigit()


def merge_subwords(raw_words: list[dict]) -> list[dict]:
    """Whisper 用前置空白標示新字。中文模式下英文常被拆成 C / la / ude，
    沒有前置空白、前後都是英數字的片段併回前一個字。"""
    out: list[dict] = []
    for w in raw_words:
        text = w["word"]
        stripped = text.strip()
        if not stripped:
            continue
        prev = out[-1] if out else None
        # 同一個字的片段在時間上是相連的；中間有停頓就是新的字
        touching = prev is not None and float(w["start"]) - prev["end"] < 0.05
        if prev is not None and touching and not text.startswith(" ") and continues_word(prev["text"], stripped):
            prev["text"] += stripped
            prev["end"] = round(float(w["end"]), 3)
            prev["p"] = round(min(prev["p"], float(w.get("probability", 0))), 3)
            continue
        out.append(
            {
                "text": stripped,
                "start": round(float(w["start"]), 3),
                "end": round(float(w["end"]), 3),
                "p": round(float(w.get("probability", 0)), 3),
            }
        )
    return out


CJK = "㐀-鿿豈-﫿"
HALF_TO_FULL = {",": "，", "!": "！", "?": "？", ":": "：", ";": "；"}
PUNCT_AFTER_CJK = re.compile(rf"(?<=[{CJK}])([,!?:;])|([,!?:;])(?=[{CJK}])")
PERIOD_AFTER_CJK = re.compile(rf"(?<=[{CJK}])\.$")


FULLWIDTH_DIGIT = re.compile("[\uff10-\uff19]")
STRAY_DIGIT = re.compile(rf"(?<=[{CJK}])[\uff10-\uff19](?=[{CJK}]|$)")


def fullwidth_punct(text: str) -> str:
    """中文字後面的半形標點改成全形（台灣慣用）；英數字之間的不動，例如 3.5、v1.2。
    保險：模型偶爾把全形逗號吐成全形數字（夾在中文之間的「７」），改回逗號；其他全形數字改成半形。"""
    text = STRAY_DIGIT.sub("，", text)
    text = FULLWIDTH_DIGIT.sub(lambda m: chr(ord(m.group(0)) - 0xFEE0), text)
    text = PUNCT_AFTER_CJK.sub(lambda m: HALF_TO_FULL[m.group(1) or m.group(2)], text)
    return PERIOD_AFTER_CJK.sub("。", text)


def fix_stray_digits(words: list[dict]) -> list[dict]:
    """單獨成字的全形數字夾在中文字之間（模型把逗號吐成「７」）：併回前一個字當逗號"""
    out: list[dict] = []
    for i, w in enumerate(words):
        t = w["text"].strip()
        nxt = words[i + 1]["text"] if i + 1 < len(words) else ""
        if out and FULLWIDTH_DIGIT.fullmatch(t) and re.search(rf"[{CJK}]$", out[-1]["text"]) and (not nxt or re.match(rf"\s*[{CJK}]", nxt)):
            out[-1]["text"] += "，"
            out[-1]["end"] = max(out[-1]["end"], w["end"])
            continue
        out.append(w)
    return out


def is_hallucination(seg: dict) -> bool:
    text = seg.get("text", "").strip()
    if not text:
        return True
    no_speech = seg.get("no_speech_prob", 0)
    if STRONG_HALLUCINATION.search(text):
        return True
    if WEAK_HALLUCINATION.match(text) and no_speech > 0.3:
        return True
    # 模型自己也認為不是說話、而且信心很低
    return no_speech > 0.6 and seg.get("avg_logprob", 0) < -1.0


STRONG, ANY = "。！？!?…", "。！？!?…，、,；："


def rejoin(segments: list[dict], pause: float = 0.6, few: int = 3) -> None:
    """Whisper 的分段點常落在詞中間（「回公｜司」「住家商｜辦」）：把落單的幾個字搬回它該在的那一段"""
    for a, b in zip(segments, segments[1:]):
        x, y = a["words"], b["words"]
        if not x or not y or y[0]["start"] - x[-1]["end"] > 0.15 or x[-1]["text"][-1] in STRONG:
            continue
        # 前一段最後落單幾個字、後一段開頭落單幾個字；整段都是的不算落單
        back = next((n for n in range(1, len(x)) if x[-n - 1]["text"][-1] in STRONG or x[-n]["start"] - x[-n - 1]["end"] > pause), 0)
        ahead = 0 if x[-1]["text"][-1] in ANY else next((n for n in range(1, len(y)) if y[n - 1]["text"][-1] in ANY or y[n]["start"] - y[n - 1]["end"] > pause), 0)
        if 0 < ahead <= few and not 0 < back <= ahead:
            a["words"], b["words"] = x + y[:ahead], y[ahead:]
        elif 0 < back <= few:
            a["words"], b["words"] = x[:-back], x[-back:] + y
    for s in segments:
        s.update(start=s["words"][0]["start"], end=s["words"][-1]["end"], text="".join(w["text"] for w in s["words"]))


def tidy(raw: list[dict], convert: str = "s2twp") -> tuple[list[dict], int]:
    """Whisper 的原始結果（電腦的 mlx-whisper 或手機的 WhisperKit，格式一樣）→ 去幻覺句、合併英文、轉繁體、標點改全形"""
    cc = make_converter(convert)
    segments = []
    dropped = 0
    for seg in raw:
        if is_hallucination(seg):
            dropped += 1
            continue
        words = fix_stray_digits(merge_subwords(seg.get("words", [])))
        if not words:
            continue
        convert_words(cc, words)
        for w in words:
            w["text"] = fullwidth_punct(w["text"])
        segments.append(
            {
                "start": round(float(seg["start"]), 3),
                "end": round(float(seg["end"]), 3),
                "text": "".join(w["text"] for w in words),
                "words": words,
            }
        )
    rejoin(segments)
    return segments, dropped


def listen(args) -> dict:
    """在這台電腦上轉錄"""
    print(f"DURATION {audio_duration(args.audio):.3f}", flush=True)

    # 專有名詞寫成句子：「專有名詞：A、B」這種清單格式會讓模型把逗號吐成「７」（全形逗號和全形 7 只差最後一個位元組）
    prompt = BASE_PROMPT.rstrip("。") + (f"，會提到{args.prompt}。" if args.prompt else "。")
    if on_cpu():
        return listen_on_cpu(args.audio, args.model, args.language, prompt)
    import mlx_whisper

    return mlx_whisper.transcribe(
        args.audio,
        path_or_hf_repo=args.model,
        language=args.language,
        word_timestamps=True,
        initial_prompt=prompt,
        condition_on_previous_text=False,
        hallucination_silence_threshold=2.0,
        verbose=True,
    )


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--audio", default="", help="16kHz 單聲道 wav")
    ap.add_argument("--raw", default="", help="手機轉好的原始結果（{segments: [{start, end, no_speech_prob, avg_logprob, text, words: [{word, start, end, probability}]}]}）：只整理、不重新轉錄")
    ap.add_argument("--out", required=True, help="輸出 JSON 路徑")
    ap.add_argument("--model", default=DEFAULT_MODEL)
    ap.add_argument("--language", default="zh")
    ap.add_argument("--prompt", default="", help="附加在提示詞後面的專有名詞")
    ap.add_argument("--convert", default="s2twp", help="OpenCC 設定；none 表示不轉換")
    ap.add_argument("--script", default="", help="稿子 JSON（[{text, start, dur}]）：字幕用稿子的字，時間對齊 Whisper")
    args = ap.parse_args()

    if not args.audio and not args.raw:
        ap.error("要給 --audio 或 --raw")
    if args.raw:
        with open(args.raw, encoding="utf-8") as f:
            result = json.load(f)
    else:
        result = listen(args)
    segments, dropped = tidy(result.get("segments", []), args.convert)

    aligned = False
    if args.script:
        from media_ai.script_align import align_script

        with open(args.script, encoding="utf-8") as f:
            lines = json.load(f)
        segments = align_script(lines, segments)
        aligned = True
        print(f"SCRIPT {len(lines)} 句照稿子對齊", flush=True)

    out = {
        "model": result.get("model") or args.model,
        "script_aligned": aligned,
        "language": result.get("language", args.language),
        "duration": result.get("duration") or audio_duration(args.audio),
        "dropped": dropped,
        "segments": segments,
    }
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    print("DONE", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
