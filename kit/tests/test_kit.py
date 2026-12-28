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

    def test_person_caches_only_old_scene_folders(self):
        tmp = tempfile.mkdtemp()
        work = os.path.join(tmp, 'projects', 'p1', 'scenes', 'work')
        for d in ('person-old', 'person-new', '別的'):
            os.makedirs(os.path.join(work, d))
        past = time.time() - 2 * 86400
        for d in ('person-old', '別的'):
            os.utime(os.path.join(work, d), (past, past))
        old_root = cleanup.ROOT
        cleanup.ROOT = tmp
        try:
            self.assertEqual([os.path.basename(p) for p in cleanup.person_caches()], ['person-old'])
        finally:
            cleanup.ROOT = old_root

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

    def test_tag_text_is_readable_for_any_brand_color(self):
        """開頭大字：白字和【重點詞】放在底框上都要看得清楚"""
        rgb, contrast = new_brand.rgb, new_brand.contrast
        for main in ('#C2410C', '#1F6FB2', '#17181C', '#E4572E', '#FFE600', '#2E7D32', '#8E24AA', '#D81B60', '#00897B'):
            for accent in (None, '#FFC629', '#9ABEDC'):
                c, _ = new_brand.palette(rgb(main), rgb(accent) if accent else None)
                tag = new_brand.build_pack('店', c, None, None, 1).get('text_styles', {}).get('oc_tag')
                box = rgb(c[tag['box']['color'][1:]] if tag else c['teal'])
                self.assertGreaterEqual(contrast(rgb(c['sky']), box), 3, (main, accent))
                self.assertGreaterEqual(contrast(new_brand.WHITE, box), 2.95, (main, accent))

    def test_name_becomes_a_logo_when_there_is_none(self):
        one, two = new_brand.text_logo('山海冷氣行'), new_brand.text_logo('好鄰居水電材料行台北店')
        self.assertGreater(one.width, 1200)
        self.assertGreater(one.width / one.height, 3)
        self.assertLess(two.width / two.height, 4)      # 太長的分兩行
        self.assertEqual(one.getchannel('A').getextrema(), (0, 255))

    def test_light_main_color_is_reported(self):
        _, notes = new_brand.palette(new_brand.rgb('#FFE600'))
        self.assertTrue(any('太淺' in n for n in notes))
        with self.assertRaises(ValueError):
            new_brand.rgb('red')

    def test_redoing_colors_keeps_what_was_added_later(self):
        """片尾、字型、示意動畫這些是之後才加的：用 --force 重做色票不能弄丟；色票、名稱要換成新的"""
        from unittest import mock

        import yaml
        with tempfile.TemporaryDirectory() as root:
            os.makedirs(os.path.join(root, 'brand'))
            pack = os.path.join(root, 'packs', 'test-shop', 'pack.yaml')
            os.makedirs(os.path.dirname(pack))
            with open(pack, 'w', encoding='utf-8') as f:
                yaml.safe_dump({
                    'pack': {'name': '舊', 'logo_text': True}, 'fonts': {'main': 'f-12345678'}, 'ending': {'act': 'own', 'seconds': 6}, 'scene': {'x': 1},
                    'brand_kit': {'name': '舊', 'colors': {'teal': '#000000', 'brick': '#AA3322'}},
                    'captions': {'fx': {'tone': 'food', 'colors': {'alert': '#FF0000'}}}, 'text_styles': {'oc_tag': {'fill': '#000000'}, 'mine': {'fill': '#111111'}},
                }, f, allow_unicode=True)
            args = ['new_brand.py', 'create', 'test-shop', '--name', '測試店', '--main', '#E4572E', '--no-default', '--force']
            with mock.patch.dict(os.environ, {'STUDIO_PACKS_DIR': ''}), mock.patch.object(new_brand, 'ROOT', root), mock.patch.object(new_brand, 'make_logos', return_value=(None, None, 1, [])), mock.patch.object(sys, 'argv', args):
                for _ in range(10):
                    new_brand.main()
            with open(pack, encoding='utf-8') as f:
                got = yaml.safe_load(f)
        self.assertEqual(got['fonts'], {'main': 'f-12345678'})
        self.assertEqual((got['ending'], got['scene']), ({'act': 'own', 'seconds': 6}, {'x': 1}))
        self.assertEqual(got['brand_kit']['colors']['brick'], '#AA3322')
        self.assertEqual(got['text_styles']['mine'], {'fill': '#111111'})
        self.assertEqual(got['captions']['fx'], {'colors': {'alert': '#FF0000'}})   # 這次沒給產業，就不留舊的
        self.assertEqual((got['pack']['name'], got['brand_kit']['name']), ('測試店', '測試店'))
        self.assertNotEqual(got['brand_kit']['colors']['teal'], '#000000')
        self.assertNotIn('logo_text', got['pack'])
        self.assertNotIn('oc_tag', {k: v for k, v in got['text_styles'].items() if v == {'fill': '#000000'}})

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


