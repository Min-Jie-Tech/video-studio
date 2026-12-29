"""通用審片（/rough-cut 用，任何品牌都能跑；DESIGN.md 14.14）：量 studio 剪輯專案的輸出、抽圖給審片 Agent 看。

用法（在專案根目錄；studio 服務要開著，先 render 出預覽版或成品）：
  uv run --project kit python kit/review_cut.py <專案 id> [--video 影片] [--no-sheets]
規格是 brand/quality.yaml 的 general，不套 OneClick 功能影片的規則。產出在 projects/<id>/qa/：
  report.md、report.json  自動品檢；有不通過的項目結束碼 1。提醒可以在 qa/waivers.yaml 寫理由放行
                          成品還會看 qa/review.md：審片 Agent 判定不通過就擋下來。使用者知道剩什麼問題、說要先用，才寫
                          `審片沒過: <他的原話>` 放行
  timeline.md             品牌、字幕、字卡、爆字、插入畫面、換畫面在幾秒（審片 Agent 照這份讀內容）
  sheet-overview.jpg      每 0.5 秒一格（超過 60 秒的片每 1 秒），紅色是平台會擋住的地方
  sheet-cuts.jpg          每次換畫面的前後 0.1 秒
  sheet-ending.jpg        最後 4 秒
  frames/                 放大到 1080 寬的關鍵格：第一格、字卡、爆字、插入畫面（前中後）、插入畫面上的每一頁字幕（over）、抽樣的字幕、最後一格
另外請 studio 把每樣字畫出來比對「字不能重疊」（要算十幾秒）；插入畫面裡本來就有的字量不到，由審片 Agent 看 over 圖。
"""
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'kit'))
import qa  # noqa: E402
from review_sheets import grab, overlay, sheet  # noqa: E402

CAPTION_FRAMES = 8        # 原尺寸的字幕格最多抽幾張（其他的看總覽）
JOBS = 4                  # 同時抽幾格


# ── 讀資料 ──

def load_yaml(path):
    if not os.path.exists(path):
        return {}
    with open(path, encoding='utf-8') as f:
        return yaml.safe_load(f) or {}


def api(pid, tail=''):
    return f'/api/projects/{urllib.parse.quote(pid)}{tail}'


def reading(pid):
    """現在的內容和調過順序的接點；沒調過順序，或服務還是舊版，就是空的"""
    try:
        text = studio_text(api(pid, '/reading.txt'))
    except urllib.error.HTTPError:
        return []
    return text.splitlines() if '── 接點' in text else []


def studio_text(path):
    with urllib.request.urlopen(qa.STUDIO + path, timeout=30) as r:
        return r.read().decode('utf-8')


def pick_video(out_dir):
    """最新版本的輸出：版本號最大的，同版本成品優先於預覽版；乾淨版不算。回傳（路徑, 版本, 是不是預覽版）"""
    found = []
    for p in glob.glob(os.path.join(glob.escape(out_dir), '*.mp4')):
        m = re.search(r'-v(\d+)(-preview)?\.mp4$', os.path.basename(p))
        if m:
            found.append((int(m.group(1)), not m.group(2), p))
    if not found:
        return None
    v, full, p = max(found)
    return p, v, not full


def changed_since(log, version):
    """輸出之後改了什麼。只改封面不影響影片，不算"""
    return [e for e in log if e['version'] > version and e.get('op') != 'cover']


NO_BRAND = '還沒設定'


def own_brand(local, pack):
    """這支片是誰的品牌：專案風格包的 brand_kit.name → 這台電腦預設風格包的 → 還沒有品牌（不會當成 OneClick）"""
    name = (pack.get('brand_kit') or {}).get('name')
    if not name:
        default = local.get('default_pack') or ''
        name = (load_yaml(os.path.join(ROOT, 'packs', default, 'pack.yaml')).get('brand_kit') or {}).get('name') if default else None
        if not name:
            name = 'OneClick' if default.startswith('oneclick-') else default
    return name or NO_BRAND


