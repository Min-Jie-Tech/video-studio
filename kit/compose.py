"""OneClick 示範片的畫面模板：動態品牌背景＋放大的操作畫面卡片＋點擊效果，排成 1080×1920。

每支片寫一份 shots.json，跑：uv run --project kit python kit/compose.py <shots.json>
（路徑相對於 shots.json 所在的資料夾）

shots.json：
{
  "bg": "../../brand/motion/bg-loop.mp4",          # 動態背景（kit/bg/bg.html 算出來的無縫循環）
  "box": [60, 285, 900, 1155],                      # 操作畫面能用的範圍：五個平台（IG、FB、Threads、TikTok、YouTube）的安全區內，
                                                    # 上 285（Threads 動態牆裁 4:5）、右 120（TikTok 按讚欄，y 845 以下），
                                                    # 下到 1440，字幕放在 1460–1580（風格包 oneclick-demo 的 position_y 0.79）
  "audio": "voice/narration.wav",                   # 旁白（可省略）
  "out": "screen.mp4",
  "shots": [
    {"bg": 7.748},                                  # 只有背景幾秒（例如痛點動畫蓋在上面的時候）
    {"src": "desktop.mp4", "in": 1.2, "dur": 2.66, "speed": 2.0,
     "crop": [780, 200, 1200, 1368],                # 原始畫面裡要放大的那一塊（x, y, w, h）
     "crop_to": [780, 400, 1200, 1368],             # 可省略：鏡頭在這段時間內平滑移到這裡（大小要一樣）
     "radius": 28,
     "taps": [{"t": 1.75, "x": 993, "y": 268, "ui": false}],   # 點擊（原始秒數、原始座標）；ui=false 表示畫面上已經有點擊效果
     "boxes": [{"from": 23.35, "to": 24.55, "rect": [32, 1652, 1112, 220]}]},  # 框選提示（原始秒數、原始座標）
    {"kind": "desk", "src": "desktop.mp4", "in": 1.5, "dur": 2.66, "speed": 1.84,
     "cam": [{"t": 1.5, "cx": 1150, "cy": 860, "w": 1340},       # 鏡頭：原始秒數 t 時，對準 (cx, cy)、看 w 寬（越小越近）；
             {"t": 1.8, "cx": 992, "cy": 560, "w": 950},         # 兩個關鍵格之間平滑移動，最後一格之後停住
             {"t": 2.0, "cx": 992, "cy": 560, "w": 950}]},
    {"kind": "phone", "device": "phone", "src": "iphone.mp4", ...,   # device: phone → 整個手機畫面放進手機外框（比例照原始畫面），
     "blur": [[0, 90, 1180, 180]],                                   # 鏡頭推近時還是手機的形狀；blur：要模糊的地方（例如聊天室名稱）
     "cam": [...]}
  ]
}
橫式教學片（2026-11-24 起，DESIGN.md 14.8）另外可以用：
  "size": [1920, 1080],                             # 輸出尺寸（預設 1080×1920）；bg 要用同方向的背景（brand/motion/bg-loop-16x9.mp4）
  {"full": "title.mp4", "dur": 3.5}                 # 整個畫面直接放一段影片（標題卡、章節卡，用 kit/motion 元件算的）
  "chapters": [{"from": 4.2, "to": 60.0, "text": "方法一｜從銷售訂單開"}],   # 左上角的章節標籤（成品秒數）
  "captions": [{"from": 4.5, "to": 7.0, "text": "按上面的「建立發票」"}],     # 卡片下面的步驟字幕（成品秒數；「」裡的字用主色）
  "caption_y": 1010                                 # 步驟字幕的中心高度（預設在卡片和畫面底的正中間）
沒有 cam 的話用 crop（固定，或 crop_to 平滑移過去）。電腦畫面一定要用 cam 跟著點擊移動，不要一整段固定裁一塊。
點擊會有三個效果：畫面上的點擊波紋（ui 為 true 時）、卡片輕輕彈一下、背景從點擊位置泛起一圈品牌色漣漪。
另外輸出 <out>.events.json：每次點擊、換畫面在成品裡的秒數（配音效用）。
"""
import json
import math
import os
import subprocess
import sys

