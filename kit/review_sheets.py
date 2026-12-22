"""審片抽圖（階段 8 用）：把成片抽成幾張對照圖，存在 qa/。

用法：uv run --project kit python kit/review_sheets.py <單集資料夾> [--video 成片] [--out 資料夾]
產出：
  sheet-overview.jpg  每 0.5 秒一格，疊上五個平台的安全區（紅色是會被擋住、裁掉的地方），格子下面標秒數
  sheet-taps.jpg      每次點擊的前 0.2 秒、當下、後 0.4 秒（看鏡頭有沒有跟到、點擊效果對不對）
  sheet-cuts.jpg      每次換畫面的前 0.1 秒、後 0.1 秒（看轉場有沒有閃、空白）
  sheet-outro.jpg     結尾 logo 動畫（每 0.25 秒）
  frames/             原尺寸的關鍵格：第一格、每句旁白開始、每次點擊當下、每次換畫面、結尾最後一格。
                      看字清不清楚、有沒有切到字要看這些（小圖看不出來）
                      沒有配音（沒有 voice/timing.json）時，「每句旁白開始」改成每句步驟字幕（shots.json 的 captions）
                      的中間點：cap<N>.jpg 是第 N 句

橫式教學片（單集 brief.yaml 寫 format: tutorial，DESIGN.md 14.8）不一樣的地方：
  - 縮圖照成片的比例（1920×1080 → 320×180），一排 6 格、一頁最多 8 排，放不下就分頁（sheet-overview-1.jpg、-2.jpg…）。
    sheet-overview 改成每 1 秒一格（2 分鐘的片每 0.5 秒一格太多張；很短的空白看 sheet-blank）。
  - 不疊直式的五個平台安全區，改成框出版面：藍框＝卡片範圍（shots.json 的 box，那一秒是系統畫面才框）、
    橘框＝章節標籤和步驟字幕膠囊（那一秒有出現才框），膠囊和卡片重疊的地方塗紅。frames/ 也一樣（框畫在範圍外面，不蓋到字）。
  - 版面檢查：照 kit/compose.py 的畫法算出每個章節標籤、每句步驟字幕膠囊的位置，印出範圍；超出畫面、和卡片重疊、互相重疊的列出來。
  - sheet-blank.jpg：逐格掃「卡片中間整片空白」（讀取中的空白頁），印出時間範圍，每段放一格（紅框是掃的範圍）。
"""
import glob
import json
import os
import re
import subprocess
import sys
from io import BytesIO

import yaml
from PIL import Image, ImageDraw, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FONT = os.path.join(ROOT, 'studio', 'remotion-public', 'fonts', 'NotoSansTC-Black.ttf')
sys.path.insert(0, os.path.join(ROOT, 'kit'))
import compose  # noqa: E402  章節標籤、步驟字幕膠囊的大小位置照 compose.py 實際畫的算
from qa import quality_for  # noqa: E402  套 brief.yaml 的 format（formats.tutorial）

# 審片用的框線顏色（只畫在抽圖上，不是品牌元件）
CARD_LINE, PILL_LINE, BAD = (0, 150, 255), (255, 140, 0), (224, 69, 58)

# 「卡片中間整片空白」：卡片四邊各去掉 20%（側欄、上面的選單列常常還在），中間 99% 以上的點是同一個灰階（差 3 以內）就算空白，
# 游標還在畫面上也算。2026-11-24 用 episodes/2026-11-24-電腦版開電子發票教學 校過：讀取中的空白頁 ≥ 0.997，字很少的表單最多 0.975。
BLANK_INSET, BLANK_TOLERANCE, BLANK_SHARE = 0.2, 3, 0.99


def grab(video, t, size=None):
    vf = ['-vf', f'scale={size[0]}:{size[1]}'] if size else []
    out = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{t:.3f}', '-i', video, '-frames:v', '1', *vf, '-f', 'image2pipe', '-vcodec', 'png', '-'],
                         capture_output=True).stdout
    return Image.open(BytesIO(out)).convert('RGB') if out else None


