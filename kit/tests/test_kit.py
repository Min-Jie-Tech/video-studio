"""kit 工具的自動測試（2026-11-27）。在專案根目錄跑：
  uv run --project kit python -m unittest discover -s kit/tests -v
"""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
sys.path.insert(0, os.path.join(ROOT, 'kit'))

import brand_tokens  # noqa: E402
import cleanup  # noqa: E402
import lint_brand  # noqa: E402
import new_brand  # noqa: E402
import qa  # noqa: E402
import review_cut  # noqa: E402


class LintBrandTest(unittest.TestCase):
    def setUp(self):
        self.pal, self.scene, self.fonts = lint_brand.brand()
        self.tmp = tempfile.mkdtemp()

    def write(self, name, text):
        p = os.path.join(self.tmp, name)
        with open(p, 'w', encoding='utf-8') as f:
            f.write(text)
        return p

    def test_hexes_normalizes_short_hex_and_rgb(self):
        found = dict(lint_brand.hexes('a { color: #fff; background: rgba(18, 50, 74, .3); border: #12324a }'))
        self.assertEqual(found['#fff'], '#FFFFFF')
        self.assertEqual(found['rgba(18, 50, 74)'], '#12324A')
        self.assertEqual(found['#12324a'], '#12324A')

    def test_palette_colors_pass_and_others_fail(self):
        ok = self.write('ok.html', '<style>a{color:#12324A;background:rgba(0,124,138,.5);font-family:var(--oc-font)}</style>')
        bad = self.write('bad.html', '<style>a{color:#FF00FF;font-family:Arial}</style>')
        self.assertEqual(lint_brand.check_file(ok, self.pal, self.scene, self.fonts, allow_scene=True), [])
        problems = lint_brand.check_file(bad, self.pal, self.scene, self.fonts, allow_scene=True)
        self.assertTrue(any('#FF00FF' in p for p in problems))
        self.assertTrue(any('arial' in p for p in problems))

    def test_scene_colors_only_allowed_in_pain(self):
        alert = self.pal['alert']
        p = self.write('shots.json', json.dumps({'tag': alert}))
        self.assertEqual(lint_brand.check_file(p, self.pal, self.scene, self.fonts, allow_scene=True), [])
        self.assertTrue(lint_brand.check_file(p, self.pal, self.scene, self.fonts, allow_scene=False))

    def test_comments_are_ignored(self):
        p = self.write('c.html', '<!-- #FF00FF --><style>/* #00FF00 */ a{color:#12324A}</style>')
        self.assertEqual(lint_brand.check_file(p, self.pal, self.scene, self.fonts, allow_scene=True), [])

    def test_kit_templates_pass(self):
        self.assertEqual(lint_brand.check_kit(), [])


class BrandTokensTest(unittest.TestCase):
    def test_tokens_are_up_to_date(self):
        css, js = brand_tokens.build()
        self.assertEqual(open(os.path.join(ROOT, 'kit', 'motion', 'tokens.css'), encoding='utf-8').read(), css)
        self.assertEqual(open(os.path.join(ROOT, 'kit', 'motion', 'tokens.js'), encoding='utf-8').read(), js)

    def test_every_palette_color_has_css_variable(self):
        css, _ = brand_tokens.build()
        for name in brand_tokens.palette(brand_tokens.load()[0]):
            self.assertIn(f'--oc-{name.replace("_", "-")}:', css)


class CleanupTest(unittest.TestCase):
    def test_old_renders_keeps_newest_version(self):
        tmp = tempfile.mkdtemp()
        out = os.path.join(tmp, 'projects', 'p1', 'out')
        os.makedirs(out)
        for f in ['p1-v3.mp4', 'p1-v3-乾淨版.mp4', 'p1-v12.mp4', 'p1-v12-乾淨版.mp4', 'p1-v12-preview.mp4', 'notes.txt']:
            open(os.path.join(out, f), 'w').write('x')
        old_root = cleanup.ROOT
        cleanup.ROOT = tmp
        try:
            picked = sorted(os.path.basename(p) for p in cleanup.old_renders())
        finally:
            cleanup.ROOT = old_root
        self.assertEqual(picked, ['p1-v3-乾淨版.mp4', 'p1-v3.mp4'])

    def test_temp_leftovers_only_old_render_folders(self):
        tmp = tempfile.gettempdir()
        fresh = tempfile.mkdtemp(prefix='kit-frames-')
        old = tempfile.mkdtemp(prefix='talk-')
        other = tempfile.mkdtemp(prefix='unrelated-')
        past = time.time() - 7200
        os.utime(old, (past, past))
        os.utime(other, (past, past))
        found = cleanup.temp_leftovers()
        self.assertIn(old, found)
        self.assertNotIn(fresh, found)
        self.assertNotIn(other, found)
        for d in (fresh, old, other):
            os.rmdir(d)
        self.assertTrue(tmp)


