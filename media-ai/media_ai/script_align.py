"""照稿子對齊：AI 配音的片，字幕的字用稿子，時間用 Whisper 聽到的字對齊。

為什麼：Whisper 每 30 秒一個窗，窗的邊界常常吃掉一整句（2026-12-16「RO水通道蛋白原理」在 28 秒、59 秒各漏一句），
同音字也會聽錯（膜→模、脂質→紙質）。AI 配音本來就有逐字稿和每句的時間（voice/timing.json），
所以只拿 Whisper 的時間，不拿它的字。

輸入：
  lines：[{text, start, dur}]，start、dur 是秒（相對於這段音訊的開頭）；dur 含句尾留白
  segments：transcribe.py 整理好的 Whisper 結果 [{start, end, text, words: [{text, start, end, p}]}]
輸出：一句稿子一段 segment，格式和 transcribe.py 一樣；每個中文字一個 word，英數字連在一起算一個 word，標點黏在前一個字後面。
對齊：整份稿子和整份 Whisper 的字（去掉標點）做最長相同子序列，對到的字拿 Whisper 的時間（同一個 word 裡的字平均分）；
      對不到的字（聽錯、漏掉），在同一句裡前後對到的字之間平均分；整句都沒對到，就平均分在那句的時間裡。
      對到的時間跑出那句的範圍（前後各 0.4 秒）就不算。
"""

from __future__ import annotations

import difflib
import re

TOKEN = re.compile(r"[A-Za-z0-9]+|[^\sA-Za-z0-9]")
WORD_CHAR = re.compile(r"\w")
SLACK = 0.4          # 對到的字可以超出那句時間多少秒
TAIL = 0.9           # 整句沒對到時，假設前 90% 的時間在講話（後面是句尾留白）
P_MATCHED, P_FILLED = 1.0, 0.5


def tokens(text: str) -> list[str]:
    """稿子的字切成 word：中文一個字一個、英數字連在一起、標點黏在前一個 word 後面（句首的標點丟掉）"""
    out: list[str] = []
    for m in TOKEN.finditer(text):
        s = m.group()
        if not WORD_CHAR.match(s):
            if out:
                out[-1] += s
            continue
        out.append(s)
    return out


def _key(s: str) -> str:
    return "".join(ch for ch in s.lower() if WORD_CHAR.match(ch))


def _whisper_chars(segments: list[dict]) -> list[tuple[str, float, float]]:
    """Whisper 的字拆成一個個字元，時間在 word 裡平均分"""
    out = []
    for seg in segments:
        for w in seg.get("words", []):
            k = _key(w["text"])
            if not k:
                continue
            s, e = float(w["start"]), float(w["end"])
            step = (e - s) / len(k)
            for i, ch in enumerate(k):
                out.append((ch, s + step * i, s + step * (i + 1)))
    return out


def align_script(lines: list[dict], segments: list[dict]) -> list[dict]:
    heard = _whisper_chars(segments)
    # 稿子的每個字元：(第幾句, 第幾個 word, 字元)
    script_tokens = [tokens(l["text"]) for l in lines]
    chars: list[tuple[int, int, str]] = []
    for li, toks in enumerate(script_tokens):
        for ti, tok in enumerate(toks):
            for ch in _key(tok):
                chars.append((li, ti, ch))
    times: list[tuple[float, float] | None] = [None] * len(chars)
    sm = difflib.SequenceMatcher(None, [c[2] for c in chars], [h[0] for h in heard], autojunk=False)
    for a, b, n in sm.get_matching_blocks():
        for k in range(n):
            li = chars[a + k][0]
            lo, hi = lines[li]["start"] - SLACK, lines[li]["start"] + lines[li]["dur"] + SLACK
            _, s, e = heard[b + k]
            if lo <= s <= hi:
                times[a + k] = (s, e)

    out = []
    pos = 0
    for li, line in enumerate(lines):
        n = sum(len(_key(t)) for t in script_tokens[li])
        idx = list(range(pos, pos + n))
        pos += n
        if not n:
            continue
        start = float(line["start"])
        end = start + float(line["dur"])
        known = [(i, times[i]) for i in idx if times[i] is not None]
        speech_end = max([t[1] for _, t in known], default=start + float(line["dur"]) * TAIL)
        # 錨點：句首、對到的字、講話結束
        anchors = [(idx[0] - 1, (start, start))] + known + [(idx[-1] + 1, (speech_end, speech_end))]
        char_t: dict[int, tuple[float, float, bool]] = {i: (t[0], t[1], True) for i, t in known}
        for (ia, ta), (ib, tb) in zip(anchors, anchors[1:]):
            gap = ib - ia - 1
            if gap <= 0:
                continue
            t0, t1 = ta[1], max(ta[1], tb[0])
            step = (t1 - t0) / gap
            for k in range(gap):
                char_t[ia + 1 + k] = (t0 + step * k, t0 + step * (k + 1), False)
        # 字元 → word
        words = []
        ci = idx[0]
        prev_end = start
        for tok in script_tokens[li]:
            m = len(_key(tok))
            parts = [char_t[ci + k] for k in range(m)]
            ci += m
            s = max(prev_end, min(p[0] for p in parts))
            e = max(s + 0.02, max(p[1] for p in parts))
            prev_end = e
            words.append({"text": tok, "start": round(s, 3), "end": round(min(e, end + SLACK), 3),
                          "p": P_MATCHED if all(p[2] for p in parts) else P_FILLED})
        out.append({"start": words[0]["start"], "end": words[-1]["end"], "text": "".join(w["text"] for w in words), "words": words})
    return out