# ── 檢查（只看資料，不碰檔案，方便測試）──

def other_brand(props, brand):
    """別的品牌的片裡，角落 logo、結尾卡還是 OneClick 的：回傳哪些地方"""
    if brand.lower() == 'oneclick':
        return []
    bad = []
    wm = (props.get('watermark') or {}).get('src') or ''
    if 'oneclick' in wm.lower():
        bad.append('角落 logo')
    ou = props.get('outro') or {}
    if 'oneclick' in (ou.get('logo') or '').lower() or ou.get('parts'):
        bad.append('結尾 logo')
    end = ou.get('ending') or {}
    if 'oneclick' in json.dumps(end.get('logo') or {}).lower():
        bad.append('片尾的 logo')
    texts = [end.get('say'), (end.get('ask') or {}).get('big'), (end.get('ask') or {}).get('small'), ou.get('title'), ou.get('subtitle'), ou.get('slogan'), ou.get('follow'), *(ou.get('cta') or {}).values(), *(ou.get('line') or {}).values()]
    if any('oneclick' in str(t).lower() for t in texts if t):
        bad.append('結尾文字')
    return bad


def runs(times, step=0.1):
    """一格一格的秒數併成一段一段：[(開始, 長度)]"""
    out = []
    for t in times:
        if out and t - out[-1][1] <= step * 1.5:
            out[-1][1] = t
        else:
            out.append([t, t])
    return [(a, round(b - a + step, 1)) for a, b in out]


def spans_text(spans):
    return '、'.join(f'{a:.1f}s（{d:.1f} 秒）' for a, d in spans[:6])


def check_props(props, c, add):
    """字幕、版面、音效、配樂"""
    fps = props['fps']
    pages = (props.get('captions') or {}).get('pages') or []
    speech = props.get('speech') or []
    if speech:
        add('captions', bool(pages), f'字幕 {len(pages)} 頁' if pages else '有講話但沒有字幕（很多人關聲音看）', 'warn')
    if pages:
        n = sum(any(w.get('highlight') for w in p['words']) for p in pages)
        if not qa.check_rhythm(props, add):             # 隨內容變化的字幕有自己的節奏規則
            add('captions', n / len(pages) <= c['highlight_page_share_max'], f'{len(pages)} 頁裡 {n} 頁有強調字（最多約三分之一）', 'warn')
    issues = props.get('layoutIssues') or []
    add('layout', not issues, f'字幕、字卡互相擋到或超出安全區 {len(issues)} 處' + (f'：{issues[:3]}' if issues else ''), 'fail')
    opens_with_insert = any(v['start'] <= 1 for v in props.get('visuals', []) if v.get('kind') != 'text')
    if speech and not opens_with_insert:                # 開頭刻意先放動畫的不看
        first = speech[0][0] / fps
        add('hook', first <= c['first_word_warn_seconds'], f'第 {first:.1f} 秒開始講話' + ('' if first <= c['first_word_warn_seconds'] else '，前面的空白剪掉'), 'warn')
    if speech and not props.get('outro'):
        tail = (props['durationInFrames'] - speech[-1][1]) / fps
        last_insert = max([v['end'] for v in props.get('visuals', []) if v.get('kind') != 'text'] + [0]) / fps
        segs = (props.get('video') or {}).get('segments') or []
        # 最後接的是另一個素材（片尾），或插入畫面蓋到最後，就不算多留；同一段錄影剩下的尾巴要算
        end = speech[-1][1]
        talking = next((s for s in reversed(segs) if s['from'] < end), None)
        own_ending = bool(talking) and any(s['from'] >= end and s.get('src') != talking.get('src') for s in segs) or last_insert > end / fps + 0.5
        add('ending', own_ending or tail <= c['tail_warn_seconds'], f'最後一句講完後還有 {tail:.1f} 秒' + ('（是片尾）' if own_ending else ''), 'warn')
    near = near_cuts(props)
    add('frames', not near, f'換畫面時閃過別的畫面 {len(near)} 處' + (f"：{'、'.join(f'{t:.2f}s（{n} 格）' for t, n in near[:6])}，把插入畫面和底下片段的剪接點對齊" if near else ''), 'warn')
    draft = [a for a in props.get('audio', []) if '/tts/' in urllib.parse.unquote(a.get('src', ''))]
    add('audio', not draft, '沒有用到草稿配音' if not draft else f'有 {len(draft)} 段電腦內建語音，那是草稿，發布前要換掉', 'warn')


