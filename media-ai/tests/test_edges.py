"""edges.py 不用模型的部分：python -m pytest，或直接 python tests/test_edges.py"""
import json
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from media_ai.edges import CpuListener, HOP, RATE, Answers, candidates, loudness, measure, pick, pull_out_pauses, split_glued, trim_heads, trim_tails, valley


def word(text, start, end, **more):
    return {"text": text, "start": start, "end": end, **more}


def tone(*spans, total=4.0):
    """這幾段有聲音，其他是很小的雜訊"""
    rng = np.random.default_rng(1)
    x = rng.normal(0, 0.002, int(total * RATE)).astype(np.float32)
    for a, b in spans:
        x[int(a * RATE) : int(b * RATE)] += rng.normal(0, 0.2, int(b * RATE) - int(a * RATE)).astype(np.float32)
    return x


def test_split_glued_only_filler():
    ws = [word("那我們", 1.0, 1.6), word("那個", 2.0, 2.3), word("那麼", 2.3, 2.6)]
    split_glued(ws)
    assert [w["text"] for w in ws] == ["那", "我們", "那個", "那麼"]
    assert ws[0]["end"] == ws[1]["start"] == 1.2


def test_pause_inside_word_goes_back_between_words():
    db = loudness(tone((0.5, 1.0), (1.6, 2.4)))
    ws = [word("了", 0.7, 1.0), word("那", 1.0, 1.8), word("他們", 1.8, 2.4)]
    assert pull_out_pauses(ws, db) == 1
    assert abs(ws[1]["start"] - 1.6) < 0.03 and ws[0]["end"] <= 1.05


def test_word_that_is_almost_all_pause():
    db = loudness(tone((0.5, 1.03), (1.45, 2.4)))
    ws = [word("的", 0.7, 1.0), word("統", 1.0, 1.5), word("包", 1.5, 1.9)]
    pull_out_pauses(ws, db)
    assert abs(ws[1]["start"] - 1.45) < 0.03
    assert ws[0]["end"] <= ws[1]["start"] < ws[1]["end"] <= ws[2]["start"] < ws[2]["end"]


def test_pause_in_the_middle_of_a_word():
    """「今天（氣音）…出了」：停頓夾在「出」中間，字從停頓後面開始，前面的聲音留給「今天」"""
    db = loudness(np.concatenate([tone((0.5, 1.0), total=1.0), 0.2 * tone((0.0, 0.4), total=0.4), tone((0.6, 1.6), total=2.6)]))
    ws = [word("今天", 0.5, 1.0), word("出", 1.0, 2.15), word("了", 2.15, 2.4)]
    assert pull_out_pauses(ws, db) == 1
    assert abs(ws[0]["end"] - 1.4) < 0.04 and abs(ws[1]["start"] - 2.0) < 0.04
    assert ws[1]["end"] == ws[2]["start"] == 2.15


def test_pause_in_the_middle_word_is_before_it():
    """停頓後面短到唸不完三個字：字在前面，後面的聲音是下一個字的開頭"""
    db = loudness(tone((0.5, 1.3), (1.65, 2.4)))
    ws = [word("看", 0.7, 1.0), word("如果你", 1.0, 1.75), word("今天", 1.75, 2.1)]
    assert pull_out_pauses(ws, db) == 1
    assert ws[0]["end"] == 1.0 and abs(ws[1]["end"] - 1.3) < 0.04 and abs(ws[2]["start"] - 1.65) < 0.04


def test_pause_in_the_middle_keeps_every_sound():
    """隔壁的字沒有緊接著，那段聲音沒有字認領就會被剪掉：不動"""
    db = loudness(tone((0.4, 0.6), (1.0, 1.4), (2.0, 2.6)))
    ws = [word("好", 0.4, 0.6), word("出", 1.0, 2.15), word("了", 2.15, 2.4)]
    assert pull_out_pauses(ws, db) == 0 and ws[1]["start"] == 1.0
    # 很短的停頓（塞音前面本來就會停一下）也不動
    db = loudness(tone((0.5, 1.4), (1.57, 2.4)))
    ws = [word("的", 0.7, 1.0), word("品", 1.0, 1.75), word("牌", 1.75, 2.0)]
    assert pull_out_pauses(ws, db) == 0


