"""photo.py 分人的部分（不用真的照片）：python -m pytest，或直接 python tests/test_photo.py"""
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from media_ai.photo import box_of, head_of, split_people


def block(x, y, w, h, value=1.0):
    m = np.zeros((400, 300), np.float32)
    m[y : y + h, x : x + w] = value
    return m


def test_sign_goes_to_the_one_it_looks_like():
    # 牌子在分人遮罩裡只有兩成的分數，但比隔壁的人高
    a, b = block(40, 100, 60, 200), block(200, 100, 60, 200)
    sign = block(100, 180, 60, 60)
    got = split_people([np.maximum(a, sign * 0.2), np.maximum(b, sign * 0.04)], [((a + b + sign) > 0).astype(np.float32)], np.maximum(a, b))
    assert len(got) == 2
    assert got[0][200, 130] and not got[1][200, 130]


def test_two_far_people_in_one_mask():
    a, b = block(30, 100, 50, 200), block(230, 150, 50, 150)
    got = split_people([a + b], [a, b], a + b)
    assert [round(box_of(m)[0], 2) for m in got] == [0.1, 0.77]


def test_missed_person_comes_from_subjects():
    a, b, chair = block(30, 100, 50, 200), block(230, 150, 50, 150), block(120, 300, 50, 60)
    got = split_people([a], [a, b, chair], a + b)
    assert len(got) == 2  # 椅子不是人


def test_head_uses_face_not_raised_hand():
    body, hand = block(100, 120, 80, 200), block(170, 40, 15, 90)
    assert head_of((body + hand) > 0, [0.4, 0.32, 0.1, 0.08])[1] == 0.3


if __name__ == "__main__":
    for name, fn in list(globals().items()):
        if name.startswith("test_"):
            fn()
            print("過", name)