def region(win, ratio):
    """照片的取景範圍 [x, y, 寬, 高]（kit/photo/plan.mjs 的 heightOf）"""
    return (0, 0, 1, 1) if win.get('whole') else (win['x'], win['y'], win['w'], win['w'] * ratio * 16 / 9)


def overlap(a, b):
    both = max(0, min(a[0] + a[2], b[0] + b[2]) - max(a[0], b[0])) * max(0, min(a[1] + a[3], b[1] + b[3]) - max(a[1], b[1]))
    return both / (a[2] * a[3] + b[2] * b[3] - both)


def photo_notes(project):
    """時間軸上用到的照片運鏡（kit/render-photo.mjs 會在影片旁邊留一份紀錄）"""
    used = {i.get('src') for t in project.get('layers', []) for i in t.get('items', [])}
    files = [m['path'] + '.photo.json' for k, m in project['media'].items() if k in used and m.get('path')]
    return [json.load(open(f, encoding='utf-8')) for f in files if os.path.exists(f)]


def check_photos(notes, c, add):
    """同一張照片再出現要換構圖；避不開的路人要讓使用者知道"""
    if not notes:
        return
    same = [(a, b, max(overlap(region(x, a['ratio']), region(y, b['ratio'])) for x in (a['from'], a['to']) for y in (b['from'], b['to'])))
            for i, a in enumerate(notes) for b in notes[i + 1:] if a['photo'] == b['photo']]
    bad = [f"{a['shot']}、{b['shot']} 重疊 {n:.0%}" for a, b, n in same if n >= c['photo_overlap_max']]
    add('photo', not bad, f'照片 {len(notes)} 段，同一張重複出現都換了構圖' if not bad else f'同一張照片構圖太像：{"；".join(bad)}（要低於 {c["photo_overlap_max"]:.0%}），用 kit/render-photo.mjs 重排', 'warn')
    seen = [f"{n['shot']}（{n['photo']}）" for n in notes if n.get('strangers')]
    add('photo', not seen, '照片裡沒有路人' if not seen else f'{"、".join(seen)} 拍到路人、避不開：交片時告訴使用者，請他確認或換一張', 'warn')


def unshown(project, transcripts):
    """有講、字幕卻藏起來的字（連著的併成一段）"""
    edits = (project.get('captions') or {}).get('edits') or {}
    out = []
    for t in transcripts:
        last = None
        for i, w in enumerate(w for s in t['sentences'] for w in s['words']):
            if w['kept'] and edits.get(w['id'], {}).get('hidden') and not w.get('filler'):
                if last == i - 1 and out:
                    out[-1] += w['text']
                else:
                    out.append(w['text'])
                last = i
    return [w for w in out if w.strip('啊喔呢了吧嗎欸嗯呃，。、！？ ')]     # 句尾的語助詞不用提醒


def check_unshown(words, add):
    add('captions', not words, '講的字，字幕都有' if not words else f'有講、字幕卻沒有：{"、".join(f"「{w}」" for w in words[:8])}。是贅字、口誤才可以藏，不然補回來', 'warn')


