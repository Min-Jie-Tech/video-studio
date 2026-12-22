"""品牌設計系統：從 brand/style.yaml 的 brand_kit 和 brand/motion.yaml 產生 kit/motion/tokens.css、tokens.js。

用法（在專案根目錄）：
  uv run --project kit python kit/brand_tokens.py          # 重新產生
  uv run --project kit python kit/brand_tokens.py --check  # 只檢查是不是最新的（品檢用；不是最新就結束碼 1）

痛點動畫、樣式板、真人模板的卡片都引用這兩個檔，不要手改；要改顏色、圓角、秒數，改 brand/ 那兩份再跑這支。
"""
import json
import os
import re
import sys

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'kit', 'motion')
HEADER = '/* 自動產生，不要手改：改 brand/style.yaml 的 brand_kit 或 brand/motion.yaml，再跑 uv run --project kit python kit/brand_tokens.py */\n'


def load():
    style = yaml.safe_load(open(os.path.join(ROOT, 'brand', 'style.yaml'), encoding='utf-8'))
    motion = yaml.safe_load(open(os.path.join(ROOT, 'brand', 'motion.yaml'), encoding='utf-8'))
    return style['brand_kit'], motion


def palette(kit):
    return {k: v.upper() for k, v in kit['colors'].items()}


def resolve(v, pal):
    if isinstance(v, str) and v.startswith('@'):
        name = v[1:]
        if name not in pal:
            raise SystemExit(f'brand/motion.yaml 引用了不存在的色票 {v}')
        return pal[name]
    return v


def css_name(k):
    return k.replace('_', '-')


def build():
    kit, m = load()
    pal = palette(kit)
    hand = kit.get('font_hand', {})
    hand_stack = ', '.join(f"'{f}'" for f in [hand.get('family', 'Kaiti TC'), *hand.get('fallback', [])])
    v = [f'  --oc-{css_name(k)}: {c};' for k, c in pal.items()]
    v += [f'  --oc-{css_name(k)}-rgb: {int(c[1:3], 16)}, {int(c[3:5], 16)}, {int(c[5:7], 16)};' for k, c in pal.items()]
    v += [f'  --oc-role-{css_name(k)}: {resolve(c, pal)};' for k, c in m['color_roles'].items()]
    v += [f'  --oc-r-{k}: {px}px;' for k, px in m['radius'].items()]
    v += [f'  --oc-shadow-{k}: {s};' for k, s in m['shadow'].items()]
    v += [f'  --oc-fs-{k}: {px}px;' for k, px in m['type'].items()]
    v += [f'  --oc-t-{k}: {s}s;' for k, s in m['duration'].items()]
    v += [
        "  --oc-font: 'OC Noto', 'Noto Sans TC', sans-serif;",
        f"  --oc-font-latin: 'OC Latin', 'OC Noto', sans-serif;",
        f'  --oc-font-hand: {hand_stack}, serif;',
    ]
    fonts = (
        "@font-face { font-family: 'OC Noto'; src: url('../../studio/remotion-public/fonts/NotoSansTC-Black.ttf'); }\n"
        f"@font-face {{ font-family: 'OC Latin'; src: url('../../studio/remotion-public/fonts/{kit['font_latin']['file']}'); }}\n"
    )
    css = HEADER + fonts + ':root {\n' + '\n'.join(v) + '\n}\n'
    data = {
        'colors': pal,
        'roles': {k: resolve(c, pal) for k, c in m['color_roles'].items()},
        'sceneOnly': m.get('scene_only', []),
        'radius': m['radius'],
        'type': m['type'],
        'duration': m['duration'],
        'overshoot': m['ease']['back']['overshoot'],
        'wiggle': m['wiggle'],
        'rhythm': m['rhythm'],
        'sfx': m['sfx'],
    }
    js = HEADER + 'window.OC_TOKENS = ' + json.dumps(data, ensure_ascii=False, indent=1) + ';\n'
    return css, js


def main():
    css, js = build()
    files = {os.path.join(OUT, 'tokens.css'): css, os.path.join(OUT, 'tokens.js'): js}
    if '--check' in sys.argv:
        stale = [p for p, s in files.items() if not os.path.exists(p) or open(p, encoding='utf-8').read() != s]
        if stale:
            print('✗ 品牌 tokens 不是最新的：跑 uv run --project kit python kit/brand_tokens.py')
            sys.exit(1)
        print('✓ 品牌 tokens 是最新的')
        return
    os.makedirs(OUT, exist_ok=True)
    for p, s in files.items():
        open(p, 'w', encoding='utf-8').write(s)
        print(f'寫好 {os.path.relpath(p, ROOT)}')


if __name__ == '__main__':
    main()
