"""自動品檢（階段 7）：照 brand/quality.yaml 量一支單集的成片，寫 qa/report.md、qa/report.json。

用法（在專案根目錄；studio 服務要開著，MCP 會自動帶起，或跑 studio/bin/studio-daemon）：
  uv run --project kit python kit/qa.py <單集資料夾> [--video 成片路徑]
有 fail 就結束碼 1。warn 要在 qa/waivers.yaml 寫理由才算放行（審片 Agent 會看）。
"""
import json
import os
import re
import subprocess
import sys
import urllib.parse
import urllib.request

import yaml
from PIL import Image, ImageStat

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, 'kit'))
STUDIO = os.environ.get('STUDIO_URL') or f"http://127.0.0.1:{os.environ.get('STUDIO_PORT', '7788')}"
PARTICLES = '欸誒唉耶啊呀喔哦啦嘛囉'


def norm(text):
    text = re.sub(r'\[[^\]]*\]', '', text)
    text = re.sub(r'[^\w]', '', text).lower()
    return ''.join(ch for ch in text if ch not in PARTICLES)


def chars(text):
    return sum(0.5 if re.match(r'[A-Za-z0-9]', ch) else 1 for ch in text if re.match(r'[\w]', ch))


def ffprobe(path):
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_type,width,height,r_frame_rate,bit_rate:format=duration',
                          '-of', 'json', path], capture_output=True, text=True).stdout
    return json.loads(out)


def loudness(path):
    r = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', path, '-af', 'ebur128=peak=true', '-f', 'null', '-'], capture_output=True, text=True).stderr
    i = re.findall(r'I:\s+(-?[\d.]+) LUFS', r)
    tp = re.findall(r'Peak:\s+(-?[\d.]+) dBFS', r)
    return (float(i[-1]) if i else None), (float(tp[-1]) if tp else None)


def frames(path, fps=10):
    """10 fps、108×192 的灰階小圖，一格一格給（時間、平均亮度、標準差）"""
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'fps={fps},scale=108:192', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], stdout=subprocess.PIPE)
    i = 0
    while True:
        buf = p.stdout.read(108 * 192)
        if len(buf) < 108 * 192:
            break
        st = ImageStat.Stat(Image.frombytes('L', (108, 192), buf))
        yield i / fps, st.mean[0], st.stddev[0]
        i += 1
    p.stdout.close()
    p.wait()


def flash_frames(path, w=64, h=36):
    """閃一格的畫面（前後兩格很像、中間那格不一樣）：算圖截到沒字的畫面、轉場倒退這類問題（2026-12-02 報價系統教學 2、4 的開場卡）。
    逐格（不抽樣）、64×36 灰階；回傳秒數清單"""
    from PIL import ImageChops
    p = subprocess.Popen(['ffmpeg', '-v', 'error', '-i', path, '-vf', f'scale={w}:{h}', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], stdout=subprocess.PIPE)
    diff = lambda a, b: ImageStat.Stat(ImageChops.difference(a, b)).mean[0]
    prev2 = prev = None
    d_prev = 0.0
    out, i = [], 0
    while True:
        buf = p.stdout.read(w * h)
        if len(buf) < w * h:
            break
        cur = Image.frombytes('L', (w, h), buf)
        if prev is not None:
            d_cur = diff(prev, cur)
            if prev2 is not None and d_prev > 3 and d_cur > 3 and diff(prev2, cur) < 0.5 * min(d_prev, d_cur):
                out.append(round((i - 1) / 30, 2))
            d_prev = d_cur
        prev2, prev = prev, cur
        i += 1
    p.stdout.close()
    p.wait()
    return out


def studio_get(path, timeout=30):
    with urllib.request.urlopen(STUDIO + path, timeout=timeout) as r:
        return json.loads(r.read())


def check_rhythm(props, add):
    """字幕「隨內容變化」的節奏：重點太密、同一種連續用、字型還沒換成開源的。規則在 studio 的 planFx，這裡只轉述"""
    cap = props.get('captions') or {}
    if cap.get('style') != 'smart':
        return False
    tips = (cap.get('fx') or {}).get('issues') or []
    add('captions', not tips, '字幕的節奏' + (f'有 {len(tips)} 則建議：{"；".join(tips[:4])}' if tips else '沒有太密、重複'), 'warn')
    return True