def check_review(d, waivers, add):
    """成品要先過審片 Agent（qa/review.md）：改完沒有再審，留下來的還是「不通過」，一樣擋下來"""
    path = os.path.join(d, 'qa', 'review.md')
    text = ''
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            text = f.read()
    verdict = re.search(r'^\W*判定\W*(不通過|通過)', text, re.M)
    if not verdict:
        return add('review', False, '沒有審片結果：還沒叫審片 Agent（video-reviewer）看過，使用者說不用審才可以跳過', 'warn')
    if verdict[1] == '通過':
        return add('review', True, '審片 Agent 看過，通過', 'fail')
    msg = '審片沒過：照 qa/review.md「要改的地方」每一條都改、重新輸出預覽版、再叫審片 Agent 看一次，通過才能交'
    add('review', False, msg, 'warn' if any(k in msg for k in waivers) else 'fail')


def check_library(props, c, meta_of, add):
    rels = sorted({urllib.parse.unquote(a['src']).split('/library/', 1)[1] for a in props.get('audio', []) if '/library/' in a.get('src', '')})
    bad = [r for r in rels if set(meta_of(r).get('tags') or []) & set(c['forbidden_tags'])]
    add('audio', not bad, '沒有用到測試用的音樂、音效' + (f'：{"、".join(bad)} 標了「不可發布」' if bad else ''), 'fail')


def check_license(text, add):
    problems = [x[2:] for x in text.splitlines() if x.startswith('⚠ ')]
    add('license', not problems, '素材庫的素材都有授權紀錄' + (f'；有問題：{"、".join(problems)}' if problems else ''), 'fail')
    if '需要標註：' in text:
        credits = [x[1:] for x in text.split('需要標註：', 1)[1].splitlines() if x.startswith('・')]
        add('license', False, f'發布時說明欄要寫素材標註：{"；".join(credits)}', 'warn')


# ── 量影片 ──

def silences(path, seconds):
    r = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', path, '-vn', '-af', f'silencedetect=noise=-50dB:d={seconds}', '-f', 'null', '-'],
                       capture_output=True, text=True).stderr
    return [(float(e) - float(d), float(d)) for e, d in re.findall(r'silence_end: ([\d.]+) \| silence_duration: ([\d.]+)', r)]


