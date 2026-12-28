"""把使用者的品牌做成風格包，設成這台電腦的預設（/getting-started 用）。

用法（在專案根目錄）：
  做自己的品牌：
    uv run --project kit python kit/new_brand.py create <英文代號> --name 品牌名 --main '#E4572E' \\
      [--accent '#FFC145'] [--logo 透明背景.png] [--logo-dark 深色版.png] [--logo-light 白色版.png] [--logo-text] \\
      [--line @帳號] [--slogan 一句話] [--force]
  用專案裡現成的風格包（例如 OneClick 同事）：
    uv run --project kit python kit/new_brand.py use oneclick-bright

產出（都不進 GitHub，更新專案也不會衝突）：
  packs/<代號>/pack.yaml       風格包：色票、角落 logo、結尾卡（選了固定片尾就換掉，見 DESIGN.md 14.17）
  brand/logo/local/<代號>/     logo 複本（studio 只讀得到 brand/ 裡的 logo），原檔不動
  brand/local.yaml             這台電腦預設用哪個風格包

不改 brand/style.yaml：風格包會疊在它上面。OneClick 專屬的東西（logo、LINE、slogan、招牌音）沒有對應的就明確關掉，不會漏出來。
顏色只要給一個主色，深色、淺色、背景色自動配；字看不清楚的顏色會自動調整並說明。
"""
import argparse
import os
import re
import sys

import yaml
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TONES = ('tech', 'edu', 'craft', 'realty', 'food', 'beauty', 'medical', 'promo')   # studio/src/model/capfx.ts 的 TONE_IDS
WHITE = (255, 255, 255)
BLACK = (0, 0, 0)


def rgb(s):
    m = re.fullmatch(r'#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})', s.strip())
    if not m:
        raise ValueError(f'色碼看不懂：{s}（要像 #E4572E）')
    h = m.group(1)
    if len(h) == 3:
        h = ''.join(c * 2 for c in h)
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def hexs(c):
    return '#%02X%02X%02X' % tuple(c)


def mix(a, b, k):
    """a 往 b 靠近 k（0–1）"""
    return tuple(round(x + (y - x) * k) for x, y in zip(a, b))


def luminance(c):
    f = [(v / 255 / 12.92) if v / 255 <= 0.03928 else ((v / 255 + 0.055) / 1.055) ** 2.4 for v in c]
    return 0.2126 * f[0] + 0.7152 * f[1] + 0.0722 * f[2]


def contrast(a, b):
    x, y = sorted((luminance(a), luminance(b)), reverse=True)
    return (x + 0.05) / (y + 0.05)


def push(color, toward, against, least):
    """把顏色往 toward 調，直到和 against 的對比夠"""
    for i in range(101):
        c = mix(color, toward, i / 100)
        if contrast(c, against) >= least:
            return c
    return toward


def palette(main, accent=None):
    """主色（和強調色）配出整套色票。名稱沿用 style.yaml 的：teal 主色、navy 深色、sky 淺的強調色。"""
    notes = []
    teal = push(main, BLACK, WHITE, 3)      # 標籤底色，上面放白字
    if teal != tuple(main):
        notes.append(f'主色 {hexs(main)} 太淺，上面的白字會看不清楚：標籤、按鈕改用深一點的 {hexs(teal)}')
    navy = push(main, BLACK, WHITE, 10)     # 字、描邊
    base = accent or mix(main, WHITE, 0.55)
    sky = push(base, WHITE, navy, 4.5)      # 螢光筆底、爆字；上面放深色字
    if accent and sky != tuple(accent):
        notes.append(f'強調色 {hexs(accent)} 和深色字太接近，改用淺一點的 {hexs(sky)}')
    tint = lambda k: mix(WHITE, main, k)  # noqa: E731
    colors = {
        'teal': teal, 'teal_dark': mix(teal, BLACK, 0.2), 'navy': navy, 'ink': mix(navy, BLACK, 0.4), 'sky': sky,
        'cloud': tint(0.03), 'frost': tint(0.07), 'haze': tint(0.13), 'pale': tint(0.2),
        'muted': push(mix(navy, WHITE, 0.4), BLACK, WHITE, 4.5),
    }
    return {k: hexs(v) for k, v in colors.items()}, notes