def breathy(*parts):
    """(秒數, 大小) 接起來：講話 1、氣音 0.02（小 34 dB，比安靜線大聲）、安靜 0。底噪很小，像在安靜的房間錄"""
    rng = np.random.default_rng(1)
    return np.concatenate([rng.normal(0, max(0.2 * size, 0.0004), int(round(sec * RATE))).astype(np.float32) for sec, size in parts])


def test_breath_after_a_word_is_a_pause():
    """「內容（氣音 0.4 秒）…導致」：氣音比安靜線大聲，還是停頓，字在講完的地方結束"""
    db = loudness(breathy((1.0, 1), (0.4, 0.02), (0.3, 0), (1.5, 1)))
    ws = [word("內", 0.5, 0.75), word("容", 0.75, 1.4), word("導", 1.7, 1.9), word("致", 1.9, 2.1)]
    assert trim_tails(ws, db) == 1
    assert abs(ws[1]["end"] - 1.03) < 0.03 and ws[0]["end"] == 0.75 and ws[2]["start"] == 1.7
    assert trim_tails(ws, db) == 0


def test_breath_and_a_short_silence_inside_a_word():
    """「性（氣音）（安靜 0.1 秒）跟」：真的安靜的很短，加上氣音就是停頓；「跟」從出聲的地方開始"""
    db = loudness(breathy((0.5, 0), (0.5, 1), (0.35, 0.02), (0.1, 0), (1.5, 1)))
    ws = [word("性", 0.7, 0.95), word("跟", 0.95, 1.8), word("輸出", 1.8, 2.2)]
    assert pull_out_pauses(ws, db) == 1
    assert abs(ws[0]["end"] - 1.0) < 0.03 and abs(ws[1]["start"] - 1.45) < 0.03
    # 「特地」中間閉口 0.1 秒：不是停頓
    db = loudness(breathy((0.5, 0), (0.5, 1), (0.05, 0.02), (0.1, 0), (1.5, 1)))
    ws = [word("特地", 0.8, 1.4), word("指出", 1.4, 1.9)]
    assert pull_out_pauses(ws, db) == 0


def test_soft_start_of_the_next_word_is_kept():
    """「的…是」：「是」的字頭（ㄕ）和氣音一樣小聲，在安靜後面，要留給「是」"""
    db = loudness(breathy((1.0, 1), (0.3, 0), (0.12, 0.02), (1.5, 1)))
    ws = [word("的", 0.7, 1.0), word("是", 1.0, 1.7), word("要", 1.7, 1.9)]
    assert pull_out_pauses(ws, db) == 1
    assert abs(ws[1]["start"] - 1.3) < 0.03
    trim_heads(ws, db), trim_tails(ws, db)
    assert ws[1]["start"] < 1.32


def test_word_placed_in_the_middle_of_a_long_pause():
    """「的……所以在」：「所以」整個被標在停頓裡，靠到「在」前面，前面的停頓才剪得掉"""
    db = loudness(breathy((1.0, 1), (0.9, 0), (1.0, 1)))
    ws = [word("的", 0.7, 1.0), word("所以", 1.1, 1.5), word("在", 1.5, 2.1)]
    pull_out_pauses(ws, db), trim_heads(ws, db), trim_tails(ws, db)
    assert abs(ws[2]["start"] - 1.88) < 0.03 and ws[1]["end"] == ws[2]["start"] and abs(ws[1]["start"] - 1.8) < 0.03


def test_short_word_after_pause_starts_at_its_sound():
    db = loudness(tone((0.5, 1.0), (1.4, 2.4)))
    ws = [word("我們的", 0.5, 1.0), word("老", 1.25, 1.48), word("闆", 1.48, 1.7)]
    assert trim_heads(ws, db) == 1
    assert 1.34 < ws[1]["start"] < 1.4 and ws[1]["end"] == 1.48 and ws[2]["start"] == 1.48
    assert trim_heads(ws, db) == 0


def test_candidates_head_and_mid():
    ws = [word("我們", 0, 0.3, head=True), word("來", 0.3, 0.5), word("參加", 0.5, 0.9), word("那", 1.4, 1.6), word("他們", 1.6, 2.0), word("那", 2.0, 2.1), word("天", 2.1, 2.3)]
    assert [(t, h) for _, _, t, h in candidates(ws)] == [("來", False), ("那", True)]