def check_video(video, preview, props, style, c, add):
    info = qa.ffprobe(video)
    v = next(s for s in info['streams'] if s['codec_type'] == 'video')
    num, den = map(int, v['r_frame_rate'].split('/'))
    dur = float(info['format']['duration'])
    k = 0.5 if preview else 1
    want = [round(props['width'] * k / 2) * 2, round(props['height'] * k / 2) * 2]
    add('output', [v['width'], v['height']] == want, f"尺寸 {v['width']}×{v['height']}（要 {want[0]}×{want[1]}{'，預覽版是一半' if preview else ''}）", 'fail')
    add('output', abs(num / den - props['fps']) < 0.01, f"每秒 {num / den:g} 格（要 {props['fps']}）", 'fail')
    expect = props['durationInFrames'] / props['fps']
    add('output', abs(dur - expect) <= 0.5, f'影片 {dur:.1f} 秒，和時間軸一致（{expect:.1f} 秒）' if abs(dur - expect) <= 0.5 else f'影片 {dur:.1f} 秒，時間軸是 {expect:.1f} 秒', 'fail')
    sh = style.get('shorts') or {}
    lo, hi = sh.get('target_seconds') or [0, 180]
    add('output', lo <= dur <= hi, f'長度 {dur:.1f} 秒（理想 {lo}–{hi} 秒）', 'warn')
    if not preview:
        kbps = int(v.get('bit_rate', 0)) / 1000
        add('output', kbps >= c['video_kbps_min'], f"影像位元率 {kbps:.0f} kbps（下限 {c['video_kbps_min']}）", 'fail')

    # 四個分析各讀一次影片，同時跑
    with ThreadPoolExecutor(4) as ex:
        f_loud, f_sil = ex.submit(qa.loudness, video), ex.submit(silences, video, c['silence_warn_seconds'])
        f_frames, f_flash = ex.submit(lambda: list(qa.frames(video))), ex.submit(qa.flash_frames, video)
        (lufs, tp), quiet, frs, flashes = f_loud.result(), f_sil.result(), f_frames.result(), f_flash.result()

    has_audio = any(s['codec_type'] == 'audio' for s in info['streams']) and lufs is not None and lufs > -60
    add('audio', has_audio, '有聲音' if has_audio else '整支沒有聲音', 'fail')
    if has_audio:
        target, tol = (style.get('audio') or {}).get('loudness_lufs', -14), c['loudness_tolerance_lu']
        add('audio', abs(lufs - target) <= tol, f'響度 {lufs} LUFS（要 {target} ±{tol:g}）', 'fail')
        add('audio', tp is not None and tp <= c['true_peak_max_db'], f"真峰值 {tp} dB（上限 {c['true_peak_max_db']}）", 'fail')
        add('audio', not quiet, f'完全沒聲音的段落 {len(quiet)} 處' + (f'：{spans_text(quiet)}' if quiet else ''), 'warn')

    add('frames', bool(frs) and frs[0][2] >= c['first_frame_min_sd'], '第一格有畫面' if frs and frs[0][2] >= c['first_frame_min_sd'] else '第一格幾乎是空的（平台會拿它當預覽）', 'fail')
    # 固定片尾有自己的檢查（qa.check_ending）：霓虹還沒亮、紙蓋上來的單色是演出，不算
    ou = props.get('outro') or {}
    until = min(dur - c['ending_exempt_seconds'], ou['from'] / props['fps'] if ou.get('kind') == 'act' else dur)
    flashes = [t for t in flashes if t < until] if ou.get('kind') == 'act' else flashes
    body = [(t, mean) for t, mean, sd in frs if sd < 3 and t < until]
    black, flat = runs([t for t, m in body if m < 20]), runs([t for t, m in body if m >= 20])
    long_ = [x for x in black if x[1] >= c['black_fail_seconds']]
    short = [x for x in black if x not in long_]
    add('frames', not long_, f'長的黑畫面 {len(long_)} 段' + (f'：{spans_text(long_)}，檢查素材是不是掉了' if long_ else ''), 'fail')
    add('frames', not short, f'短的黑畫面 {len(short)} 段' + (f'：{spans_text(short)}，看是不是刻意的' if short else ''), 'warn')
    add('frames', not flat, f'整片單色的畫面 {len(flat)} 段' + (f'：{spans_text(flat)}，看是不是刻意的' if flat else ''), 'warn')
    add('frames', not flashes, f'只閃一格的畫面 {len(flashes)} 處' + (f'：{flashes[:8]} 秒，看是不是刻意的閃白、卡點' if flashes else ''), 'warn')
    return dur


# ── 給審片 Agent 的資料 ──

def cut_points(props):
    """換畫面的格數：主軌的剪接點、插入畫面的開始和結束、結尾卡開始"""
    end = props['durationInFrames']
    at = {s['from'] for s in (props.get('video') or {}).get('segments') or []}
    for v in props.get('visuals', []):
        if v.get('kind') != 'text':
            at |= {v['start'], v['end']}
    if props.get('outro'):
        at.add(props['outro']['from'])
    return [f for f in sorted(at) if 0 < f < end - 1]


def cut_times(props):
    """換畫面的秒數；差 3 格以內當成同一次"""
    out = []
    for f in cut_points(props):
        if not out or f - out[-1] > 3:
            out.append(f)
    return [round(f / props['fps'], 2) for f in out]


def near_cuts(props):
    """兩次換畫面只差 1–3 格：中間會閃過別的畫面（例如插入畫面比底下的片段早一格結束）。回傳 [(秒數, 差幾格)]"""
    pts = cut_points(props)
    return [(a / props['fps'], b - a) for a, b in zip(pts, pts[1:]) if b - a <= 3]