def load_logo(path):
    if path.lower().endswith('.svg'):
        raise ValueError(f'{path} 是 SVG：先轉成 PNG（寬 1200 以上、透明背景）再給')
    im = Image.open(path).convert('RGBA')
    transparent = im.getchannel('A').getextrema()[0] < 250
    if transparent:
        box = im.getchannel('A').getbbox()   # 裁掉透明的邊
        if not box:
            raise ValueError(f'{path} 整張都是透明的')
        im = im.crop(box)
    return im, transparent


def tone(im):
    """logo 看得到的部分平均多亮（0 黑–1 白）"""
    small = im.copy()
    small.thumbnail((200, 200))
    px = [p for p in small.get_flattened_data()] if hasattr(small, 'get_flattened_data') else list(small.getdata())
    px = [p for p in px if p[3] > 128]
    return sum(luminance(p[:3]) for p in px) / max(1, len(px))


def paint(im, color):
    """整個 logo 變成單一顏色（保留透明度）"""
    out = Image.new('RGBA', im.size, tuple(color) + (0,))
    out.putalpha(im.getchannel('A'))
    return out


def text_logo(name):
    """沒有 logo：用品牌名稱做一個文字的（太長分兩行）"""
    lines, words = [name], name.split()
    if text_width(name) > 8:
        cuts = [(' '.join(words[:i]), ' '.join(words[i:])) for i in range(1, len(words))] or [(name[:i], name[i:]) for i in range(1, len(name))]
        lines = min(cuts, key=lambda c: abs(text_width(c[0]) - text_width(c[1])))
    font = ImageFont.truetype(os.path.join(ROOT, 'studio', 'remotion-public', 'fonts', 'NotoSansTC-Black.ttf'), 300)
    im = Image.new('L', (6000, 1200))
    d = ImageDraw.Draw(im)
    for n, text in enumerate(lines):
        d.text((im.width / 2, 260 + n * 350), text, font=font, fill=255, anchor='mm')
    im = im.crop(im.getbbox())
    out = Image.new('RGBA', im.size, BLACK + (0,))
    out.putalpha(im)
    return out


def make_logos(args, navy, dest):
    """存成 dark.png（放亮色背景）、light.png（放影片上）。回傳 (dark, light, 寬高比, 說明)"""
    notes, dark, light = [], None, None
    if args.logo_text:
        im = text_logo(args.name.strip())
        dark, light = paint(im, rgb(navy)), paint(im, WHITE)
        notes.append('沒有 logo：先用品牌名稱做了一個文字的，有 logo 再換')
    elif args.logo:
        im, transparent = load_logo(args.logo)
        if transparent:
            bright = tone(im) > 0.6
            dark = paint(im, rgb(navy)) if bright else im
            light = im if bright else paint(im, WHITE)
            notes.append('影片上用的白色版 logo 是自動做的（整個塗白）：多色的 logo 可能糊成一塊，要看過' if not bright else '亮色背景用的深色版 logo 是自動做的，要看過')
        else:
            dark = light = im
            notes.append('logo 沒有透明背景，放在影片上會有一塊底色：有去背的 PNG 會比較好看')
    if args.logo_dark:
        dark = load_logo(args.logo_dark)[0]
    if args.logo_light:
        light = load_logo(args.logo_light)[0]
    dark, light = dark or light, light or dark
    if not dark:
        return None, None, 1, ['沒有 logo：角落 logo 關掉，結尾卡只放字']
    os.makedirs(dest, exist_ok=True)
    out = []
    for name, im in (('dark', dark), ('light', light)):
        if im.width < 600:
            notes.append(f'logo（{name}）只有 {im.width} 像素寬，結尾放大會糊，最好 1200 以上')
        im = im.copy()
        im.thumbnail((1600, 1600))
        f = os.path.join(dest, f'{name}.png')
        im.save(f)
        out.append(os.path.relpath(f, ROOT))
    return out[0], out[1], light.width / light.height, list(dict.fromkeys(notes))


def tag_styles(colors):
    """字卡的底色：重點色放在主色上看不清楚的品牌，底色改用深色（重點色和深色的對比一定夠）"""
    if contrast(rgb(colors['sky']), rgb(colors['teal'])) >= 3.2:
        return {}
    box = {'radius': 0.22, 'pad_x': 0.4, 'pad_y': 0.14}
    return {'text_styles': {
        'oc_tag': {'name': '品牌標籤', 'fill': '#FFFFFF', 'box': {'color': '@navy', **box}, 'highlight': '@sky', 'shadow': True},
        'oc_sky_tag': {'name': '淺色標籤', 'fill': '@navy', 'box': {'color': '@sky', **box}, 'highlight': '@ink'},
    }}