def test_word_ending_in_lai_is_not_a_filler():
    """「隔天就會再來。」「收藏起來」：後面有停頓、或是一句的最後，就不是多講的「來」"""
    ws = [word("會", 0, 0.2, head=True), word("再", 0.2, 0.4), word("來", 0.4, 0.7), word("這", 1.5, 1.7), word("起", 1.7, 1.9), word("來", 1.9, 2.1), word("我們", 2.1, 2.4, head=True)]
    assert candidates(ws) == []
    ws = [word("拍照", 0, 0.4, head=True), word("來", 0.4, 0.6), word("恭喜", 0.6, 1.0)]
    assert [(t, h) for _, _, t, h in candidates(ws)] == [("來", False)]


def test_pick_earliest_clean_point():
    t = np.arange(1.0, 1.6, 0.04)
    db = np.full(300, -15.0)
    have = np.where(t < 1.2, -1.0, -12.0)
    gone = np.where(t < 1.2, -5.0, -1.0)
    late = np.where(t < 1.4, -9.0, -0.5)
    assert abs(pick(t, have, gone, late, db) - 1.2) < 0.05
    assert pick(t, have, have - 1, late, db) is None


class Fake:
    """假的模型：1.30 秒以前開始聽就有「那」，1.45 秒以後「他」被切掉"""

    step, pick, stages = 0.04, staticmethod(pick), ((3.0, 200), (4.0, 300))

    def hear(self, times, seconds, frames):
        return times

    def hopeless(self, stage, *scores):
        return False

    def rate(self, texts, t):
        return [self.score(x, t) for x in texts]

    def score(self, text, t):
        if text.startswith("那"):
            return np.where(t < 1.28, -1.0, -12.0)
        return np.where((t >= 1.28) & (t < 1.45), -1.0, -9.0) if text.startswith("他") else np.where(t >= 1.45, -1.0, -10.0)


def test_measure_marks_and_keeps_order():
    db = loudness(tone((0.2, 0.8), (1.1, 2.4)))
    ws = [word("了", 0.5, 0.8, head=True), word("那", 0.8, 1.35), word("他們", 1.35, 1.7), word("現在", 1.7, 2.2)]
    pull_out_pauses(ws, db)
    found = measure(ws, db, Fake())
    assert [f["ok"] for f in found] == [True] and ws[1]["filler"] == "head"
    assert abs(ws[1]["end"] - 1.3) < 0.06 and ws[1]["end"] == ws[2]["start"]
    assert all(a["end"] <= b["start"] + 1e-9 and b["start"] < b["end"] for a, b in zip(ws, ws[1:]))
    assert HOP == 0.01


def test_pause_after_filler_is_not_given_to_the_next_word():
    """「那……他們」：停頓要留在兩個字中間，不然去停頓時剪不到"""

    class Slow(Fake):
        """那 1.1–1.4，停到 2.0 才說「他們」：1.4 到 2.0 哪裡開始聽都是乾淨的"""

        def score(self, text, t):
            if text.startswith("那"):
                return np.where(t < 1.38, -1.0, -12.0)
            return np.where((t >= 1.38) & (t < 2.1), -1.0, -9.0) if text.startswith("他") else np.where(t >= 2.1, -1.0, -10.0)

    db = loudness(tone((0.2, 0.8), (1.1, 1.4), (2.0, 3.0)))
    ws = [word("了", 0.5, 0.8, head=True), word("那", 1.1, 1.42), word("他們", 1.98, 2.4), word("現在", 2.4, 3.0)]
    found = measure(ws, db, Slow())
    assert found[0]["ok"] and 1.35 < ws[1]["end"] < 1.6
    assert 1.94 < ws[2]["start"] < 2.02 and ws[2]["end"] == 2.4
    assert ws[2]["start"] - ws[1]["end"] > 0.35