def timeline_md(title, brand, video, preview, props, clips=(), order=()):
    fps = props['fps']
    s = lambda f: f'{f / fps:.1f}'   # noqa: E731
    one = lambda t: str(t).replace('\n', ' ／ ')   # noqa: E731
    lines = [f'# {title}', '', f'- 品牌：{brand}', f"- 影片：{os.path.basename(video)}（{'預覽版，一半解析度' if preview else '成品'}）",
             f"- 長度：{props['durationInFrames'] / fps:.1f} 秒", '', '## 字幕', '', '強調字用【】包起來；後面是那一頁第一個字的 ID。', '']
    for p in (props.get('captions') or {}).get('pages') or []:
        text = ''.join(f"【{w['text']}】" if w.get('highlight') else w['text'] for w in p['words']).replace('】【', '')
        lines.append(f"- {s(p['start'])}–{s(p['end'])}　{text}" + (f"　`{p['words'][0]['id']}`" if p['words'][0].get('id') else ''))
    if order:
        lines += ['', '## 調過順序', '', '接點兩邊在錄影裡不是連著的，看接不接得上、意思有沒有變。', ''] + [f'- {x.strip()}' for x in order]
    fx = (props.get('captions') or {}).get('fx')
    if fx:                                              # 隨內容變化：哪些字在演、演什麼
        toks = [(k['start'], k['act'], k['text']) for p in fx['pages'] for r in p['rows'] for k in r if k['act'] != 'calm']
        toks += [(b['token']['start'], '人後大字', b['token']['text']) for b in fx.get('behind', [])] + [(c['start'], '條列徽章', f"{c['n']} {c.get('title', '')}".strip()) for c in fx.get('chips', [])]
        lines += ['', f"## 字幕演法（產業調性：{fx['tone']}；意思見 brand/captions.md）", ''] + [f'- {s(a)}　{act}　{text}' for a, act, text in sorted(toks)]
    lines += ['', '## 字卡、爆字、插入畫面', '']
    rows = [(v['start'], v['end'], '字卡' if v.get('kind') == 'text' else '插入畫面', one(v.get('text') or ''), v.get('id', '')) for v in props.get('visuals', [])]
    rows += [(x['start'], x['end'], '爆字', one(x['text']), x.get('id', '')) for x in props.get('pops', [])]
    lines += [f'- {s(a)}–{s(b)}　{kind}　{text}'.rstrip() + (f'　`{i}`' if i else '') for a, b, kind, text, i in sorted(rows)] or ['（沒有）']
    segs = (props.get('video') or {}).get('segments') or []
    if clips and len(clips) == len(segs):
        lines += ['', '## 主軌片段', ''] + [f"- {s(g['from'])}–{s(g['from'] + g['duration'])}　`{c}`" for g, c in zip(segs, clips)]
    ou = props.get('outro')
    if ou:
        bits = [ou.get('title'), ou.get('subtitle'), (ou.get('cta') or {}).get('text'), ' '.join(str(x) for x in (ou.get('line') or {}).values())]
        end = ou.get('ending')
        if end:                                         # 固定片尾：這支片只有關鍵字、小字不一樣
            bits = [f"演法 {end['act']}", end.get('say'), (end.get('ask') or {}).get('big'), (end.get('ask') or {}).get('small')]
        lines += ['', '## 片尾（品牌固定的）' if end else '## 結尾卡', '', f"- {s(ou['from'])} 開始　" + '｜'.join(one(b) for b in bits if b)]
    lines += ['', '## 換畫面的秒數', '', '、'.join(f'{t:.1f}' for t in cut_times(props)) or '（沒有）']
    return '\n'.join(lines) + '\n'


def over_inserts(props):
    """壓在插入畫面上的字幕頁：動畫、截圖裡本來就有字，studio 量不到有沒有和字幕疊到，每一頁都抽一張給審片的人看"""
    ins = [v for v in props.get('visuals', []) if v.get('kind') != 'text']
    pages = (props.get('captions') or {}).get('pages') or []
    return [p for p in pages if any(v['start'] <= (p['start'] + p['end']) / 2 < v['end'] for v in ins)]