class NewBrandTest(unittest.TestCase):
    def test_palette_is_always_readable(self):
        rgb, contrast = new_brand.rgb, new_brand.contrast
        for main in ('#E4572E', '#FFE600', '#FFFFFF', '#000000', '#71C6D4', '#192D5F'):
            for accent in (None, '#FFC145', '#0A0A40'):
                c, _ = new_brand.palette(rgb(main), rgb(accent) if accent else None)
                self.assertGreaterEqual(contrast(rgb(c['teal']), new_brand.WHITE), 2.95, (main, 'teal'))
                self.assertGreaterEqual(contrast(rgb(c['navy']), new_brand.WHITE), 9.9, (main, 'navy'))
                self.assertGreaterEqual(contrast(rgb(c['sky']), rgb(c['navy'])), 4.4, (main, accent))

    def test_light_main_color_is_reported(self):
        _, notes = new_brand.palette(new_brand.rgb('#FFE600'))
        self.assertTrue(any('太淺' in n for n in notes))
        with self.assertRaises(ValueError):
            new_brand.rgb('red')

    def test_nothing_from_oneclick_leaks(self):
        """疊在 style.yaml 上之後，不能剩下 OneClick 的 logo、LINE、slogan、招牌音、主色"""
        import yaml
        colors, _ = new_brand.palette(new_brand.rgb('#E4572E'))
        pack = new_brand.build_pack('測試店', colors, None, None, 1)
        base = yaml.safe_load(open(os.path.join(ROOT, 'brand', 'style.yaml'), encoding='utf-8'))

        def merge(a, b):
            return {**a, **{k: merge(a[k], v) if isinstance(v, dict) and isinstance(a.get(k), dict) else v for k, v in b.items()}}
        kit = merge(base, pack)['brand_kit']
        kit.pop('font_hand')
        text = json.dumps(kit, ensure_ascii=False).lower()
        for leak in ('oneclick', '沒有做不到', 'sting-01', 'parts.json', '#007c8a', '#12324a', '#bfe5ec'):
            self.assertNotIn(leak, text)