def test_phone_answers_give_the_same_cut():
    """手機當耳朵：第一次只列出要問什麼，答完再算，結果和直接聽一樣"""
    db = loudness(tone((0.2, 0.8), (1.1, 2.4)))

    def fresh():
        ws = [word("了", 0.5, 0.8, head=True), word("那", 0.8, 1.35), word("他們", 1.35, 1.7), word("現在", 1.7, 2.2)]
        pull_out_pauses(ws, db)
        return ws

    want, got = fresh(), fresh()
    measure(want, db, Fake())
    first = Answers({})
    measure(got, db, first)
    assert len(first.asks) == 1 and "那他们现在" in first.asks[0]["texts"]
    answers = {q["id"]: {t: list(Fake().score(t.replace("们", "們").replace("现", "現"), np.array(q["times"]))) for t in q["texts"]} for q in json.loads(json.dumps(first.asks))}
    got, again = fresh(), Answers(answers)
    measure(got, db, again)
    assert not again.asks and [w["text"] for w in got] == [w["text"] for w in want]
    # 手機每 0.08 秒聽一次、切在最安靜的地方：這裡整段一樣大聲，落在「那」結束到「他」開始之間就對
    assert 1.26 <= got[1]["end"] <= 1.46 and got[1]["filler"] == "head"


def test_phone_listens_alone_only_when_together_fails():
    """一起聽量不出來：同一題改成單獨聽；單獨聽過的不再問一次"""
    db = loudness(tone((0.2, 0.8), (1.1, 2.4)))

    def ask(answers):
        ws = [word("了", 0.5, 0.8, head=True), word("那", 0.8, 1.35), word("他們", 1.35, 1.7), word("現在", 1.7, 2.2)]
        pull_out_pauses(ws, db)
        ear = Answers(answers)
        return measure(ws, db, ear), ear.asks

    _, (first,) = ask({})
    assert first["together"] and first["gone"] == ["他們現在", "他们现在"] and first["win"] == 2.4
    unsure = {first["id"]: {t: [-5.0] * len(first["times"]) for t in first["texts"]}}
    _, (second,) = ask(unsure)
    # 一起聽只贏一點點，也不採用
    weak = {first["id"]: {t: [-1.0 if t in first["gone"] else -4.0] * len(first["times"]) for t in first["texts"]}}
    assert ask(weak)[1] == [second] and second["win"] == 1.5
    assert not second["together"] and second["seconds"] == 3 and second["times"] == first["times"] and second["id"] != first["id"]
    good = {t: list(Fake().score(t.replace("们", "們"), np.array(second["times"]))) for t in second["texts"]}
    found, left = ask({**unsure, second["id"]: good})
    assert not left and found[0]["ok"]
    assert ask({second["id"]: good}) == (found, [])
    # 單獨聽有一點點像、但不夠確定：再聽長一點；完全不像：不再問
    close = {t: [-4.0 if t in second["gone"] else -5.0] * len(second["times"]) for t in second["texts"]}
    _, (third,) = ask({**unsure, second["id"]: close})
    assert third["seconds"] == 4 and not third["together"]
    never = {t: [-9.0 if t in second["gone"] else -5.0] * len(second["times"]) for t in second["texts"]}
    found, left = ask({**unsure, second["id"]: never})
    assert not left and not found[0]["ok"]


def test_valley_cuts_at_the_quietest_point():
    t = np.arange(1.0, 1.6, 0.08)
    db = np.full(300, -15.0)
    db[127] = -30  # 兩個字中間
    db[150] = -40  # 下一個字裡面更安靜的地方，不能切
    gone = np.where((t > 1.15) & (t < 1.4), -1.0, -9.0)
    assert valley(t, np.where(t < 1.2, -1.0, -10.0), gone, np.where(t < 1.4, -9.0, -1.0), db) == 1.27


def test_cloud_listens_to_fewer_points_and_cuts_the_same():
    """雲端先隔幾個聽、再補邊界附近：切在同一點，重聽的次數少很多"""

    class Sparse(CpuListener):
        def __init__(self):
            self.heard = 0

        def encode(self, times, seconds, frames):
            self.heard += len(times)
            return times

        def score(self, text, times):
            return {"有": np.where(times < 1.3, -1.0, -9.0), "剛好": np.where((times >= 1.3) & (times < 1.6), -1.0, -9.0), "晚了": np.where(times >= 1.6, -1.0, -9.0)}[text]

    times, db = np.arange(1.0, 2.2, 0.04), np.full(400, -15.0)
    ear = Sparse()
    sparse = ear.rate(["有", "剛好", "晚了"], ear.hear(times, 3.0, 200))
    full = [ear.score(t, times) for t in ("有", "剛好", "晚了")]
    assert abs(pick(times, *sparse, db) - pick(times, *full, db)) < 1e-9
    assert ear.heard <= len(times) * 0.6
    assert CpuListener.hopeless(None, full[0], full[0] - 5, full[2])


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("過", name)