import re

from PIL import Image, ImageChops, ImageDraw, ImageFilter, ImageFont

W, H, FPS = 1080, 1920, 30          # 預設直式；shots.json 的 size 可以改（橫式教學片 1920×1080）
TEAL, SKY, NAVY = (0, 124, 138), (191, 229, 236), (18, 50, 74)
SS = 3
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def tokens():
    """品牌色票（kit/motion/tokens.css，從 brand/ 自動產生）：--oc-xxx → (r, g, b)"""
    css = open(os.path.join(ROOT, 'kit', 'motion', 'tokens.css'), encoding='utf-8').read()
    return {k: tuple(int(v[i:i + 2], 16) for i in (0, 2, 4)) for k, v in re.findall(r'--oc-([a-z-]+):\s*#([0-9A-Fa-f]{6})', css)}


FONT = os.path.join(ROOT, 'studio', 'remotion-public', 'fonts', 'NotoSansTC-Black.ttf')   # 品牌字型（和字幕同一個）


def ease(x):  # 頭尾慢、中間快
    x = max(0.0, min(1.0, x))
    return x * x * (3 - 2 * x)


def spring(x):  # 0→1，稍微過頭再回來
    x = max(0.0, min(1.0, x))
    return 1 - math.exp(-6 * x) * math.cos(9 * x)


class Reader:
    """用 ffmpeg 一格一格讀影片（已經處理好起點、變速、30fps）"""

    def __init__(self, src, start=0.0, dur=None, speed=1.0, loop=False, size=None):
        args = ['ffmpeg', '-v', 'error']
        if loop:
            args += ['-stream_loop', '-1']
        if start:
            args += ['-ss', f'{start:.3f}']
        args += ['-i', src]
        if dur is not None:
            args += ['-t', f'{dur * speed:.3f}']
        vf = f'setpts=(PTS-STARTPTS)/{speed},fps={FPS}'
        if size:
            vf += f',scale={size[0]}:{size[1]}'
        args += ['-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']
        probe = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', src],
                               capture_output=True, text=True).stdout.strip().split(',')
        self.w, self.h = size or (int(probe[0]), int(probe[1]))
        self.p = subprocess.Popen(args, stdout=subprocess.PIPE)
        self.last = None

    def next(self):
        n = self.w * self.h * 3
        buf = self.p.stdout.read(n)
        if len(buf) == n:
            self.last = Image.frombytes('RGB', (self.w, self.h), buf)
        return self.last

    def close(self):
        self.p.stdout.close()
        self.p.kill()


_cache = {}


def card_mask(w, h, r):
    k = ('m', w, h, r)
    if k not in _cache:
        if len(_cache) > 300:          # 推近時每格大小都不同，別讓快取一直長
            _cache.clear()
        ss = 2 if w * h > 400_000 else SS
        m = Image.new('L', (w * ss, h * ss), 0)
        ImageDraw.Draw(m).rounded_rectangle([0, 0, w * ss - 1, h * ss - 1], r * ss, fill=255)
        _cache[k] = m.resize((w, h), Image.LANCZOS)
    return _cache[k]


def card_shadow(w, h, r):
    k = ('s', w, h, r)
    if k not in _cache:
        pad = 80
        s = Image.new('L', (w + 2 * pad, h + 2 * pad), 0)
        ImageDraw.Draw(s).rounded_rectangle([pad, pad + 26, pad + w, pad + h + 26], r, fill=95)
        _cache[k] = (s.filter(ImageFilter.GaussianBlur(30)), pad)
    return _cache[k]