def check_overlaps(project, add, cap='字不能重疊'):
    """字不能重疊：studio 把每個字幕、字卡、爆字、徽章真的畫出來比對（重疊、相鄰的字黏住、筆畫被旁邊的描邊蓋掉）。有一處就不通過"""
    try:
        r = studio_get(f'/api/projects/{urllib.parse.quote(project)}/overlaps', timeout=300)
    except (OSError, ValueError) as e:                 # 沒檢查到不能當成通過
        return add('overlap', False, f'{cap}：沒有檢查到（{e}）。服務是舊版就重新啟動 studio/bin/studio-daemon', 'fail')
    bad = [o['message'] for o in r['overlaps']]
    more = f'；還有 {len(bad) - 6} 處' if len(bad) > 6 else ''
    add('overlap', not bad, f"{cap}：比對 {r['elements']} 樣字、{r['frames']} 格" + (f"，{len(bad)} 處有問題：{'；'.join(bad[:6])}{more}" if bad else '，沒有重疊'), 'fail')


def pixels_off(a, b, much=60):
    """兩張一樣大的圖，差很多的像素佔幾成"""
    from PIL import ImageChops
    diff = ImageChops.difference(a.convert('RGB'), b.convert('RGB'))
    top = None
    for ch in diff.split():                              # 三個顏色取差最多的
        top = ch if top is None else ImageChops.lighter(top, ch)
    hist = top.histogram()
    return sum(hist[much + 1:]) / max(1, sum(hist))


def check_ending(project, video, props, add):
    """固定片尾（DESIGN.md 14.17）：和品牌選定的同一款、沒被改過、字看得完、在安全區裡，成品最後的畫面真的是那一款"""
    try:
        r = studio_get(f'/api/projects/{urllib.parse.quote(project)}/ending/check', timeout=180)
    except (OSError, ValueError) as e:                 # 沒檢查到不能當成通過
        return add('ending', False, f'固定片尾：沒有檢查到（{e}）。服務是舊版就重新啟動 studio/bin/studio-daemon', 'fail')
    info = r.get('info')
    if not info:
        return None
    if not info['on']:
        if info.get('locked'):
            add('ending', False, f"這個品牌有固定片尾「{info['name']}」，這支片沒有放（使用者說不要才可以）", 'warn')
        return None
    if info['act'] == 'none':
        return add('ending', False, '這個品牌還沒選固定片尾，先用一般的結尾卡：用 studio 的 ending 挑三款給使用者選', 'warn')
    issues = r['issues']
    add('ending', not issues, f"固定片尾「{info['name']}」" + (f"：{'；'.join(issues[:6])}" if issues else '，和品牌選定的一樣，字看得完、在安全區裡'), 'fail')
    if info.get('notes'):
        add('ending', False, f"片尾：{'；'.join(info['notes'])}", 'warn')
    ou = props.get('outro') or {}
    sound = [a for a in props.get('audio', []) if a['id'].startswith(('ending-', 'outro-sound')) and a['start'] >= ou.get('from', 0) - 2]
    add('ending', bool(sound), '片尾有自己的聲音' if sound else '片尾沒有聲音', 'fail')
    if r.get('still') and os.path.exists(r['still']):
        import io
        want = Image.open(r['still'])
        got = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f"{r['at'] - 0.5 / props['fps']:.3f}", '-i', video, '-frames:v', '1', '-vf', f'scale={want.width}:{want.height}', '-f', 'image2pipe', '-c:v', 'png', '-'], capture_output=True).stdout
        off = pixels_off(want, Image.open(io.BytesIO(got))) if got else 1
        add('ending', off <= 0.01, '成品最後的畫面就是品牌選定的片尾' if off <= 0.01 else f'成品最後的畫面和品牌選定的片尾不一樣（{off * 100:.0f}% 的畫面不同）：重新輸出', 'fail')
    return info


def voice_peak_db(d):
    """人聲的最大峰值 dBFS：單集配音（voice/*.wav）；真人片沒有配音檔時用剪好的人物影片（publish/person.mp4）。都沒有回傳 None"""
    import glob
    peaks = []
    files = glob.glob(os.path.join(d, 'voice', '*.wav')) or [f for f in [os.path.join(d, 'publish', 'person.mp4')] if os.path.exists(f)]
    for f in files:
        r = subprocess.run(['ffmpeg', '-hide_banner', '-nostats', '-i', f, '-af', 'volumedetect', '-f', 'null', '-'], capture_output=True, text=True)
        m = re.search(r'max_volume: (-?[\d.]+) dB', r.stderr)
        if m:
            peaks.append(float(m.group(1)))
    return max(peaks) if peaks else None


