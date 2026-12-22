"""照稿子對齊的測試：uv run --project media-ai python -m unittest discover -s media-ai/tests"""

import os
import sys
import unittest

sys.path.insert(0, os.path.join(os.path.dirname(__file__), ".."))

from media_ai.script_align import align_script, tokens  # noqa: E402


def seg(words):
    return {"start": words[0][1], "end": words[-1][2], "text": "".join(w[0] for w in words),
            "words": [{"text": t, "start": s, "end": e, "p": 0.9} for t, s, e in words]}


class TokensTest(unittest.TestCase):
    def test_cjk_ascii_punct(self):
        self.assertEqual(tokens("先看一般的 RO。"), ["先", "看", "一", "般", "的", "RO。"])
        self.assertEqual(tokens("拿了 2003 年諾貝爾獎！"), ["拿", "了", "2003", "年", "諾", "貝", "爾", "獎！"])
        self.assertEqual(tokens("「比較」"), ["比", "較」"])


class AlignTest(unittest.TestCase):
    def test_uses_script_text_and_whisper_times(self):
        lines = [{"text": "加壓把水擠過膜，", "start": 0.0, "dur": 2.0}]
        segs = [seg([("加壓", 0.1, 0.5), ("把水", 0.5, 0.9), ("擠過", 0.9, 1.3), ("模", 1.3, 1.6)])]   # 膜 聽成 模
        out = align_script(lines, segs)
        self.assertEqual(out[0]["text"], "加壓把水擠過膜，")
        w = out[0]["words"]
        self.assertEqual([x["text"] for x in w], ["加", "壓", "把", "水", "擠", "過", "膜，"])
        self.assertAlmostEqual(w[0]["start"], 0.1)
        self.assertAlmostEqual(w[1]["start"], 0.3)       # 「加壓」0.1–0.5 平均分
        self.assertEqual(w[-1]["p"], 0.5)                  # 聽錯的字是補的
        self.assertGreaterEqual(w[-1]["start"], w[-2]["end"])

    def test_missing_line_is_filled_inside_its_time(self):
        # Whisper 整句漏掉第二句（窗的邊界）
        lines = [{"text": "最窄的地方，", "start": 0.0, "dur": 1.5},
                 {"text": "鹽包著一圈水，", "start": 1.5, "dur": 2.0},
                 {"text": "太胖了！", "start": 3.5, "dur": 1.0}]
        segs = [seg([("最窄", 0.05, 0.5), ("的地方", 0.5, 1.3)]), seg([("太胖了", 3.55, 4.2)])]
        out = align_script(lines, segs)
        self.assertEqual([s["text"] for s in out], ["最窄的地方，", "鹽包著一圈水，", "太胖了！"])
        mid = out[1]["words"]
        self.assertEqual(len(mid), 6)
        self.assertGreaterEqual(mid[0]["start"], 1.5)
        self.assertLessEqual(mid[-1]["end"], 1.5 + 2.0 * 0.9 + 1e-6)
        self.assertTrue(all(a["end"] <= b["start"] + 1e-6 for a, b in zip(mid, mid[1:])))
        self.assertTrue(all(x["p"] == 0.5 for x in mid))

    def test_match_outside_line_window_is_ignored(self):
        # 同樣的字出現在別句的時間：不能拿來對
        lines = [{"text": "水", "start": 0.0, "dur": 1.0}, {"text": "好", "start": 1.0, "dur": 1.0}]
        segs = [seg([("好", 5.0, 5.3)])]
        out = align_script(lines, segs)
        self.assertLess(out[1]["words"][0]["start"], 2.5)


if __name__ == "__main__":
    unittest.main()
