"""kit/teaser.py 的測試：預告切的範圍對不對、剪掉的贅字會不會跑回來。"""
import os
import subprocess
import sys
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'kit'))

import teaser  # noqa: E402


def film(clips):
    words = [('W00001', '大家好', 0.2, 1.0), ('W00002', '那', 1.5, 1.7), ('W00003', '十次有九次', 2.0, 2.8), ('W00004', '不是管子壞', 2.8, 3.6), ('W00005', '記得關水', 3.7, 4.5)]
    t = {'media': 'm1', 'words': [{'id': i, 'text': x, 'start': a, 'end': b} for i, x, a, b in words],
         'sentences': [{'id': 'S001', 'from': 0, 'to': 1}, {'id': 'S002', 'from': 1, 'to': 4}, {'id': 'S003', 'from': 4, 'to': 5}]}
    p = {'fps': 30, 'settings': {'padHeadMs': 60, 'padTailMs': 90}, 'media': {'m1': {'durationFrames': 150, 'path': 'x'}},
         'tracks': {'V1': [{'id': f'c{i}', 'media': 'm1', 'in': a, 'out': b} for i, (a, b) in enumerate(clips)]}}
    return p, t


class TeaserTest(unittest.TestCase):
    def test_word_range_stops_between_words(self):
        p, t = film([(0, 150)])
        _, a, b = teaser.resolve([t], 'W00003-W00004')
        # 前面多留 60 毫秒；後面的字只隔 0.1 秒，停在兩個字中間，不會帶到「記」
        self.assertEqual(teaser.spans(p, t, a, b), [[58, 110]])

    def test_removed_words_stay_removed(self):
        p, t = film([(0, 40), (59, 150)])      # 「那」已經剪掉
        _, a, b = teaser.resolve([t], 'S002')
        self.assertEqual(teaser.spans(p, t, a, b), [[59, 110]])

    def test_order_on_the_timeline_does_not_matter(self):
        p, t = film([(84, 150), (59, 84), (0, 40)])
        _, a, b = teaser.resolve([t], 's002')
        self.assertEqual(teaser.spans(p, t, a, b), [[59, 110]])

    def test_says_what_is_wrong(self):
        p, t = film([(0, 40)])
        for ref in ('S099', 'W00004-W00003', 'S001-S002-S003'):
            with self.assertRaises(ValueError):
                teaser.resolve([t], ref)
        with self.assertRaisesRegex(ValueError, '剪掉'):
            teaser.spans(p, t, 2, 4)

    def test_cut_has_exact_frames_and_sound(self):
        tmp = tempfile.mkdtemp()
        src, out = os.path.join(tmp, 'a.mp4'), os.path.join(tmp, 'b.mov')
        subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc=s=108x192:r=30:d=5', '-f', 'lavfi', '-i', 'sine=d=5', '-shortest', src], check=True)
        teaser.cut(src, [[59, 80], [84, 110]], 30, True, out)
        probe = subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames,duration', '-of', 'csv=p=0', out],
                               capture_output=True, text=True, check=True).stdout
        video, audio = [x.split(',') for x in probe.strip().splitlines()]
        self.assertEqual((video[0], video[2]), ('video', '47'))
        self.assertAlmostEqual(float(audio[1]), 47 / 30, delta=0.03)


if __name__ == '__main__':
    unittest.main()