def ring(img, cx, cy, radius, width, color, alpha, fill=None, fill_alpha=0.0):
    """畫圓環（超取樣，邊緣平滑）"""
    r = int(radius + width + 2)
    if r <= 0 or alpha <= 0:
        return
    big = Image.new('RGBA', (2 * r * SS, 2 * r * SS), (0, 0, 0, 0))
    d = ImageDraw.Draw(big)
    c = r * SS
    if fill and fill_alpha > 0:
        d.ellipse([c - radius * SS, c - radius * SS, c + radius * SS, c + radius * SS], fill=(*fill, int(255 * fill_alpha)))
    d.ellipse([c - radius * SS, c - radius * SS, c + radius * SS, c + radius * SS], outline=(*color, int(255 * alpha)), width=max(1, int(width * SS)))
    patch = big.resize((2 * r, 2 * r), Image.LANCZOS)
    img.alpha_composite(patch, (int(cx - r), int(cy - r)))


def camera_at(cam, ts, aspect, sw, sh):
    """鏡頭關鍵格內插：回傳 (left, top, w, h)（原始畫面座標，已經限制在畫面內）"""
    if ts <= cam[0]['t']:
        a = b = cam[0]; k = 0.0
    elif ts >= cam[-1]['t']:
        a = b = cam[-1]; k = 0.0
    else:
        j = next(i for i in range(1, len(cam)) if cam[i]['t'] >= ts)
        a, b = cam[j - 1], cam[j]
        k = ease((ts - a['t']) / max(1e-6, b['t'] - a['t']))
    w = math.exp(math.log(a['w']) + (math.log(b['w']) - math.log(a['w'])) * k)   # 推拉用等比內插，速度看起來才平均
    cx = a['cx'] + (b['cx'] - a['cx']) * k
    cy = a['cy'] + (b['cy'] - a['cy']) * k
    h = w / aspect
    if h > sh:                      # 比原始畫面還高：縮小到剛好
        h = sh; w = h * aspect
    if w > sw:
        w = sw; h = w / aspect
    left = min(max(cx - w / 2, 0), sw - w)
    top = min(max(cy - h / 2, 0), sh - h)
    return left, top, w, h


def paste_clipped(dst, img, x, y):
    """把 img 貼到 dst 的 (x, y)，超出畫布的部分切掉"""
    x, y = int(x), int(y)
    l, t = max(0, -x), max(0, -y)
    r, b = min(img.width, dst.width - x), min(img.height, dst.height - y)
    if r <= l or b <= t:
        return
    dst.alpha_composite(img.crop((l, t, r, b)), (x + l, y + t))


def fit(box, cw, ch):
    """crop 的比例放進 box：盡量大、置中"""
    bx, by, bw, bh = box
    s = min(bw / cw, bh / ch)
    w, h = int(round(cw * s)), int(round(ch * s))
    return bx + (bw - w) // 2, by + (bh - h) // 2, w, h