class ReviewCutTest(unittest.TestCase):
    """通用審片（/rough-cut，DESIGN.md 14.14）"""

    def setUp(self):
        self.c = review_cut.load_yaml(os.path.join(ROOT, 'brand', 'quality.yaml'))['general']['checks']
        self.got = []

    def add(self, group, ok, msg, level):
        self.got.append((group, 'pass' if ok else level, msg))

    def bad(self, status):
        return [m for _, s, m in self.got if s == status]

    def props(self, **over):
        word = lambda t, hl=False: {'text': t, 'highlight': hl}   # noqa: E731
        return {'fps': 30, 'width': 1080, 'height': 1920, 'durationInFrames': 180, 'speech': [[0, 170]], 'layoutIssues': [], 'visuals': [], 'pops': [], 'audio': [],
                'video': {'segments': [{'from': 0, 'duration': 90, 'src': 'm1'}, {'from': 90, 'duration': 90, 'src': 'm1'}]},
                'captions': {'pages': [{'start': 0, 'end': 60, 'words': [word('維'), word('修', True), word('孔', True)]},
                                       {'start': 60, 'end': 120, 'words': [word('好')]}, {'start': 120, 'end': 170, 'words': [word('了')]}]}, **over}

    def test_pick_video_newest_version_then_full_and_never_clean(self):
        tmp = tempfile.mkdtemp()
        for f in ('片-v9.mp4', '片-v12-preview.mp4', '片-v12-乾淨版.mp4', '片-v12-preview-乾淨版.mp4', '片-cover.png'):
            open(os.path.join(tmp, f), 'w').close()
        self.assertEqual(review_cut.pick_video(tmp), (os.path.join(tmp, '片-v12-preview.mp4'), 12, True))
        open(os.path.join(tmp, '片-v12.mp4'), 'w').close()
        self.assertEqual(review_cut.pick_video(tmp)[1:], (12, False))
        self.assertIsNone(review_cut.pick_video(tempfile.mkdtemp()))

    def test_only_cover_edits_do_not_make_the_video_stale(self):
        log = [{'version': 5, 'op': 'cut'}, {'version': 6, 'op': 'cover'}]
        self.assertEqual(review_cut.changed_since(log, 5), [])
        self.assertEqual(len(review_cut.changed_since(log + [{'version': 7, 'op': 'items'}], 5)), 1)

    def test_oneclick_leftovers_only_fail_for_other_brands(self):
        props = {'watermark': {'src': '/brand-file/logo/oneclick-white.png'}, 'outro': {'title': '追蹤 OneClick', 'logo': '/brand-file/logo/local/shop/dark.png'}}
        self.assertEqual(review_cut.other_brand(props, 'OneClick'), [])
        self.assertEqual(review_cut.other_brand(props, '老王水電'), ['角落 logo', '結尾文字'])
        self.assertEqual(review_cut.other_brand({'watermark': None, 'outro': None}, '老王水電'), [])

    def test_brand_comes_from_the_project_pack_first(self):
        self.assertEqual(review_cut.own_brand({}, {}), 'OneClick')
        self.assertEqual(review_cut.own_brand({'default_pack': 'oneclick-bright'}, {}), 'OneClick')
        self.assertEqual(review_cut.own_brand({'default_pack': 'no-such-shop'}, {}), 'no-such-shop')
        self.assertEqual(review_cut.own_brand({'default_pack': 'oneclick-bright'}, {'brand_kit': {'name': '老王水電'}}), '老王水電')

    def test_clean_props_pass_and_problems_are_found(self):
        review_cut.check_props(self.props(), self.c, self.add)
        self.assertEqual(self.bad('fail') + self.bad('warn'), [])
        self.got = []
        review_cut.check_props(self.props(captions=None, speech=[[0, 60]], layoutIssues=['字卡擋到字幕'],
                                          audio=[{'src': '/work/p/tts/v1.wav'}]), self.c, self.add)
        self.assertEqual(len(self.bad('fail')), 1)
        self.assertEqual(len(self.bad('warn')), 3)       # 沒字幕、結尾太長、草稿配音

    def test_a_separate_ending_clip_is_not_a_long_tail(self):
        segs = [{'from': 0, 'duration': 90, 'src': 'm1'}, {'from': 90, 'duration': 90, 'src': 'outro'}]
        review_cut.check_props(self.props(speech=[[0, 88]], video={'segments': segs}), self.c, self.add)
        self.assertEqual(self.bad('warn'), [])
        review_cut.check_props(self.props(speech=[[0, 88]]), self.c, self.add)   # 同一段錄影剩下的尾巴
        self.assertEqual(len(self.bad('warn')), 1)

    def test_license_and_test_sounds(self):
        review_cut.check_license('營利頻道：否\n用到 2 個素材庫素材；沒問題 1 個\n⚠ lib:music/a.mp3：授權未記錄\n需要標註：\n・曲名 — 作者', self.add)
        self.assertEqual((len(self.bad('fail')), len(self.bad('warn'))), (1, 1))
        self.got = []
        props = self.props(audio=[{'src': '/library/music/demo.wav'}])
        review_cut.check_library(props, self.c, lambda rel: {'tags': ['不可發布']} if rel == 'music/demo.wav' else {}, self.add)
        self.assertEqual(len(self.bad('fail')), 1)

    def test_cut_times_merge_neighbours(self):
        props = self.props(visuals=[{'kind': 'video', 'start': 30, 'end': 91}, {'kind': 'text', 'start': 10, 'end': 20, 'text': 'x'}])
        self.assertEqual(review_cut.cut_times(props), [1.0, 3.0])

    def test_insert_ending_one_frame_early_is_reported(self):
        props = self.props(visuals=[{'kind': 'video', 'start': 30, 'end': 89}])
        self.assertEqual([n for _, n in review_cut.near_cuts(props)], [1])
        self.assertEqual(review_cut.near_cuts(self.props(visuals=[{'kind': 'video', 'start': 30, 'end': 90}])), [])
        self.assertIn('insert1b', dict(review_cut.key_frames(props, 6)))

    def test_timeline_marks_highlights(self):
        text = review_cut.timeline_md('p', '老王水電', '/x/p-v1.mp4', True, self.props())
        self.assertIn('維【修孔】', text)
        self.assertIn('品牌：老王水電', text)

    def clip(self, video, audio, out):
        subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', video, '-f', 'lavfi', '-i', audio, '-t', '6', '-c:v', 'libx264', '-preset', 'ultrafast',
                        '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', out], check=True)

    def test_broken_video_is_caught_and_good_video_passes(self):
        tmp = tempfile.mkdtemp()
        style = {'shorts': {'target_seconds': [5, 45]}, 'audio': {'loudness_lufs': -14}}
        bad, good = os.path.join(tmp, 'bad.mp4'), os.path.join(tmp, 'good.mp4')
        pic = 'testsrc2=s=540x960:r=30:d=6'
        # 第一格黑、2–4 秒黑、聲音太小、1–4 秒沒聲音
        self.clip(pic + ",drawbox=t=fill:c=black:enable='lt(t,0.2)+between(t,2,4)'", "sine=f=440:d=6,volume='if(between(t,1,4),0,0.05)':eval=frame", bad)
        self.clip(pic, 'sine=f=440:d=6', good)
        lufs, _ = qa.loudness(good)
        review_cut.check_video(good, True, self.props(), {**style, 'audio': {'loudness_lufs': lufs}}, self.c, self.add)
        self.assertEqual(self.bad('fail'), [])
        self.got = []
        review_cut.check_video(bad, True, self.props(), style, self.c, self.add)
        fails, warns = ' '.join(self.bad('fail')), ' '.join(self.bad('warn'))
        for want in ('響度', '第一格', '長的黑畫面 1 段'):
            self.assertIn(want, fails)
        self.assertIn('完全沒聲音的段落 1 處', warns)


if __name__ == '__main__':
    unittest.main()