def merge(base, over):
    """把 formats.<格式> 的規格蓋到上面的規格（字典一層層合併；null 表示這項不檢查）"""
    out = dict(base)
    for k, v in (over or {}).items():
        out[k] = merge(base[k], v) if isinstance(v, dict) and isinstance(base.get(k), dict) else v
    return out


def quality_for(brief):
    """這支片的品質規格：brief.yaml 有 format（例如 tutorial）就套 quality.yaml 的 formats.<format>"""
    q = yaml.safe_load(open(os.path.join(ROOT, 'brand', 'quality.yaml'), encoding='utf-8'))
    fmt = (brief or {}).get('format')
    if fmt:
        if fmt not in (q.get('formats') or {}):
            raise SystemExit(f'brand/quality.yaml 沒有 formats.{fmt}')
        chain, f = [], fmt
        while f:                                   # extends：先套被沿用的格式（例如 tutorial_full 沿用 tutorial）
            if f not in q['formats'] or f in chain:
                raise SystemExit(f'brand/quality.yaml 的 formats.{f} 不存在或 extends 繞圈')
            chain.insert(0, f)
            f = q['formats'][f].get('extends')
        for f in chain:
            q = merge(q, {k: v for k, v in q['formats'][f].items() if k != 'extends'})
    return q


def main():
    d = os.path.abspath(sys.argv[1])
    ep = yaml.safe_load(open(os.path.join(d, 'episode.yaml'), encoding='utf-8'))
    brief = yaml.safe_load(open(os.path.join(d, 'brief.yaml'), encoding='utf-8'))
    q = quality_for(brief)
    tutorial = (brief.get('format') or '').startswith('tutorial')   # tutorial、tutorial_full（完整版）
    sp_ = os.path.join(d, 'script.json')
    # 橫式教學片不配音時可以沒有稿子（formats.tutorial.script.required: false；2026-11-27 合約模組教學）
    script = json.load(open(sp_, encoding='utf-8')) if os.path.exists(sp_) or not q.get('script', {}).get('required') is False else []
    tp_ = os.path.join(d, 'voice', 'timing.json')
    timing = json.load(open(tp_, encoding='utf-8')) if os.path.exists(tp_) else []
    shots = json.load(open(os.path.join(d, 'shots.json'), encoding='utf-8')) if os.path.exists(os.path.join(d, 'shots.json')) else None
    video = sys.argv[sys.argv.index('--video') + 1] if '--video' in sys.argv else os.path.join(d, ep.get('final') or 'publish/final.mp4')
    results = []

    def add(group, ok, msg, level=None, value=None):
        lvl = level or q.get(group, {}).get('level', 'fail')
        results.append({'group': group, 'status': 'pass' if ok else lvl, 'msg': msg, **({'value': value} if value is not None else {})})

    # ── 成片 ──
    o = q['output']
    if not os.path.exists(video):
        add('output', False, f'找不到成片：{video}')
        return finish(d, results)
    info = ffprobe(video)
    v = next(s for s in info['streams'] if s['codec_type'] == 'video')
    num, den = map(int, v['r_frame_rate'].split('/'))
    dur = float(info['format']['duration'])
    add('output', [v['width'], v['height']] == o['size'], f"尺寸 {v['width']}×{v['height']}（要 {o['size'][0]}×{o['size'][1]}）")
    add('output', abs(num / den - o['fps']) < 0.01, f'每秒 {num / den:g} 格（要 {o["fps"]}）')
    add('output', o['duration_seconds'][0] <= dur <= o['duration_seconds'][1], f'成片 {dur:.1f} 秒（要 {o["duration_seconds"][0]}–{o["duration_seconds"][1]}，含結尾）', value=round(dur, 2))
    kbps = int(v.get('bit_rate', 0)) / 1000
    add('output', kbps >= o['video_kbps_min'], f'影像位元率 {kbps:.0f} kbps（下限 {o["video_kbps_min"]}）', value=round(kbps))
    lufs, tp = loudness(video)
    add('output', lufs is not None and o['loudness_lufs'][0] <= lufs <= o['loudness_lufs'][1], f'響度 {lufs} LUFS（要 {o["loudness_lufs"][0]}–{o["loudness_lufs"][1]}）', value=lufs)
    add('output', tp is not None and tp <= o['true_peak_max_db'], f'真峰值 {tp} dB（上限 {o["true_peak_max_db"]}）', value=tp)

    # ── 旁白（教學片可以沒有配音：formats.tutorial.narration.required: false）──
    nr = q['narration']
    if nr.get('required', True) or timing:
        narration_checks(d, nr, timing, add)

    return rest(d, q, ep, brief, script, shots, video, results, add, tutorial)