def key_frames(props, dur):
    fps = props['fps']
    mid = lambda x: (x['start'] + x['end']) / 2 / fps   # noqa: E731
    texts = [v for v in props.get('visuals', []) if v.get('kind') == 'text']
    keys = [('00-first', 0.0)]
    keys += [(f'text{i + 1}', mid(v)) for i, v in enumerate(texts)] + [(f'pop{i + 1}', mid(x)) for i, x in enumerate(props.get('pops', []))]
    for i, v in enumerate(v for v in props.get('visuals', []) if v.get('kind') != 'text'):   # 插入畫面：前、中、後各一格
        keys += [(f'insert{i + 1}{x}', (v['start'] + (v['end'] - v['start']) * k) / fps) for x, k in (('a', 0.2), ('b', 0.5), ('c', 0.8))]
    pages = (props.get('captions') or {}).get('pages') or []
    keys += [(f'over{i + 1}', mid(p)) for i, p in enumerate(over_inserts(props))]
    n = min(CAPTION_FRAMES, len(pages))
    keys += [(f'cap{i + 1}', mid(pages[round(i * (len(pages) - 1) / max(1, n - 1))])) for i in range(n)]
    return [(name, min(t, dur - 0.1)) for name, t in keys + [('99-end', dur - 0.1)]]


def make_sheets(video, props, dur, out):
    W, H = props['width'], props['height']
    z = props['safeZone']
    k = 1080 / W                                       # overlay 的座標以 1080 寬換算
    zone = {'top': z['top'] * H * k, 'bottom': z['bottom'] * H * k, 'left': z['left'] * 1080, 'right': z['right'] * 1080,
            'column': {'from_y': z['column']['from'] * H * k, 'width': z['column']['width'] * 1080}}
    small = (180, round(180 * H / W))
    step = 0.5 if dur <= 60 else 1.0
    over = [i * step for i in range(int(dur / step) + 1) if i * step < dur - 0.1]
    cuts = [t + off for t in cut_times(props) if t < dur - 0.2 for off in (-0.1, 0.1)]
    start = max(0, min(dur - 4.1, ((props.get('outro') or {}).get('from') or props['durationInFrames']) / props['fps'] - 0.3))   # 片尾從接進來那一刻開始看
    ending = [start + i * 0.25 for i in range(int((dur - 0.1 - start) / 0.25) + 1)]
    keys = key_frames(props, dur)
    fdir = os.path.join(out, 'frames')
    shutil.rmtree(fdir, ignore_errors=True)            # 上次抽的
    os.makedirs(fdir)
    missing = []

    def small_frame(t):
        im = grab(video, t, small)
        return overlay(im, zone) if im else None

    def full_frame(item):
        name, t = item
        im = grab(video, t, (1080, round(1080 * H / W)))
        if im:
            im.save(os.path.join(fdir, f'{name}.jpg'), quality=90)
        else:
            missing.append(f'{name}（{t:.1f}s）')

    made = []
    with ThreadPoolExecutor(JOBS) as ex:
        for name, ts, labels, cols in (('sheet-overview', over, [f'{t:.1f}s' for t in over], 12),
                                       ('sheet-cuts', cuts, [f'{t:.2f}s' for t in cuts], 10),
                                       ('sheet-ending', ending, [f'{t:.2f}s' for t in ending], 9)):
            got = [(im, lab) for im, lab in zip(ex.map(small_frame, ts), labels) if im]
            missing += [f'{name} {lab}' for lab in labels if lab not in {g[1] for g in got}]
            path = os.path.join(out, f'{name}.jpg')
            if got:
                made += sheet([g[0] for g in got], [g[1] for g in got], cols, path, 6)
            elif os.path.exists(path):
                os.remove(path)                        # 這次沒有換畫面，不要留上次的圖
        list(ex.map(full_frame, keys))
    print(f'→ {out}：timeline.md、{"、".join(made)}、frames/ {len(keys) - sum("（" in m for m in missing)} 張' + (f'；⚠ 抓不到：{"、".join(missing)}' if missing else ''))