def build_pack(name, colors, dark, light, ratio, line=None, slogan=None, tone=None, logo_text=False, accent_auto=False):
    line = ('@' + line.lstrip('@')) if line else None
    logo = {'light': light, 'dark': dark, 'icon_light': light, 'icon_dark': dark}
    return {
        'pack': {'name': name, 'description': f'{name} 的品牌色、角落 logo、結尾卡（kit/new_brand.py 產生，可以直接改）', **({'logo_text': True} if logo_text else {}), **({'accent_auto': True} if accent_auto else {})},
        'brand_kit': {
            'name': name,
            'colors': colors,
            'logo': logo,                    # 沒有 logo 時是 null，蓋掉預設的 OneClick logo
            'watermark': {'logo': 'full', 'size': round(min(0.24, max(0.09, 0.07 * ratio)), 3)},
            'outro': {
                'style': 'card', 'shapes': False, 'seconds': 3, 'sound': None, 'logo_parts': None,
                'title': f'加 LINE {line}' if line else f'追蹤 {name}',
                'subtitle': slogan or '',
                'slogan': slogan or '', 'follow': f'追蹤 {name}', 'cta': None,
                'line': {'label': '加入 LINE 官方帳號', 'id': line} if line else None,
                'background': '@frost', 'color': '@navy', 'accent': '@teal',
            },
        },
        'captions': {'style': 'smart', **({'fx': {'tone': tone}} if tone else {}), 'text_style': 'oc_caption', 'stroke': {'color': '@navy'}, 'highlight': {'color': '@sky', 'emphasis': 'marker'}},
        **tag_styles(colors),
        'framed': {   # 框式版型：字在亮色背景上，改用深色字
            'captions': {'text_style': 'oc_light'},
            'text_templates': {'headline': {'text_style': 'oc_title_light'}, 'title': {'text_style': 'oc_title_light'}},
        },
        'project': {'brand': {'watermark': bool(light), 'outro': True}, 'frame_background': 'brand'},
    }


# 這幾項由這次的選項決定有沒有：沒做出來就是不要，不從舊的帶過來
OPTIONAL = {('pack', 'logo_text'), ('pack', 'accent_auto'), ('captions', 'fx', 'tone'), ('text_styles', 'oc_tag'), ('text_styles', 'oc_sky_tag')}
KEPT_NAME = {'ending': '固定片尾', 'fonts': '品牌固定字型', 'audio': '音效', 'scene': '示意動畫', 'cover': '首圖', 'identity': '品牌識別',
             'brand_kit': '色票', 'captions': '字幕', 'text_styles': '文字樣式', 'project': '專案設定', 'pack': '風格包資料'}


def keep_added(old, new, path=()):
    """舊的風格包裡，這支工具不會產生的設定全部留著（直接補進 new）；兩邊都有的用新的。回傳留了哪幾項"""
    kept = []
    for k, v in old.items():
        here = (*path, k)
        if here in OPTIONAL:
            continue
        if k not in new:
            # 整塊都是可有可無的（例如只有 fx.tone），拿掉那幾項之後是空的就不用留
            v = {a: b for a, b in v.items() if (*here, a) not in OPTIONAL} if isinstance(v, dict) else v
            if v != {}:
                new[k] = v
                kept.append(k if not path else path[0])
        elif isinstance(v, dict) and isinstance(new[k], dict):
            kept += keep_added(v, new[k], here)
    return list(dict.fromkeys(kept))


def text_width(s):
    """全形字算 1、英數字算 0.55"""
    return sum(1 if ord(c) > 0x2E7F else 0.55 for c in s)