def overlay(im, zone):
    """安全區疊圖（座標以 1080×1920 換算）"""
    w, h = im.size
    k = w / 1080
    ov = Image.new('RGBA', im.size, (0, 0, 0, 0))
    d = ImageDraw.Draw(ov)
    red = (224, 69, 58, 70)
    top, bottom, left, right = zone['top'] * k, zone['bottom'] * k, zone['left'] * k, zone['right'] * k
    cy, cw = zone['column']['from_y'] * k, zone['column']['width'] * k
    d.rectangle([0, 0, w, top], fill=red)
    d.rectangle([0, h - bottom, w, h], fill=red)
    d.rectangle([0, top, left, h - bottom], fill=red)
    d.rectangle([w - right, top, w, cy], fill=red)
    d.rectangle([w - cw, cy, w, h - bottom], fill=red)
    return Image.alpha_composite(im.convert('RGBA'), ov).convert('RGB')


def sheet(images, labels, cols, path, page_rows=None):
    """排成對照圖。page_rows：一頁最多幾排，超過就分頁（name-1.jpg、name-2.jpg…）。回傳寫出的檔名。"""
    base = path[:-4]
    for old in [path, *glob.glob(base + '-*.jpg')]:   # 先清掉上次的（上次可能分了不同頁數）
        if os.path.exists(old):
            os.remove(old)
    per = cols * page_rows if page_rows else len(images)
    pages = [(images[i:i + per], labels[i:i + per]) for i in range(0, len(images), per)]
    paths = [path] if len(pages) == 1 else [f'{base}-{n + 1}.jpg' for n in range(len(pages))]
    tw, th = images[0].size
    font = ImageFont.truetype(FONT, 20)
    for (ims, labs), p in zip(pages, paths):
        rows = (len(ims) + cols - 1) // cols
        s = Image.new('RGB', (cols * tw, rows * (th + 30)), 'white')
        d = ImageDraw.Draw(s)
        for i, (im, lab) in enumerate(zip(ims, labs)):
            x, y = (i % cols) * tw, (i // cols) * (th + 30)
            s.paste(im, (x, y))
            d.text((x + 6, y + th + 3), lab, fill=(18, 50, 74), font=font)
        s.save(p, quality=88)
    return [os.path.basename(p)[:-4] for p in paths]


def video_duration(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=duration', '-of', 'csv=p=0', path],
                         capture_output=True, text=True).stdout
    # ffprobe 有時多印逗號（例如「403.200000,」：完整版 ffmpeg concat 接出來的檔），只取第一個數字
    m = re.search(r'\d+(?:\.\d+)?', out)
    return float(m.group(0)) if m else None


def card_spans(ev_shots, screen_end):
    """哪幾段是系統畫面的卡片（不算整個畫面放的標題卡、章節卡、純背景）：[(開始, 結束)]，成品秒數"""
    spans = []
    for i, s_ in enumerate(ev_shots):
        end = ev_shots[i + 1]['at'] if i + 1 < len(ev_shots) else screen_end
        if s_.get('kind') not in ('full', 'bg'):
            spans.append((s_['at'], end))
    return spans


def in_spans(t, spans):
    return any(a - 1e-3 <= t < b - 1e-3 for a, b in spans)   # 剛好在換畫面那一格算下一段


def xywh(box):
    return box[0], box[1], box[0] + box[2], box[1] + box[3]


def overlaps(r, s):
    return r[0] < s[2] and r[2] > s[0] and r[1] < s[3] and r[3] > s[1]


class TutorialLayout:
    """橫式教學片的版面：卡片範圍、章節標籤、步驟字幕膠囊。位置照 kit/compose.py 的 Overlays 算（進場的位移不算）。"""

    def __init__(self, shots, size, spans):
        self.size = size
        self.spans = spans
        box = shots.get('box') or [60, 285, 900, 1155]
        compose.W, compose.H = size                    # 字幕膠囊的高度照成品尺寸算（compose.py 的 caption_y 預設）
        ov = compose.Overlays(shots, box)
        self.card = xywh(box)
        self.items = []                                # (開始, 結束, 種類, 文字, 範圍)
        for kind, label, cues in (('chapter', '章節標籤', shots.get('chapters', [])), ('caption', '步驟字幕', shots.get('captions', []))):
            for c in cues:
                img, m = ov.pill(kind, c['text'])
                w, h = img.width - 2 * m, img.height - 2 * m
                x, y = ov.chip_xy if kind == 'chapter' else ((size[0] - w) / 2, ov.cap_y - h / 2)
                self.items.append((c['from'], c['to'], label, c['text'], (x, y, x + w, y + h)))

    def draw(self, im, t, lw):
        """疊版面框（lw：線寬，輸出圖的像素）。框畫在範圍外面，不蓋到裡面的字"""
        k = im.width / self.size[0]
        ov = Image.new('RGBA', im.size, (0, 0, 0, 0))
        d = ImageDraw.Draw(ov)
        card = self.spans is None or in_spans(t, self.spans)

        def frame(r, color):
            d.rectangle([r[0] * k - lw, r[1] * k - lw, r[2] * k + lw - 1, r[3] * k + lw - 1], outline=(*color, 255), width=lw)

        if card:
            frame(self.card, CARD_LINE)
        for a, b, _, _, r in self.items:
            if a <= t < b:
                frame(r, PILL_LINE)
                if card and overlaps(r, self.card):
                    d.rectangle([max(r[0], self.card[0]) * k, max(r[1], self.card[1]) * k, min(r[2], self.card[2]) * k, min(r[3], self.card[3]) * k],
                                fill=(*BAD, 110))
        return Image.alpha_composite(im.convert('RGBA'), ov).convert('RGB')

    def check(self):
        """版面檢查：每種膠囊的範圍，超出畫面、和卡片重疊、同時出現又互相重疊的列出來"""
        W, H = self.size
        c = self.card
        lines = [f'卡片 x {c[0]:.0f}–{c[2]:.0f}、y {c[1]:.0f}–{c[3]:.0f}']
        bad = []
        for label in ('章節標籤', '步驟字幕'):
            rs = [it for it in self.items if it[2] == label]
            if not rs:
                continue
            x0, y0 = min(r[4][0] for r in rs), min(r[4][1] for r in rs)
            x1, y1 = max(r[4][2] for r in rs), max(r[4][3] for r in rs)
            lines.append(f'{label} {len(rs)} 個 x {x0:.0f}–{x1:.0f}、y {y0:.0f}–{y1:.0f}（離畫面上 {y0:.0f}、下 {H - y1:.0f}、左 {x0:.0f}、右 {W - x1:.0f}）')
        for i, (a, b, label, text, r) in enumerate(self.items):
            where = f'{label}「{text}」（{a:.1f}s）'
            if r[0] < 0 or r[1] < 0 or r[2] > W or r[3] > H:
                bad.append(f'{where}超出畫面')
            if overlaps(r, c):
                bad.append(f'{where}和卡片重疊')
            for a2, b2, label2, text2, r2 in self.items[i + 1:]:
                if a < b2 and a2 < b and overlaps(r, r2):
                    bad.append(f'{where}和{label2}「{text2}」重疊')
        return lines, bad


def blank_card(video, box, spans, fps):
    """逐格掃卡片中間是不是整片空白（讀取中的空白頁）：回傳 [(第一格秒數, 最後一格秒數, 格數)]"""
    bx, by, bw, bh = box
    x, y, w, h = int(bx + bw * BLANK_INSET), int(by + bh * BLANK_INSET), int(bw * (1 - 2 * BLANK_INSET)), int(bh * (1 - 2 * BLANK_INSET))
    sw, sh = 240, 135
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', video, '-vf', f'crop={w}:{h}:{x}:{y},scale={sw}:{sh}:flags=area',
                          '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], stdout=subprocess.PIPE)
    hits, i = [], 0
    while True:
        buf = p.stdout.read(sw * sh)
        if len(buf) < sw * sh:
            break
        if in_spans(i / fps, spans):
            hist = Image.frombytes('L', (sw, sh), buf).histogram()
            mode = max(range(256), key=hist.__getitem__)
            if sum(hist[max(0, mode - BLANK_TOLERANCE):mode + BLANK_TOLERANCE + 1]) >= BLANK_SHARE * sw * sh:
                hits.append(i)
        i += 1
    p.wait()
    runs = []
    for f in hits:
        if runs and f == runs[-1][1] + 1:
            runs[-1][1] = f
        else:
            runs.append([f, f])
    return [(a / fps, b / fps, b - a + 1) for a, b in runs], (x, y, x + w, y + h)


def main():
    d = os.path.abspath(sys.argv[1])
    ep = yaml.safe_load(open(os.path.join(d, 'episode.yaml'), encoding='utf-8'))
    bp = os.path.join(d, 'brief.yaml')
    brief = (yaml.safe_load(open(bp, encoding='utf-8')) if os.path.exists(bp) else None) or {}
    q = quality_for(brief)
    tutorial = (brief.get('format') or '').startswith('tutorial')   # tutorial、tutorial_full（完整版）
    video = sys.argv[sys.argv.index('--video') + 1] if '--video' in sys.argv else os.path.join(d, ep.get('final') or 'publish/final.mp4')
    out = sys.argv[sys.argv.index('--out') + 1] if '--out' in sys.argv else os.path.join(d, 'qa')
    os.makedirs(os.path.join(out, 'frames'), exist_ok=True)
    # 用影片軌的長度（整個檔案的長度可能是音軌，比畫面長，最後一格會抓不到）
    st = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height,r_frame_rate,duration', '-of', 'json', video],
                                   capture_output=True, text=True).stdout)['streams'][0]
    dur = float(st['duration'])
    vw, vh = st['width'], st['height']
    num, den = map(int, st['r_frame_rate'].split('/'))
    fps = num / den
    shots = json.load(open(os.path.join(d, 'shots.json'), encoding='utf-8')) if os.path.exists(os.path.join(d, 'shots.json')) else {}
    ev = os.path.join(d, shots.get('out', 'publish/screen.mp4') + '.events.json')
    events = json.load(open(ev, encoding='utf-8')) if os.path.exists(ev) else {}
    taps = events.get('taps', [])
    ev_shots = events.get('shots', [])
    cuts = [s_['at'] for s_ in ev_shots if s_['at'] > 0]
    if vw > vh:   # 橫式：縮圖照比例，一頁 1920 寬（6 格），最多 8 排
        small, cols, page_rows, step = (320, round(320 * vh / vw)), {'overview': 6, 'taps': 6, 'cuts': 6, 'outro': 4, 'blank': 6}, 8, 1.0
    else:         # 直式（原本的樣子）
        small, cols, page_rows, step = (180, round(180 * vh / vw)), {'overview': 12, 'taps': 9, 'cuts': 10, 'outro': 8}, None, 0.5
    layout = None
    if tutorial:
        screen = os.path.join(d, shots.get('out', 'publish/screen.mp4'))
        screen_end = (video_duration(screen) if os.path.exists(screen) else None) or dur
        spans = card_spans(ev_shots, screen_end) if ev_shots else None
        layout = TutorialLayout(shots, (vw, vh), spans) if shots else None
        mark = (lambda im, t, lw: layout.draw(im, t, lw)) if layout else (lambda im, t, lw: im)
    else:
        zone = q['layout']['safe_zone']
        mark = lambda im, t, lw: overlay(im, zone)   # noqa: E731
    made = []
    # 1. 整支每 0.5 秒（橫式每 1 秒）
    ts = [round(i * step, 2) for i in range(int(dur / step) + 1) if i * step < dur - 0.05]
    ims = [mark(grab(video, t, small), t, 2) for t in ts]
    made += sheet(ims, [f'{t:.1f}s' for t in ts], cols['overview'], os.path.join(out, 'sheet-overview.jpg'), page_rows)
    # 2. 點擊前後
    if taps:
        ims, labs = [], []
        for t in taps:
            for off in (-0.2, 0.0, 0.4):
                ims.append(grab(video, max(0, t + off), small))
                labs.append(f'點擊 {t:.2f}s {off:+.1f}')
        made += sheet(ims, labs, cols['taps'], os.path.join(out, 'sheet-taps.jpg'), page_rows)
    # 3. 換畫面前後
    if cuts:
        ims, labs = [], []
        for t in cuts:
            for off in (-0.1, 0.1):
                ims.append(mark(grab(video, max(0, t + off), small), max(0, t + off), 2))
                labs.append(f'換畫面 {t:.2f}s {off:+.1f}')
        made += sheet(ims, labs, cols['cuts'], os.path.join(out, 'sheet-cuts.jpg'), page_rows)
    # 4. 結尾（最後 4 秒）
    start = max(0, dur - 4.1)
    ts = [start + i * 0.25 for i in range(int((dur - start) / 0.25))]
    made += sheet([grab(video, t, small) for t in ts], [f'{t:.2f}s' for t in ts], cols['outro'], os.path.join(out, 'sheet-outro.jpg'), page_rows)
    # 5. 原尺寸關鍵格：有配音用每句旁白開始，沒有配音用每句步驟字幕的中間
    tp = os.path.join(d, 'voice', 'timing.json')
    if os.path.exists(tp):
        keys = [(f'line{l["id"]}', l['start'] + 0.3) for l in json.load(open(tp, encoding='utf-8'))]
    else:
        keys = [(f'cap{i + 1}', (c['from'] + c['to']) / 2) for i, c in enumerate(shots.get('captions', []))]
    keys = [('00-first', 0.0)] + keys
    keys += [(f'tap{i + 1}', t + 0.15) for i, t in enumerate(taps)] + [(f'cut{i + 1}', t + 0.25) for i, t in enumerate(cuts)]
    keys += [('99-outro-end', dur - 0.05)]
    for f in os.listdir(os.path.join(out, 'frames')):
        os.remove(os.path.join(out, 'frames', f))
    saved, missing = 0, []
    for name, t in keys:
        t = min(t, dur - 0.05)
        im = grab(video, t)
        if im:
            mark(im, t, 3).save(os.path.join(out, 'frames', f'{name}.jpg'), quality=90)
            saved += 1
        else:
            missing.append(f'{name}（{t:.2f}s）')
    notes = []
    if tutorial:
        # 6. 版面（章節標籤、步驟字幕、卡片）
        if layout:
            lines, bad = layout.check()
            notes.append('版面：' + '｜'.join(lines))
            notes.append('  ✓ 都在畫面內、不和卡片重疊、不互相重疊' if not bad else '  ⚠ ' + '\n  ⚠ '.join(bad))
        # 7. 卡片中間整片空白（讀取中的空白頁）
        blank_path = os.path.join(out, 'sheet-blank.jpg')
        for old in [blank_path, *glob.glob(blank_path[:-4] + '-*.jpg')]:
            if os.path.exists(old):
                os.remove(old)
        if not ev_shots:
            notes.append(f'卡片空白：沒有 {os.path.relpath(ev, d)}，不知道哪幾段是系統畫面，沒有掃')
        else:
            runs, region = blank_card(video, shots.get('box') or q['layout']['card_box'], spans, fps)
            if runs:
                notes.append(f'卡片中間整片空白（讀取中的空白頁）{len(runs)} 段，共 {sum(n for _, _, n in runs)} 格：')
                notes += [f'  {a:.2f}–{b:.2f}s（{n} 格，{n / fps:.2f} 秒）' for a, b, n in runs]
                ims, labs = [], []
                for a, b, n in runs:
                    im = grab(video, (a + b) / 2, small)
                    k = im.width / vw
                    ImageDraw.Draw(im).rectangle([region[0] * k, region[1] * k, region[2] * k, region[3] * k], outline=BAD, width=2)
                    ims.append(im)
                    labs.append(f'{a:.2f}–{b:.2f}s {n} 格')
                made += sheet(ims, labs, cols['blank'], blank_path, page_rows)
            else:
                notes.append('卡片中間整片空白：沒有')
    print(f'→ {out}：{"、".join(made)}，frames/ {saved} 張' + (f'；⚠ 抓不到：{"、".join(missing)}' if missing else ''))
    for n in notes:
        print(n)


if __name__ == '__main__':
    main()
