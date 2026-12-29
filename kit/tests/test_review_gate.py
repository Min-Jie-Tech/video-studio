"""成品的審片關卡（kit/review_cut.py 的 check_review）：審片沒過不能交片"""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
import review_cut  # noqa: E402


class ReviewGate(unittest.TestCase):
    def verdict(self, text, waivers=None):
        with tempfile.TemporaryDirectory() as d:
            if text is not None:
                os.makedirs(os.path.join(d, 'qa'))
                with open(os.path.join(d, 'qa', 'review.md'), 'w', encoding='utf-8') as f:
                    f.write(text)
            got = []
            review_cut.check_review(d, waivers or {}, lambda group, ok, msg, level: got.append('pass' if ok else level))
            return got

    def test_not_passed_blocks(self):
        for line in ('判定：不通過（自動品檢未過；看圖後另有要改的地方）', '**判定：不通過**（怎麼改見下面）', '- 判定: 不通過'):
            self.assertEqual(self.verdict(f'# 審片：第三支（v17 預覽版）\n\n{line}\n平均：3.6／5\n'), ['fail'], line)

    def test_passed(self):
        self.assertEqual(self.verdict('# 審片：第三支\n\n判定：通過\n平均：4.3／5\n\n前一版判定不通過的地方都改好了\n'), ['pass'])

    def test_never_reviewed_only_warns(self):              # 使用者可以說不用審
        self.assertEqual(self.verdict(None), ['warn'])
        self.assertEqual(self.verdict('寫到一半'), ['warn'])

    def test_user_accepts_what_is_left(self):
        bad = '判定：不通過\n'
        self.assertEqual(self.verdict(bad, {'審片沒過': '他說「標題這樣就好，先給我」'}), ['warn'])   # write_report 會把它算成放行
        self.assertEqual(self.verdict(bad, {'長度': '他要留完整內容'}), ['fail'])


if __name__ == '__main__':
    unittest.main()