def narration_checks(d, nr, timing, add):
    if not timing:
        add('narration', False, '找不到配音的 voice/timing.json')
        return
    total = sum(t['dur'] for t in timing)
    add('narration', nr['total_seconds'][0] <= total <= nr['total_seconds'][1], f'旁白 {total:.2f} 秒（要 {nr["total_seconds"][0]}–{nr["total_seconds"][1]}）', value=round(total, 2))
    add('narration', timing[0]['dur'] <= nr['hook_max_seconds'], f'第一句（hook）{timing[0]["dur"]:.2f} 秒（上限 {nr["hook_max_seconds"]}）')
    ap = os.path.join(d, 'voice', 'approved.json')
    approved = {str(k): v for k, v in json.load(open(ap, encoding='utf-8')).items()} if os.path.exists(ap) else {}
    bad = [t for t in timing if t['score'] < nr['pass_score'] and str(t['id']) not in approved]
    add('narration', not bad, '配音每句都過門檻或已放行' + (f"；沒過：第 {', '.join(str(t['id']) for t in bad)} 句" if bad else ''))


def rest(d, q, ep, brief, script, shots, video, results, add, tutorial):
    # ── studio：字幕、版面、音效、配樂、結尾 ──
    props = None
    if ep.get('project'):
        try:
            props = studio_get(f"/api/projects/{urllib.parse.quote(ep['project'])}/short-props")
        except Exception as e:  # noqa: BLE001
            add('captions', False, f'讀不到 studio 專案 {ep["project"]}（服務有開嗎？{e}）')
    else:
        add('captions', False, 'episode.yaml 沒有記 studio 專案（project）')
    c = q['captions']
    if c.get('source') == 'shots':
        # 教學片的步驟字幕在 shots.json（kit/compose.py 畫的）：字數、停留時間、讀不讀得完
        caps = (shots or {}).get('captions', [])
        add('captions', bool(caps), f'步驟字幕 {len(caps)} 句')
        long_ = [x['text'] for x in caps if chars(x['text']) > c['max_chars']]
        add('captions', not long_, f'每句不超過 {c["max_chars"]} 字' + (f'；超過：{"、".join(long_)}' if long_ else ''))
        short = [f"{x['text']}（{x['to'] - x['from']:.1f}s）" for x in caps if x['to'] - x['from'] < c['min_seconds']]
        add('captions', not short, f'每句至少停 {c["min_seconds"]} 秒' + (f'；太短：{"、".join(short)}' if short else ''))
        fast = [x['text'] for x in caps if chars(x['text']) / max(0.01, x['to'] - x['from']) > c['max_chars_per_second']]
        add('captions', not fast, f'每句讀得完（每秒不超過 {c["max_chars_per_second"]} 字）' + (f'；太快：{"、".join(fast)}' if fast else ''))
    if props:
        fps = props['fps']
        pages = (props.get('captions') or {}).get('pages', [])
        cap_text = ''.join(w['text'] for p in pages for w in p['words'])
        want, got = norm(''.join(l['text'] for l in script)), norm(cap_text)
        if c.get('source') == 'shots':
            pass                                   # 沒有旁白字幕，上面已經檢查步驟字幕
        elif c.get('source') == 'live':
            add('captions', bool(pages), f'字幕 {len(pages)} 頁（真人片的字幕來自現場講的話，不和稿子逐字比）')
        elif want == got:
            add('captions', True, '字幕和稿子逐字相同')
        else:
            import difflib
            diffs = [f"{tag} 稿「{want[a1:a2]}」→ 字幕「{got[b1:b2]}」" for tag, a1, a2, b1, b2 in difflib.SequenceMatcher(None, want, got).get_opcodes() if tag != 'equal']
            add('captions', False, '字幕和稿子不一樣：' + '；'.join(diffs[:8]))
        if (props.get('captions') or {}).get('style') == 'smart' and 'max_chars_per_page' in c:
            c = {**c, 'max_chars_per_page': c['max_chars_per_page'] + 2}      # 隨內容變化會自己排兩行，一頁可以多兩個字
        long_pages = [''.join(w['text'] for w in p['words']) for p in pages if chars(''.join(w['text'] for w in p['words'])) > c.get('max_chars_per_page', 99)]
        if pages:
            add('captions', not long_pages, f'每頁不超過 {c.get("max_chars_per_page")} 字' + (f'；超過：{"、".join(long_pages)}' if long_pages else ''))
        multi = []
        for p in pages:
            runs, prev = 0, False
            for w in p['words']:
                if w.get('highlight') and not prev:
                    runs += 1
                prev = bool(w.get('highlight'))
            if runs > c.get('highlight_per_page_max', 1):
                multi.append(''.join(w['text'] for w in p['words']))
        if pages:
            if not check_rhythm(props, add):
                add('captions', not multi, f'每頁強調不超過 {c.get("highlight_per_page_max")} 處' + (f'；超過：{"、".join(multi)}' if multi else ''))
        issues = props.get('layoutIssues') or []
        add('layout', len(issues) <= q['layout']['layout_issues_max'], f'studio 版面檢查 {len(issues)} 個問題' + (f'：{issues[:3]}' if issues else ''))
        if q['layout'].get('text_overlap_max', 0) == 0:
            check_overlaps(ep['project'], add)
        if q['brand'].get('outro_style'):
            check_ending(ep['project'], video, props, add)
        # 音效（brand/motion.yaml 的 sfx_*；研究在 reports/短影音音效工具研究.md）
        au = q['audio']
        sfx_items = []
        for a in props.get('audio', []):
            src = urllib.parse.unquote(a.get('src', ''))
            if '/library/sfx/' not in src:
                continue
            rel = src.split('/library/', 1)[-1]
            meta_p = os.path.join(ROOT, 'library', rel + '.asset.json')
            meta = json.load(open(meta_p, encoding='utf-8')) if os.path.exists(meta_p) else {}
            roles = (meta.get('sfx') or {}).get('roles') or (['pop', 'tap'] if rel.endswith('sfx/pop.wav') else [])
            hit = (a['start'] + round((meta.get('hitMs') or 0) / 1000 * fps)) / fps
            sfx_items.append({'rel': rel, 'meta': meta, 'roles': roles, 'hit': hit, 'gain': a.get('gainDb') or 0})
        sfx_items.sort(key=lambda x: x['hit'])
        # 點擊音對點擊：聲音早到比晚到容易被看出來，所以不對稱（最多早 1 格、晚 2 格）
        early, late = au['sfx_tap_early_max_frames'] / fps, au['sfx_tap_late_max_frames'] / fps
        tap_hits = [x['hit'] for x in sfx_items if 'tap' in x['roles']]
        # 點擊紀錄：compose.py 的 <out>.events.json；沒有 shots.json 的格式在 quality.yaml 的 audio.events 指定（橫式品牌介紹片：intro/sfx.json）
        ev_path = os.path.join(d, au.get('events') or ((shots or {}).get('out', 'publish/screen.mp4') + '.events.json'))
        if not au.get('taps_required', True):
            pass                                   # 真人片沒有螢幕點擊（formats.talking.audio.taps_required: false）
        elif os.path.exists(ev_path):
            ev = json.load(open(ev_path, encoding='utf-8'))
            taps = ev['taps'] if 'taps' in ev else [x['t'] for x in ev.get('sfx', []) if x.get('role') == 'tap']
            miss = [t for t in taps if not any(-early - 1e-6 <= h - t <= late + 1e-6 for h in tap_hits)]
            add('audio', not miss, f'{len(taps)} 次點擊都有點擊音（最多早 {au["sfx_tap_early_max_frames"]} 格、晚 {au["sfx_tap_late_max_frames"]} 格）' + (f'；沒對到：{miss}' if miss else ''))
        else:
            add('audio', False, f'找不到點擊紀錄 {os.path.relpath(ev_path, d)}（kit/compose.py 會產生）')
        sq = q.get('sfx') or {}
        if sfx_items and sq:
            used = sorted({x['rel'] for x in sfx_items})
            bad = [r for r in used if set((next(x for x in sfx_items if x['rel'] == r)['meta'].get('tags') or [])) & set(sq.get('forbidden_tags', []))]
            add('sfx', not bad, f'音效沒有用到測試音' + (f'：{bad}（換成 library/sfx/oc/ 的品牌音效包）' if bad else ''))
            if sq.get('require_license'):
                types, ads = sq.get('license_types'), sq.get('ads_allowed')
                def lic_ok(r):
                    m = next(x for x in sfx_items if x['rel'] == r)['meta'].get('license') or {}
                    return m.get('commercial') and m.get('perpetual') and (not types or m.get('type') in types) and (not ads or m.get('adsAllowed'))
                nolic = [r for r in used if not lic_ok(r)]
                add('sfx', not nolic, f'音效授權都是 {"、".join(types or ["可商用"])}、永久' + ('、可用在廣告' if ads else '') + (f'；不符：{nolic}' if nolic else ''))
            if sq.get('no_repeat'):
                rep, last = [], {}
                for x in sfx_items:
                    if (x['meta'].get('sfx') or {}).get('signature'):
                        continue
                    role = x['roles'][0] if x['roles'] else x['rel']
                    if last.get(role) == x['rel']:
                        rep.append(round(x['hit'], 2))
                    last[role] = x['rel']
                add('sfx', not rep, '同用途的音效沒有連續用同一個檔' + (f'；連續重複 {len(rep)} 次（{rep[:6]} 秒），素材庫要有變體' if rep else ''))
            if sq.get('check_voice_level'):
                motion = yaml.safe_load(open(os.path.join(ROOT, 'brand', 'motion.yaml'), encoding='utf-8'))
                voice_peak = voice_peak_db(d)
                if voice_peak is None:
                    add('sfx', False, '量不到人聲峰值（voice/ 沒有配音檔），沒辦法檢查音效音量', level=sq.get('voice_level_level'))
                else:
                    off = []
                    for x in sfx_items:
                        # 一個音可以有好幾個用途（例：tap-03 是點擊也是彈出）：符合其中一個用途的音量就算過
                        classes = [c for c in motion['sfx_roles'].values() if set(x['roles']) & set(c['roles'])]
                        pk = x['meta'].get('peakDb')
                        if not classes or pk is None:
                            continue
                        below = voice_peak - (pk + x['gain'])
                        if not any(c['below_voice_db'][0] - 1 <= below <= c['below_voice_db'][1] + 1 for c in classes):
                            want = '或'.join(f"{c['below_voice_db'][0]}–{c['below_voice_db'][1]}" for c in classes)
                            off.append(f"{x['rel'].split('/')[-1]}@{x['hit']:.1f}s 低 {below:.0f} dB（要 {want}）")
                    add('sfx', not off, f'音效比人聲低的幅度在規定內（人聲峰值 {voice_peak:.1f} dBFS）' + (f'；不符 {len(off)} 個：{off[:4]}' if off else ''), level=sq.get('voice_level_level'))
        bgm = [a for a in props.get('audio', []) if a.get('duck')]
        add('audio', bool(bgm) or not au['music_required'], '有背景音樂')
        for a in bgm:
            rel = urllib.parse.unquote(a['src']).split('/library/', 1)[-1]
            meta_p = os.path.join(ROOT, 'library', rel + '.asset.json')
            meta = json.load(open(meta_p, encoding='utf-8')) if os.path.exists(meta_p) else {}
            lic = meta.get('license', {})
            add('audio', bool(lic.get('commercial')), f'配樂 {rel} 可商用（{lic.get("type", "沒有授權紀錄")}）')
            bad_tags = [t for t in meta.get('tags', []) if t in au['music_forbidden_tags']]
            add('audio', not bad_tags, f'配樂沒有禁用標籤' + (f'：{bad_tags}' if bad_tags else ''))
            # 最近幾支不能用同一首
            others = []
            for e in sorted(os.listdir(os.path.dirname(d))):
                p_ = os.path.join(os.path.dirname(d), e, 'episode.yaml')
                if e != os.path.basename(d) and os.path.exists(p_) and e < os.path.basename(d):
                    others.append(yaml.safe_load(open(p_, encoding='utf-8')).get('music'))
            if au['music_repeat_window']:              # 0：不檢查（例如完整版沿用各集配樂）
                recent = others[-au['music_repeat_window']:]
                add('audio', f'lib:{rel}' not in recent, f'配樂和前 {au["music_repeat_window"]} 支不重複')
        # 結尾
        ou = props.get('outro') or {}
        b = q['brand']
        kw = (ou.get('cta') or {}).get('keyword')
        if b.get('outro_style') is None:
            # 科普動畫片（formats.explainer）：客戶的結尾卡畫在動畫裡，studio 的 OneClick 品牌結尾要關掉
            add('brand', not ou, '結尾卡在動畫裡、studio 沒有加 OneClick 品牌結尾' + (f'（現在有：{ou.get("kind")}）' if ou else ''))
        else:
            add('brand', ou.get('kind') == b['outro_style'], f'結尾是 {b["outro_style"]} 動畫版（現在：{ou.get("kind") or "沒有結尾"}）')
        if b.get('outro_style') is None:
            pass
        elif b.get('cta_keyword_required', True):
            add('brand', kw == brief.get('cta_keyword'), f'結尾 CTA 關鍵字「{kw}」＝選題卡「{brief.get("cta_keyword")}」')
        else:
            add('brand', bool(ou.get('cta') or ou.get('line')), f'結尾有 CTA（{(ou.get("cta") or {}).get("text") or "LINE 官方帳號"}）')

    # ── 品牌一致（CIS）：顏色、字型、品牌設計系統 ──
    if q['brand'].get('palette_only'):
        import lint_brand
        since = str(q['brand'].get('design_system_since', ''))
        require_kit = str(ep.get('template_version', '')) >= since
        bp = lint_brand.check_episode(d, require_kit=require_kit)
        add('brand', not bp, '顏色、字型都在品牌設計系統裡' + (f'：{"；".join(bp[:3])}' if bp else ''))
        stale = subprocess.run([sys.executable, os.path.join(ROOT, 'kit', 'brand_tokens.py'), '--check'], capture_output=True).returncode
        add('brand', stale == 0, '品牌 tokens（kit/motion/tokens.css）和 brand/ 一致')

    # ── 版面：卡片範圍在安全區內 ──
    sz = q['layout']['safe_zone']
    if shots and sz:
        x, y, w, h = shots.get('box', q['layout']['card_box'])
        right_limit = 1080 - (sz['column']['width'] if y + h > sz['column']['from_y'] else sz['right'])
        ok = x >= sz['left'] and y >= sz['top'] and y + h <= 1920 - sz['bottom'] and x + w <= right_limit
        add('layout', ok, f'操作畫面範圍 {[x, y, w, h]} 在五個平台的安全區內')
    elif shots:
        x, y, w, h = shots.get('box', q['layout']['card_box'])
        W_, H_ = q['output']['size']
        m = q['layout'].get('frame_margin', 0)
        add('layout', x >= m and y >= m and x + w <= W_ - m and y + h <= H_ - m, f'操作畫面範圍 {[x, y, w, h]} 在畫面內、四邊至少留 {m}')

    # ── 逐格：空白格、黑格 ──
    fr = q['frames']
    pain_end = next((s['bg'] for s in (shots or {}).get('shots', []) if 'bg' in s), 0)
    exempt = [(pain_end - 0.3, pain_end + 0.05)]
    if fr.get('wipe_exempt_seconds'):              # 標題卡、章節卡最後的品牌色圓圈轉場
        t_ = 0.0
        for s_ in (shots or {}).get('shots', []):
            dur_ = s_.get('bg') if 'bg' in s_ else s_.get('dur', 0)
            t_ += round(dur_ * 30) / 30
            if 'full' in s_:
                exempt.append((t_ - fr['wipe_exempt_seconds'], t_ + 0.05))
        # 沒有 shots.json 的格式（橫式品牌介紹片，畫面是 HTML 時間軸）：brief.yaml 的 wipes 寫圓圈轉場結束的秒數（2026-12-01）
        for t_ in (brief or {}).get('wipes') or []:
            exempt.append((float(t_) - fr['wipe_exempt_seconds'], float(t_) + 0.05))
    blank, black, first = [], [], None
    for t, mean, sd in frames(video):
        if first is None:
            first = sd
        if any(a_ <= t <= b_ for a_, b_ in exempt):
            continue
        if sd < 3:
            (black if mean < 20 else blank).append(round(t, 1))
    add('frames', first is not None and first >= fr['first_frame_min_sd'], f'第一格有主體（灰階標準差 {first:.1f}，至少 {fr["first_frame_min_sd"]}；只有背景和字幕不算）')
    add('frames', len(blank) <= fr['blank_frames_max'], f'單一顏色的格 {len(blank)} 格' + (f'（{blank[:10]} 秒）' if blank else ''))
    add('frames', len(black) <= fr['black_frames_max'], f'黑格 {len(black)} 格' + (f'（{black[:10]} 秒）' if black else ''))
    if fr.get('flash_frames_max') is not None:
        # 標題卡、章節卡（shots.json 的 full）是自己算的圖，閃一格一定是算圖出錯 → 不通過；
        # 系統畫面是真的錄影，加速後網頁的提示框可能只出現一格（2026-12-02 報價系統教學 3 的產品圖片預覽）→ 提醒
        cards_, t_ = [], 0.0
        for s_ in (shots or {}).get('shots', []):
            d_ = round((s_.get('bg') if 'bg' in s_ else s_.get('dur', 0)) * 30) / 30
            if 'full' in s_:
                cards_.append((t_, t_ + d_))
            t_ += d_
        flashes = flash_frames(video)
        in_card = [x for x in flashes if any(a_ <= x < b_ for a_, b_ in cards_)]
        other = [x for x in flashes if x not in in_card]
        add('frames', len(in_card) <= fr['flash_frames_max'], f'標題卡、章節卡閃一格 {len(in_card)} 處' + (f'（{in_card[:10]} 秒）' if in_card else ''))
        add('frames', not other, f'系統畫面閃一格 {len(other)} 處（真的錄影，看一下是不是網頁提示框）' + (f'：{other[:10]} 秒' if other else ''), level='warn')

    # ── 錄影解析度 ──
    if shots:
        # 同一個檔案常被切成好幾段畫面，每個檔案只檢查一次
        for s_src in dict.fromkeys(s['src'] for s in shots['shots'] if s.get('kind') == 'desk' and 'src' in s):
            src = os.path.join(d, s_src)
            if os.path.exists(src):
                wv = next(st for st in ffprobe(src)['streams'] if st['codec_type'] == 'video')['width']
                add('footage', wv >= q['footage']['desktop_min_width'], f'電腦畫面 {s_src} 寬 {wv}（至少 {q["footage"]["desktop_min_width"]}，2 倍解析度）')
            else:
                add('footage', False, f'找不到電腦畫面 {s_src}')

    # ── 模板版本 ──
    cur = open(os.path.join(ROOT, 'kit', 'VERSION'), encoding='utf-8').read().strip()
    add('template', ep.get('template_version') == cur, f'模板版本 {ep.get("template_version")}（現在 {cur}）')
    return finish(d, results)