class EndingTest(unittest.TestCase):
    """固定片尾（DESIGN.md 14.17）"""

    def run_check(self, reply, audio=(), still=None, shown=None):
        from unittest import mock
        got = []
        props = {'fps': 30, 'durationInFrames': 300, 'outro': {'from': 150, 'frames': 150, 'kind': 'act'}, 'audio': list(audio)}
        video = os.path.join(tempfile.mkdtemp(), 'v.mp4')
        if still:
            from PIL import Image
            p = os.path.join(os.path.dirname(video), 'still.png')
            Image.new('RGB', (108, 192), still).save(p)
            subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'lavfi', '-i', f'color={shown}:s=216x384:r=30:d=2', video], check=True)
            reply = {**reply, 'still': p, 'at': 1.0}
        with mock.patch.object(qa, 'studio_get', return_value=reply):
            qa.check_ending('p', video, props, lambda group, ok, msg, level='fail': got.append((ok, level, msg)))
        return got

    INFO = {'act': 'stamp', 'name': '蓋章', 'on': True, 'locked': '2026-12-25', 'notes': []}
    SOUND = [{'id': 'ending-0', 'start': 150}]

    def test_matching_ending_passes(self):
        got = self.run_check({'info': self.INFO, 'issues': []}, self.SOUND, 'red', 'red')
        self.assertTrue(all(ok for ok, _, _ in got), got)
        self.assertEqual(len(got), 3)

    def test_wrong_picture_no_sound_and_issues_fail(self):
        got = self.run_check({'info': self.INFO, 'issues': ['片尾選定之後被改過']}, [], 'red', 'blue')
        self.assertEqual([(ok, level) for ok, level, _ in got], [(False, 'fail')] * 3)

    def test_turned_off_or_not_chosen_is_a_reminder(self):
        for info in ({**self.INFO, 'on': False}, {**self.INFO, 'act': 'none', 'locked': None}):
            got = self.run_check({'info': info, 'issues': []})
            self.assertEqual([(ok, level) for ok, level, _ in got], [(False, 'warn')], info)
        self.assertEqual(self.run_check({'info': {**self.INFO, 'on': False, 'locked': None}, 'issues': []}), [])

    def test_unreachable_service_is_not_a_pass(self):
        from unittest import mock
        got = []
        with mock.patch.object(qa, 'studio_get', side_effect=OSError('連不到')):
            qa.check_ending('p', 'v.mp4', {'fps': 30}, lambda group, ok, msg, level='fail': got.append((ok, level)))
        self.assertEqual(got, [(False, 'fail')])

    def test_oneclick_in_another_brands_ending_is_caught(self):
        props = {'outro': {'kind': 'act', 'ending': {'logo': {'dark': '/brand-file/logo/oneclick-dark.png'}, 'say': '一句話', 'ask': {'big': '留言'}}}}
        self.assertEqual(review_cut.other_brand(props, '巷口雜貨'), ['片尾的 logo'])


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

    def test_same_photo_twice_needs_another_framing_and_strangers_are_reported(self):
        note = lambda shot, x, **o: {'shot': shot, 'photo': 'a.jpg', 'ratio': 0.75, 'from': {'x': x, 'y': 0.1, 'w': 0.4}, 'to': {'x': x, 'y': 0.1, 'w': 0.42}, 'strangers': [], **o}   # noqa: E731
        review_cut.check_photos([note('一', 0.1), note('二', 0.12)], self.c, self.add)
        self.assertEqual(len(self.bad('warn')), 1)
        self.assertIn('一、二', self.bad('warn')[0])
        self.got = []
        review_cut.check_photos([note('一', 0.0), note('二', 0.5), note('三', 0.0, photo='b.jpg', strangers=[0.03])], self.c, self.add)
        self.assertEqual([m[:8] for m in self.bad('warn')], ['三（b.jpg）'])
        # 整張和特寫：整張蓋住特寫，但面積差很多，不算一樣
        self.assertLess(review_cut.overlap(review_cut.region({'whole': True}, 0.75), review_cut.region({'x': 0, 'y': 0, 'w': 0.4}, 0.75)), 0.6)

    def test_spoken_words_missing_from_captions(self):
        words = [{'id': f'W{i}', 'text': t, 'kept': t != '好', **({'filler': 'head'} if t == '那' else {})} for i, t in enumerate('那讓這個更好')]
        project = {'captions': {'edits': {k: {'hidden': True} for k in ('W0', 'W2', 'W3', 'W5')}}}
        self.assertEqual(review_cut.unshown(project, [{'media': 'm1', 'sentences': [{'id': 'S1', 'words': words[:3]}, {'id': 'S2', 'words': words[3:]}]}]), ['這個'])   # 那是贅字；「好」已經剪掉
        review_cut.check_unshown(['這個'], self.add)
        self.assertIn('「這個」', self.bad('warn')[0])

    def test_first_word_should_come_right_away(self):
        review_cut.check_props(self.props(speech=[[36, 170]]), self.c, self.add)
        self.assertTrue(any('第 1.2 秒開始講話' in m for m in self.bad('warn')))
        for props in (self.props(speech=[[3, 170]]), self.props(speech=[[36, 170]], visuals=[{'kind': 'video', 'start': 0, 'end': 36}])):   # 開頭刻意先放動畫的不算
            self.got = []
            review_cut.check_props(props, self.c, self.add)
            self.assertFalse(any('開始講話' in m for m in self.bad('warn')))

    def test_reordered_joins_reach_the_reviewer(self):
        order = ['S003 [0.1s] 十次有九次', '  ── 接點（片段 c2 前面）', 'S001 [2.0s] 大家好']
        self.assertIn('- ── 接點（片段 c2 前面）', review_cut.timeline_md('片', '店', 'a.mp4', True, self.props(), (), order))
        self.assertNotIn('調過順序', review_cut.timeline_md('片', '店', 'a.mp4', True, self.props()))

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
        # 還沒設品牌的電腦，跑出 OneClick 的 logo 一樣不能過
        self.assertEqual(review_cut.other_brand(props, review_cut.NO_BRAND), ['角落 logo', '結尾文字'])

    def test_brand_comes_from_the_project_pack_first(self):
        self.assertEqual(review_cut.own_brand({}, {}), review_cut.NO_BRAND)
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

    def overlaps(self, reply):
        old = qa.studio_get
        def fake(path, timeout=30):
            if isinstance(reply, Exception):
                raise reply
            return reply
        qa.studio_get = fake
        try:
            qa.check_overlaps('p', self.add)
        finally:
            qa.studio_get = old

    def test_smart_captions_use_their_own_rhythm_rules(self):
        props = self.props()
        props['captions'] = {'style': 'smart', 'fx': {'issues': ['P01、P02 的重點只差 0.6 秒，留一個就好']}, 'pages': [{'start': 0, 'end': 60, 'words': [{'text': '修', 'highlight': True}]}]}
        review_cut.check_props(props, self.c, self.add)
        tips = [m for m in self.bad('warn') if '節奏' in m]
        self.assertEqual(len(tips), 1)
        self.assertFalse([m for m in self.bad('warn') if '強調字' in m])

    def test_overlapping_text_always_fails(self):
        self.overlaps({'elements': 12, 'frames': 80, 'overlaps': []})
        self.assertEqual(self.bad('fail'), [])
        self.overlaps({'elements': 12, 'frames': 80, 'overlaps': [{'message': '字幕「還倒灌」有字被旁邊的描邊蓋到'}]})
        self.assertIn('還倒灌', self.bad('fail')[0])

    def test_overlap_check_that_could_not_run_is_not_a_pass(self):
        self.overlaps(OSError('connection refused'))
        self.assertIn('沒有檢查到', self.bad('fail')[0])

    def test_every_caption_over_an_insert_gets_a_frame(self):
        props = self.props(visuals=[{'kind': 'video', 'start': 50, 'end': 130}, {'kind': 'text', 'start': 0, 'end': 40, 'text': 'x'}])
        self.assertEqual([p['start'] for p in review_cut.over_inserts(props)], [60])
        self.assertIn('over1', [n for n, _ in review_cut.key_frames(props, 6)])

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
