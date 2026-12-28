import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from media_ai.transcribe import rejoin, tidy  # noqa: E402


def seg(words, **more):
    return {"start": words[0][1], "end": words[-1][2], "text": "".join(w[0] for w in words), "words": [{"word": w, "start": a, "end": b, "probability": 0.9} for w, a, b in words], **more}


def test_phone_result_is_tidied_like_the_computer():
    raw = [
        seg([("用", 0, 0.2), (" C", 0.2, 0.3), ("la", 0.3, 0.4), ("ude", 0.4, 0.5), ("软", 0.6, 0.7), ("件,", 0.7, 0.9)]),
        seg([("請不吝點贊訂閱轉發打賞", 2.0, 3.0)]),
    ]
    segments, dropped = tidy(raw)
    assert dropped == 1
    assert [w["text"] for w in segments[0]["words"]] == ["用", "Claude", "軟", "體，"]
    assert segments[0]["text"] == "用Claude軟體，"
    assert segments[0]["words"][1] == {"text": "Claude", "start": 0.2, "end": 0.5, "p": 0.9}


def test_boundary_inside_a_word_moves_to_the_pause():
    def s(text, start):
        words = [{"text": t, "start": round(start + i * 0.1, 2), "end": round(start + i * 0.1 + 0.1, 2)} for i, t in enumerate(text)]
        return words
    segs = [{"words": s(["有", "一", "堆。"], 0) + s(["回", "公"], 2)}, {"words": s(["司", "還", "要", "改", "檔", "名。"], 2.2) }, {"words": s(["做", "住", "家", "商"], 4)}, {"words": s(["辦，", "都", "可", "以", "找", "他"], 4.4)}, {"words": s(["對。"], 9)}]
    rejoin(segs)
    assert [x["text"] for x in segs] == ["有一堆。", "回公司還要改檔名。", "做住家商辦，", "都可以找他", "對。"]
    assert (segs[1]["start"], segs[2]["end"]) == (2, 4.5)


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("ok", name)
