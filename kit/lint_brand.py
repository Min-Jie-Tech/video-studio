"""品牌一致（CIS）檢查：顏色只能用色票、字型只能用品牌字型、痛點動畫要用品牌設計系統（kit/motion/）。

用法（在專案根目錄）：
  uv run --project kit python kit/lint_brand.py <單集資料夾>   # 查痛點動畫、cover.json、shots.json
  uv run --project kit python kit/lint_brand.py --kit          # 查模板本身（首圖、背景、kit/motion/）
有不過的就結束碼 1。自動品檢（kit/qa.py）的「品牌一致」也會跑這支。

規則（brand/motion.yaml）：
- 色碼（#RGB、#RRGGBB、rgb()、rgba()）的顏色要在 brand_kit.colors 裡；透明度不限。用 var(--oc-…) 最好。
- 情境色（scene_only：alert、pen_ink）只能出現在痛點動畫和首圖模板的「以前」那格；shots.json、cover.json 不能用。
- font-family 只能用品牌字型（Noto Sans TC、Manrope、font_hand 的手寫字）或 var(--oc-font…)。
- 痛點動畫要引用 kit/motion/tokens.css、oc.css（2026-11-23 之後的單集）。
"""
import glob
import json
import os
import re
import sys

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT_OK = {'noto', 'oc noto', 'oc latin', 'manrope', 'noto sans tc', 'sans-serif', 'serif', 'inherit'}


def brand():
    kit = yaml.safe_load(open(os.path.join(ROOT, 'brand', 'style.yaml'), encoding='utf-8'))['brand_kit']
    motion = yaml.safe_load(open(os.path.join(ROOT, 'brand', 'motion.yaml'), encoding='utf-8'))
    pal = {k: v.upper() for k, v in kit['colors'].items()}
    hand = kit.get('font_hand', {})
    fonts = FONT_OK | {f.lower() for f in [hand.get('family', ''), *hand.get('fallback', [])] if f}
    return pal, set(motion.get('scene_only', [])), fonts


def hexes(text):
    """找出所有顏色：回傳 [(原字串, '#RRGGBB')]"""
    out = []
    for m in re.finditer(r'#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b', text):
        h = m.group(1)
        if len(h) == 3:
            h = ''.join(c * 2 for c in h)
        out.append((m.group(0), '#' + h.upper()))
    for m in re.finditer(r'rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)', text):
        out.append((m.group(0) + ')', '#%02X%02X%02X' % tuple(int(x) for x in m.groups())))
    return out


def strip_comments(text, kind):
    if kind == 'html':
        text = re.sub(r'<!--.*?-->', '', text, flags=re.S)
        text = re.sub(r'/\*.*?\*/', '', text, flags=re.S)
        text = re.sub(r'(?m)^\s*//.*$', '', text)
    return text


def check_file(path, pal, scene, fonts, allow_scene):
    rel = os.path.relpath(path, ROOT)
    kind = 'html' if path.endswith(('.html', '.css', '.js')) else 'json'
    text = strip_comments(open(path, encoding='utf-8').read(), kind)
    names = {v: k for k, v in pal.items()}
    problems = []
    bad = sorted({raw for raw, h in hexes(text) if h not in names})
    if bad:
        problems.append(f'{rel}：色票外的顏色 {", ".join(bad[:8])}' + ('…' if len(bad) > 8 else '') + '（改用 var(--oc-…) 或色票裡的顏色）')
    if not allow_scene:
        used = sorted({names[h] for _, h in hexes(text) if names.get(h) in scene})
        if used:
            problems.append(f'{rel}：情境色 {", ".join(used)} 只能用在痛點動畫')
    if kind == 'html':
        for m in re.finditer(r'font-family\s*:\s*([^;}"]+)', text):
            for f in m.group(1).split(','):
                f = f.strip().strip('\'"').lower()
                if f and not f.startswith('var(--oc-font') and f not in fonts:
                    problems.append(f'{rel}：非品牌字型「{f}」（用 var(--oc-font)、var(--oc-font-latin)、var(--oc-font-hand)）')
    return problems


def check_episode(d, require_kit=True):
    pal, scene, fonts = brand()
    problems = []
    for p in sorted(glob.glob(os.path.join(d, 'pain', '*.html'))):
        problems += check_file(p, pal, scene, fonts, allow_scene=True)
        text = open(p, encoding='utf-8').read()
        if require_kit and not ('kit/motion/tokens.css' in text and 'kit/motion/oc.css' in text):
            problems.append(f'{os.path.relpath(p, ROOT)}：沒有引用品牌設計系統（從 kit/motion/pain-template.html 開始做）')
    for name in ('cover.json', 'shots.json'):
        p = os.path.join(d, name)
        if os.path.exists(p):
            problems += check_file(p, pal, scene, fonts, allow_scene=False)
    return problems


def check_kit():
    pal, scene, fonts = brand()
    problems = []
    files = [os.path.join(ROOT, 'kit', 'cover', 'cover.html'), os.path.join(ROOT, 'kit', 'bg', 'bg.html'), os.path.join(ROOT, 'kit', 'bg', 'bg-16x9-dark.html')]
    files += sorted(glob.glob(os.path.join(ROOT, 'kit', 'motion', '*.html'))) + [os.path.join(ROOT, 'kit', 'cue', 'cue.html')] + [os.path.join(ROOT, 'kit', 'motion', 'oc.css'), os.path.join(ROOT, 'kit', 'motion', 'oc.js')]
    for p in files:
        problems += check_file(p, pal, scene, fonts, allow_scene=True)
    return problems


def main():
    if '--kit' in sys.argv:
        problems = check_kit()
    elif len(sys.argv) > 1:
        problems = check_episode(os.path.abspath(sys.argv[1]))
    else:
        print(__doc__)
        sys.exit(2)
    for p in problems:
        print(f'✗ {p}')
    if problems:
        sys.exit(1)
    print('✓ 品牌一致：顏色、字型都在品牌設計系統裡')


if __name__ == '__main__':
    main()