def finish(d, results):
    fails, _ = write_report(d, os.path.basename(d), results)
    # 單集進度：過了標 done，沒過標 doing
    ep_p = os.path.join(d, 'episode.yaml')
    if os.path.exists(ep_p):
        ep = yaml.safe_load(open(ep_p, encoding='utf-8'))
        ep.setdefault('stages', {})['qa'] = 'done' if not fails else 'doing'
        with open(ep_p, 'w', encoding='utf-8') as f:
            yaml.safe_dump(ep, f, allow_unicode=True, sort_keys=False)
    sys.exit(1 if fails else 0)


def write_report(d, title, results, note=None):
    """把結果寫成 <d>/qa/report.md、report.json 並印出來；提醒寫在 qa/waivers.yaml 的算放行。回傳（不通過, 提醒）"""
    wv_p = os.path.join(d, 'qa', 'waivers.yaml')
    waivers = yaml.safe_load(open(wv_p, encoding='utf-8')) or {} if os.path.exists(wv_p) else {}
    for r in results:
        if r['status'] == 'warn':
            why = next((v for k, v in waivers.items() if k in r['msg']), None)
            if why:
                r['status'], r['waived'] = 'pass', why
    fails = [r for r in results if r['status'] == 'fail']
    warns = [r for r in results if r['status'] == 'warn']
    os.makedirs(os.path.join(d, 'qa'), exist_ok=True)
    with open(os.path.join(d, 'qa', 'report.json'), 'w', encoding='utf-8') as f:
        json.dump({'pass': not fails, 'fails': len(fails), 'warns': len(warns), 'results': results}, f, ensure_ascii=False, indent=1)
    mark = {'pass': '✓', 'warn': '⚠', 'fail': '✗'}
    lines = [f"# 自動品檢：{title}", '', f"結果：{'通過' if not fails else f'不通過（{len(fails)} 項）'}{f'；提醒 {len(warns)} 項' if warns else ''}", '',
             *([note, ''] if note else []),
             '| | 項目 | 檢查 |', '|---|---|---|']
    for r in results:
        waived = f"（放行：{r['waived']}）" if r.get('waived') else ''
        lines.append(f"| {mark[r['status']]} | {r['group']} | {r['msg']}{waived} |")
    with open(os.path.join(d, 'qa', 'report.md'), 'w', encoding='utf-8') as f:
        f.write('\n'.join(lines) + '\n')
    for r in results:
        print(f"{mark[r['status']]} [{r['group']}] {r['msg']}")
    print(f"\n{'通過' if not fails else f'不通過：{len(fails)} 項'}；報告：{os.path.join(d, 'qa', 'report.md')}")
    return fails, warns


if __name__ == '__main__':
    main()