class Overlays:
    """橫式教學片的章節標籤（左上）和步驟字幕（卡片下面）。樣子照品牌元件：章節＝oc-chip（深藍底白字）、
    字幕＝白底深藍字的膠囊，「」裡的字（按鈕、選單名稱）用主色。進場時間照 brand/motion.yaml 的 enter／exit。"""

    def __init__(self, spec, box):
        self.tk = tokens()
        self.chapters = spec.get('chapters', [])
        self.captions = spec.get('captions', [])
        bx, by, bw, bh = box
        self.cap_y = spec.get('caption_y', (by + bh + H) / 2)
        self.chip_xy = (bx, max(14, by - 70))
        self.cache = {}

    def active(self):
        return bool(self.chapters or self.captions)

    def pill(self, kind, text):
        k = (kind, text)
        if k in self.cache:
            return self.cache[k]
        tk = self.tk
        if kind == 'caption':
            size, h, padx, bg, ink, hi = 44, 88, 44, tk['role-surface'], tk['role-text'], tk['role-accent']
        else:
            size, h, padx, bg, ink, hi = 32, 60, 26, tk['role-device'], tk['white'], tk['sky']
        font = ImageFont.truetype(FONT, size)
        runs = []                                   # （字, 顏色）：「」裡面的字用主色
        for part in re.split(r'(「[^」]*」)', text):
            if part.startswith('「') and part.endswith('」'):
                runs += [('「', ink), (part[1:-1], hi), ('」', ink)]
            elif part:
                runs.append((part, ink))
        # 「」後面緊接全形標點（「建立發票」，）時，兩個字各留半格空白，看起來像空了一格：縮掉 0.45 字寬（審片 2026-11-24）
        xs, tw = [], 0.0
        for i, (r, _) in enumerate(runs):
            if i and runs[i - 1][0].endswith('」') and r[:1] in '，、。！？；：）':
                tw -= size * 0.45
            xs.append(tw)
            tw += font.getlength(r)
        w = int(tw + 2 * padx)
        m = 34                                      # 陰影的邊
        img = Image.new('RGBA', (w + 2 * m, h + 2 * m), (0, 0, 0, 0))
        sh = Image.new('L', img.size, 0)
        ImageDraw.Draw(sh).rounded_rectangle([m, m + 8, m + w, m + h + 8], h // 2 if kind == 'caption' else 18, fill=70 if kind == 'caption' else 90)
        shade = Image.new('RGBA', img.size, (*tk['role-text'], 0))
        shade.putalpha(sh.filter(ImageFilter.GaussianBlur(14)))
        img.alpha_composite(shade)
        d = ImageDraw.Draw(img)
        d.rounded_rectangle([m, m, m + w, m + h], h // 2 if kind == 'caption' else 18, fill=(*bg, 255))
        for (r, c), x in zip(runs, xs):
            d.text((m + padx + x, m + h / 2 + 1), r, font=font, fill=(*c, 255), anchor='lm')
        self.cache[k] = (img, m)
        return self.cache[k]

    @staticmethod
    def fade(t, a, b, din=0.22, dout=0.12):
        if t < a or t > b:
            return 0.0, 0.0
        p = min(1.0, (t - a) / din)
        q = min(1.0, max(0.0, (b - t) / dout))
        e = 1 - (1 - p) ** 3                        # out 緩動
        return min(e, q), (1 - e)

    def draw(self, frame, t):
        for c in self.chapters:
            a, off = self.fade(t, c['from'], c['to'])
            if a > 0:
                img, m = self.pill('chapter', c['text'])
                self.paste(frame, img, self.chip_xy[0] - m - off * 24, self.chip_xy[1] - m, a)
        for c in self.captions:
            a, off = self.fade(t, c['from'], c['to'])
            if a > 0:
                img, m = self.pill('caption', c['text'])
                self.paste(frame, img, (W - img.width) / 2, self.cap_y - img.height / 2 + off * 16, a)
        return frame

    @staticmethod
    def paste(frame, img, x, y, a):
        if a < 1:
            img = img.copy()
            img.putalpha(img.getchannel('A').point(lambda v: int(v * a)))
        paste_clipped(frame, img, x, y)


def main():
    global W, H
    spec_path = sys.argv[1]
    base = os.path.dirname(os.path.abspath(spec_path))
    spec = json.load(open(spec_path, encoding='utf-8'))
    W, H = spec.get('size', [W, H])
    P = lambda p: p if os.path.isabs(p) else os.path.join(base, p)
    box = spec.get('box', [60, 285, 900, 1155])
    ov = Overlays(spec, box)
    put = lambda img, t: enc.stdin.write((ov.draw(img.convert('RGBA'), t).convert('RGB') if ov.active() else img.convert('RGB')).tobytes())
    out = P(spec.get('out', 'screen.mp4'))
    bg = Reader(P(spec['bg']), loop=True, size=(W, H))
    enc = subprocess.Popen(['ffmpeg', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}', '-r', str(FPS), '-i', '-',
                            '-c:v', 'libx264', '-crf', '12', '-preset', 'slow', '-pix_fmt', 'yuv420p', out + '.video.mp4'], stdin=subprocess.PIPE)
    events = {'taps': [], 'shots': []}
    t_out = 0.0
    prev_kind = None
    for si, shot in enumerate(spec['shots']):
        if 'bg' in shot:
            n = round(shot['bg'] * FPS)
            for i in range(n):
                put(bg.next(), t_out + i / FPS)
            events['shots'].append({'at': round(t_out, 3), 'kind': 'bg'})
            t_out += n / FPS
            prev_kind = 'bg'
            continue
        if 'full' in shot:                           # 整個畫面直接放一段影片（標題卡、章節卡）
            n = round(shot['dur'] * FPS)
            rd = Reader(P(shot['full']), start=shot.get('in', 0.0), dur=shot['dur'], size=(W, H))
            for i in range(n):
                put(rd.next(), t_out + i / FPS)
            rd.close()
            events['shots'].append({'at': round(t_out, 3), 'kind': 'full', 'src': shot['full']})
            t_out += n / FPS
            prev_kind = 'full'
            continue
        speed = shot.get('speed', 1.0)
        n = round(shot['dur'] * FPS)
        rd = Reader(P(shot['src']), start=shot['in'], dur=shot['dur'], speed=speed)
        device = shot.get('device')
        bezel = 14 if device == 'phone' else 0
        if 'cam' in shot:
            # 卡片比例：手機用原始畫面比例（整個手機畫面），其他用 box 的比例（滿版）
            aspect = rd.w / rd.h if device == 'phone' else box[2] / box[3]
            inner = [box[0] + bezel, box[1] + bezel, box[2] - 2 * bezel, box[3] - 2 * bezel]
            x, y, w, h = fit(inner, aspect, 1)
            cam = sorted(shot['cam'], key=lambda c: c['t'])
            c0 = None
        else:
            c0 = shot['crop']
            c1 = shot.get('crop_to', c0)
            x, y, w, h = fit(box, c0[2], c0[3])
        radius = shot.get('radius', 32)
        shadow, pad = card_shadow(w, h, radius)
        kind = shot.get('kind', os.path.basename(shot['src']))
        enter = kind != prev_kind            # 換了一種畫面（電腦↔手機）：卡片彈進來
        prev_kind = kind
        events['shots'].append({'at': round(t_out, 3), 'kind': kind, 'enter': enter})
        src_t = lambda i: shot['in'] + (i / FPS) * speed   # 這一格對應原始影片的秒數
        taps = shot.get('taps', [])
        for tp in taps:
            events['taps'].append(round(t_out + (tp['t'] - shot['in']) / speed, 3))
        bx0, by0, bw0, bh0 = box
        clip = None
        if device == 'phone':
            # 手機推近時：整支手機（外框連畫面）一起放大，手機裡的內容永遠完整；超出範圍的上下用淡出切掉
            clip = Image.new('L', (W, H), 0)
            ImageDraw.Draw(clip).rectangle([bx0, by0, bx0 + bw0, by0 + bh0], fill=255)
            feather = 40
            for k_ in range(feather):
                v = int(255 * (k_ + 1) / (feather + 1))
                ImageDraw.Draw(clip).line([(bx0, by0 + k_), (bx0 + bw0, by0 + k_)], fill=v)
                ImageDraw.Draw(clip).line([(bx0, by0 + bh0 - k_), (bx0 + bw0, by0 + bh0 - k_)], fill=v)
        for i in range(n):
            frame = bg.next().convert('RGBA')
            ts = src_t(i)
            # 卡片：換畫面時彈進來；點擊時輕輕彈一下
            s = 1.0
            a = 1.0
            if enter and si > 0:
                e = i / 9
                if e < 1:
                    s = 0.9 + 0.1 * spring(e)
                    a = min(1.0, 0.35 + e * 1.3)   # 第一格就要看得到，不然會閃一下空白
            for tp in taps:
                dt = (ts - tp['t']) / speed
                if 0 <= dt <= 0.35:
                    s *= 1 + 0.018 * math.sin(math.pi * dt / 0.35)
            # 這一格：原始畫面取哪一塊（csx, csy, csw, csh）、畫在畫布哪裡（left, top, Wd, Hd）、放大倍率 z
            if device == 'phone':
                fx, fy, fw, _ = camera_at(cam, ts, rd.w / rd.h, rd.w, rd.h)
                fcx, fcy = fx + fw / 2, fy + (fw / (rd.w / rd.h)) / 2
                z = max(1.0, rd.w / fw) * s
                csx, csy, csw, csh = 0, 0, rd.w, rd.h
                px_, py_ = x + fcx * w / rd.w, y + fcy * h / rd.h          # 焦點在不放大時的位置
                cx_, cy_ = bx0 + bw0 / 2, by0 + bh0 / 2
                pull = min(1.0, max(0.0, (z - 1) / 0.5)) * 0.6               # 放大越多，焦點越往畫面中間移
                tx_, ty_ = px_ + (cx_ - px_) * pull, py_ + (cy_ - py_) * pull
                left, top, Wd, Hd = tx_ + (x - px_) * z, ty_ + (y - py_) * z, w * z, h * z
                bzw = bezel * z
                if Wd + 2 * bzw <= bw0:                                       # 左右放得下就不要超出範圍
                    left = min(max(left, bx0 + bzw), bx0 + bw0 - bzw - Wd)
                if Hd + 2 * bzw <= bh0:
                    top = min(max(top, by0 + bzw), by0 + bh0 - bzw - Hd)
                # 鏡頭貼著手機畫面最下面（點送出、底部跳出的選單）時，整支手機往上移，讓最下面那一列落在淡出範圍之上；
                # 不然推近時最下面一列會被淡出切掉（2026-11-17「拍照／相片影片」）。離底部 300 像素內慢慢套用，鏡頭移過去不會跳
                fh = fw / (rd.w / rd.h)
                near = min(1.0, max(0.0, (fy + fh - (rd.h - 300)) / 300))
                lift = by0 + bh0 - 4 - bzw - Hd
                if near > 0 and lift < top:
                    top += (lift - top) * near
            else:
                if c0 is None:
                    csx, csy, csw, csh = camera_at(cam, ts, w / h, rd.w, rd.h)
                else:
                    k = ease(i / max(1, n - 1)) if c1 != c0 else 0
                    csx, csy, csw, csh = c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2], c0[3]
                z = s
                Wd, Hd = w * s, h * s
                left, top = x + (w - Wd) / 2, y + (h - Hd) / 2
            to_canvas = lambda sx, sy: (left + (sx - csx) * Wd / csw, top + (sy - csy) * Hd / csh)
            # 背景漣漪：從點擊的位置泛開，在卡片後面（只看得到卡片外面那一圈）
            for tp in taps:
                dt = (ts - tp['t']) / speed
                if 0 <= dt <= 0.8:
                    px, py = to_canvas(tp['x'], tp['y'])
                    q = dt / 0.8
                    ring(frame, px, py, 80 + q * 820, 18 * (1 - q) + 4, TEAL, 0.38 * (1 - q))
                    if dt <= 0.5:
                        ring(frame, px, py, 60 + (dt / 0.5) * 520, 10, SKY, 0.7 * (1 - dt / 0.5))
            src = rd.next()
            if shot.get('blur'):
                src = src.copy()
                for bbx, bby, bbw, bbh in shot['blur']:   # 不該入鏡的地方（聊天室名稱、貼圖）模糊掉
                    region = src.crop((bbx, bby, bbx + bbw, bby + bbh)).filter(ImageFilter.GaussianBlur(28))
                    src.paste(region, (bbx, bby))
            iw, ih = max(1, int(round(Wd))), max(1, int(round(Hd)))
            ileft, itop = int(round(left)), int(round(top))
            card = src.crop((int(csx), int(csy), int(csx + csw), int(csy + csh))).resize((iw, ih), Image.LANCZOS).convert('RGBA')
            card.putalpha(card_mask(iw, ih, max(1, int(radius * z))))
            if a < 1:
                card.putalpha(card.getchannel('A').point(lambda v: int(v * a)))
            layer = Image.new('RGBA', frame.size, (0, 0, 0, 0))
            sh_img = shadow if (iw, ih) == (w, h) else shadow.resize((int(shadow.width * iw / w), int(shadow.height * ih / h)))
            spad = int(pad * iw / w)
            shade = Image.new('RGBA', sh_img.size, (*NAVY, 0))
            shade.putalpha(sh_img.point(lambda v: int(v * a)))
            frame_shadow_pos = (ileft - spad, itop - spad)
            if bezel:
                bz = int(round(bezel * z))
                body = Image.new('RGBA', (iw + 2 * bz, ih + 2 * bz), (0, 0, 0, 0))
                ImageDraw.Draw(body).rounded_rectangle([0, 0, iw + 2 * bz - 1, ih + 2 * bz - 1], int((radius + bezel) * z), fill=(*NAVY, int(255 * a)))
                paste_clipped(layer, body, ileft - bz, itop - bz)
            paste_clipped(layer, card, ileft, itop)
            # 畫面上的點擊波紋（錄影裡本來沒有的才畫）
            for tp in taps:
                if not tp.get('ui', True):
                    continue
                dt = (ts - tp['t']) / speed
                if -0.12 <= dt <= 0.75:
                    px, py = to_canvas(tp['x'], tp['y'])
                    q = max(0.0, dt) / 0.75
                    ring(layer, px, py, (44 + 40 * ease(q)) * min(z, 1.4), 7, TEAL, 0.95 * (1 - q), fill=SKY, fill_alpha=0.22 * (1 - q))   # 填色很淡，不能蓋住按鈕字
            # 框選提示：限制在畫面（手機螢幕）範圍內
            for bx_ in shot.get('boxes', []):
                if bx_['from'] <= ts <= bx_['to']:
                    q = min(1.0, (ts - bx_['from']) / 0.2, (bx_['to'] - ts) / 0.18)
                    (rx, ry), (rx2, ry2) = to_canvas(bx_['rect'][0], bx_['rect'][1]), to_canvas(bx_['rect'][0] + bx_['rect'][2], bx_['rect'][1] + bx_['rect'][3])
                    m = 8
                    rx, ry = max(rx - m, left + 6), max(ry - m, top + 6)
                    rx2, ry2 = min(rx2 + m, left + Wd - 6), min(ry2 + m, top + Hd - 6)
                    ImageDraw.Draw(layer).rounded_rectangle([rx, ry, rx2, ry2], 26, outline=(*TEAL, int(255 * q)), width=8)
            if clip is not None:
                layer.putalpha(ImageChops.multiply(layer.getchannel('A'), clip))
            # 陰影只在不放大時畫（放大時手機會超出範圍，陰影沒有意義）
            if z <= 1.05:
                paste_clipped(frame, shade, *frame_shadow_pos)
            frame.alpha_composite(layer)
            put(frame, t_out + i / FPS)
        rd.close()
        t_out += n / FPS
    enc.stdin.close()
    enc.wait()
    bg.close()
    if spec.get('audio'):
        subprocess.run(['ffmpeg', '-y', '-v', 'error', '-i', out + '.video.mp4', '-i', P(spec['audio']), '-map', '0:v', '-map', '1:a', '-c:v', 'copy',
                        '-c:a', 'aac', '-b:a', '192k', '-shortest', out], check=True)
        os.remove(out + '.video.mp4')
    else:
        os.replace(out + '.video.mp4', out)
    json.dump(events, open(out + '.events.json', 'w'), indent=1)
    print(f'→ {out}（{t_out:.2f} 秒）；點擊 {len(events["taps"])} 次')


if __name__ == '__main__':
    main()
