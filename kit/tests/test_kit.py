"""kit 工具的自動測試（2026-11-27）。在專案根目錄跑：
  uv run --project kit python -m unittest discover -s kit/tests -v
"""
import json
import os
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


if __name__ == '__main__':
    unittest.main()