def main():
    args = sys.argv[1:]
    video_arg = None
    if '--video' in args:
        i = args.index('--video')
        video_arg = args[i + 1]
        del args[i:i + 2]
    sheets = '--no-sheets' not in args
    args = [a for a in args if a != '--no-sheets']
    if len(args) != 1:
        raise SystemExit(__doc__)
    pid = os.path.basename(args[0].rstrip('/'))        # 專案 id 或 projects/<id>
    d = os.path.join(ROOT, 'projects', pid)
    if not os.path.isdir(d):
        raise SystemExit(f'找不到剪輯專案 projects/{pid}（單集用 kit/qa.py）')
    try:
        props = qa.studio_get(api(pid, '/short-props'))
        project = qa.studio_get(api(pid))['project']
        clips = [x['id'] for x in project['tracks']['V1']]
        transcripts = qa.studio_get(api(pid, '/transcript'))
        license_text = studio_text(api(pid, '/license.txt'))
        order = reading(pid)
        found = (video_arg, None, '-preview' in os.path.basename(video_arg)) if video_arg else pick_video(os.path.join(d, 'out'))
        log = qa.studio_get(api(pid, f'/log?since={found[1]}')) if found and found[1] is not None else []
    except urllib.error.URLError as e:
        raise SystemExit(f'連不到 studio 服務（{qa.STUDIO}：{e}）。先跑 studio/bin/studio-daemon')
    if not found or not os.path.exists(found[0]):
        raise SystemExit('還沒有輸出過影片，先用 render 輸出預覽版（quality: preview）')
    video, version, preview = found

    c = load_yaml(os.path.join(ROOT, 'brand', 'quality.yaml'))['general']['checks']
    pack = load_yaml(os.path.join(d, 'pack.yaml'))
    style = qa.merge(load_yaml(os.path.join(ROOT, 'brand', 'style.yaml')), pack)
    brand = own_brand(load_yaml(os.path.join(ROOT, 'brand', 'local.yaml')), pack)
    results = []

    def add(group, ok, msg, level):
        results.append({'group': group, 'status': 'pass' if ok else level, 'msg': msg})

    later = changed_since(log, version) if version is not None else []
    if not preview:
        check_review(d, load_yaml(os.path.join(d, 'qa', 'waivers.yaml')), add)
    if later:
        add('output', False, f"影片是 v{version}，之後時間軸又改到 v{later[-1]['version']}：重新 render 再審", 'fail')
    dur = check_video(video, preview, props, style, c, add)
    check_props(props, c, add)
    check_photos(photo_notes(project), c, add)
    check_unshown(unshown(project, transcripts), add)
    qa.check_overlaps(pid, add)
    qa.check_ending(pid, video, props, add)
    check_library(props, c, lambda rel: load_yaml(os.path.join(ROOT, 'library', rel + '.asset.json')), add)   # JSON 也是合法的 YAML
    check_license(license_text, add)
    leaks = other_brand(props, brand)
    add('brand', not leaks, f'品牌是「{brand}」' + (f'，但{"、".join(leaks)}還是 OneClick 的：重新套用風格包' if leaks else ''), 'fail')

    note = f"影片：{os.path.relpath(video, ROOT) if video.startswith(ROOT) else video}（{'預覽版' if preview else '成品'}）。規格：brand/quality.yaml 的 general。"
    fails, _ = qa.write_report(d, pid, results, note)
    out = os.path.join(d, 'qa')
    with open(os.path.join(out, 'timeline.md'), 'w', encoding='utf-8') as f:
        f.write(timeline_md(pid, brand, video, preview, props, clips, order))
    if sheets and not later:                           # 影片過期了，抽圖也沒有用
        make_sheets(video, props, dur, out)
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