def set_default(pack):
    f = os.path.join(ROOT, 'brand', 'local.yaml')
    with open(f, 'w', encoding='utf-8') as fh:
        fh.write('# 這台電腦預設用哪個風格包（kit/new_brand.py 寫的，不進 GitHub）。換品牌重跑那支工具，或改這一行。\n')
        fh.write(f'default_pack: {pack}\n')


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest='cmd', required=True)
    c = sub.add_parser('create', help='做自己的品牌')
    c.add_argument('id')
    c.add_argument('--name', required=True)
    c.add_argument('--main', required=True, help='主色色碼')
    c.add_argument('--accent', help='強調色（沒給就用淺的主色）')
    c.add_argument('--logo', help='去背 PNG；深色版、白色版自動做')
    c.add_argument('--logo-dark', help='放在亮色背景上的版本')
    c.add_argument('--logo-light', help='放在影片上的白色版本')
    c.add_argument('--logo-text', action='store_true', help='沒有 logo：用品牌名稱做一個文字的')
    c.add_argument('--line', help='LINE 官方帳號 ID')
    c.add_argument('--slogan', help='結尾卡上的一句話')
    c.add_argument('--tone', choices=TONES, help='產業，決定字幕特效的質感和推薦的片尾')
    c.add_argument('--no-default', action='store_true', help='只做品牌，不設成這台電腦的預設（手機建立的用這個）')
    c.add_argument('--force', action='store_true', help='同代號的風格包已經存在時蓋掉')
    u = sub.add_parser('use', help='用現成的風格包')
    u.add_argument('id')
    args = ap.parse_args()
    if not re.fullmatch(r'[a-z0-9][a-z0-9-]*', args.id):
        sys.exit(f'代號只能用小寫英文、數字、-：{args.id}')
    pack_file = os.path.join(os.environ.get('STUDIO_PACKS_DIR') or os.path.join(ROOT, 'packs'), args.id, 'pack.yaml')
    if args.cmd == 'use':
        if not os.path.exists(pack_file):
            sys.exit(f'沒有風格包 packs/{args.id}')
        set_default(args.id)
        print(f'預設風格包：{args.id}')
        return
    if args.id.startswith('oneclick-') or args.id in ('framed-talk', '2026-q4-kinetic'):
        sys.exit(f'{args.id} 是專案內建的風格包，換一個代號')
    if os.path.exists(pack_file) and not args.force:
        sys.exit(f'packs/{args.id} 已經存在：要蓋掉加 --force，或換一個代號')
    try:
        colors, notes = palette(rgb(args.main), rgb(args.accent) if args.accent else None)
        dark, light, ratio, more = make_logos(args, colors['navy'], os.path.join(ROOT, 'brand', 'logo', 'local', args.id))
    except (ValueError, OSError) as e:
        sys.exit(str(e))
    pack = build_pack(args.name, colors, dark, light, ratio, args.line, args.slogan, args.tone, args.logo_text, not args.accent)
    outro = pack['brand_kit']['outro']
    if text_width(outro['title']) > 11.5:
        more.append(f'結尾按鈕的字「{outro["title"]}」太長，會超出畫面：改短 pack.yaml 的 outro.title')
    if text_width(outro['subtitle']) > 16:
        more.append('結尾那句話太長（16 個字以內），會超出畫面')
    # 固定片尾、品牌固定字型、音效這些是之後才加的，重做色票不能弄丟
    if os.path.exists(pack_file):
        with open(pack_file, encoding='utf-8') as f:
            kept = keep_added(yaml.safe_load(f) or {}, pack)
        if kept:
            more.append(f'沿用原本的設定：{"、".join(KEPT_NAME.get(k, k) for k in kept)}')
        if 'ending' in kept:
            more.append('沿用的片尾還是原本那句話和 LINE，顏色會跟著換：用 studio 的 ending 工具重新選定一次')
    os.makedirs(os.path.dirname(pack_file), exist_ok=True)
    with open(pack_file, 'w', encoding='utf-8') as f:
        f.write(f'# {args.name} 的風格包（kit/new_brand.py 產生）。色票名稱沿用 brand/style.yaml：teal 主色、navy 深色、sky 強調色。\n')
        yaml.safe_dump(pack, f, allow_unicode=True, sort_keys=False)
    if not args.no_default:
        set_default(args.id)
    print(f"做好了：packs/{args.id}/pack.yaml{'' if args.no_default else '，已設成這台電腦的預設'}")
    print(f"主色 {colors['teal']}、深色 {colors['navy']}、強調色 {colors['sky']}")
    for n in notes + more:
        print(f'⚠ {n}')
    if dark:
        print(f'接著選固定片尾（現在先用一般的結尾卡）：studio 的 ending 工具 action=suggest、pack={args.id}，用這個 logo 做三款給使用者挑')


if __name__ == '__main__':
    main()
