"""稿子檢查（階段 2 的關卡）：照 brand/quality.yaml 的 script、narration 規則檢查 script.json。

用法：uv run --project kit python kit/lint_script.py <單集資料夾>
有 fail 就結束碼 1。配音（voice/timing.json）做好之後再跑一次，會連長度、分數一起檢查。
"""
import json
import os
import re
import sys

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def chars(text):
    """字數：中文一個字算 1，英文字母、數字算 0.5（和字幕的算法一樣），標點不算"""
    n = 0.0
    for ch in re.sub(r'\[[^\]]*\]', '', text):
        if re.match(r'[A-Za-z0-9]', ch):
            n += 0.5
        elif re.match(r'[㐀-鿿]', ch):
            n += 1
    return n


def main():
    d = sys.argv[1]
    glossary = yaml.safe_load(open(os.path.join(ROOT, 'brand', 'glossary.yaml'), encoding='utf-8')) or {}
    brief_path = os.path.join(d, 'brief.yaml')
    brief = yaml.safe_load(open(brief_path, encoding='utf-8')) if os.path.exists(brief_path) else {}
    from qa import quality_for                     # brief.yaml 有 format 就套 quality.yaml 的 formats.<format>（例如 explainer）
    q = quality_for(brief)
    lines = json.load(open(os.path.join(d, 'script.json'), encoding='utf-8'))
    out = []

    def check(ok, level, msg):
        out.append(('✓' if ok else ('✗' if level == 'fail' else '⚠'), msg))

    sc, nr = q['script'], q['narration']
    check(bool(lines), 'fail', f'稿子有 {len(lines)} 句')
    if not lines:
        return report(out)
    lo, hi = nr['line_count']
    check(lo <= len(lines) <= hi, 'fail', f'句數 {len(lines)}（要 {lo}–{hi} 句）')
    first = lines[0]['text'].strip()
    if sc.get('first_line_is_question'):
        check(first.endswith(('？', '?', '！', '!')), 'fail', f'第一句是問句或驚嘆（丟痛點）：「{first}」')
    for l in lines:
        n = chars(l['text'])
        check(n <= nr['line_max_chars'], 'fail', f"第 {l['id']} 句 {n:g} 字（上限 {nr['line_max_chars']}）：{l['text']}")
        if sc.get('mood_required'):
            check(bool(l.get('mood')), 'fail', f"第 {l['id']} 句有情緒指示（mood）")
    last = lines[-1]['text']
    check(sc['last_line_contains'] in last, 'fail', f"最後一句有「{sc['last_line_contains']}」：{last}")
    # 沒有根據的說法
    claims = ' '.join(str(c) for c in (brief.get('claims') or []))
    for l in lines:
        for w in sc.get('unverified_claims', []):
            if w in l['text'] and w not in claims:
                check(False, 'fail', f"第 {l['id']} 句有「{w}」，brief.yaml 的 claims 要寫根據")
    # 讀音：glossary 的 pronunciation（例如 LINE → Line）要用在 say
    for word, say in (glossary.get('pronunciation') or {}).items():
        for l in lines:
            if word in l['text']:
                spoken = l.get('say', l['text'])
                check(word not in spoken or word == say, 'fail', f"第 {l['id']} 句的「{word}」在 say 要寫成「{say}」（配音才念對）")
    # 選題卡
    if brief:
        check(bool(brief.get('approved')), 'fail', '選題卡已經批准（brief.yaml approved: true）')
        if sc.get('old_way_required', True):       # 科普片沒有「以前的做法」（formats.explainer）
            check(bool(brief.get('old_way_confirmed')), 'fail', '「以前的做法」使用者已經確認（old_way_confirmed: true）')
        if q['brand'].get('cta_keyword_required', True):
            check(bool(brief.get('cta_keyword')), 'fail', f"選題卡有 CTA 關鍵字：{brief.get('cta_keyword') or '—'}")
    # 配音做好了：長度、分數
    tp = os.path.join(d, 'voice', 'timing.json')
    if os.path.exists(tp):
        timing = json.load(open(tp, encoding='utf-8'))
        total = sum(t['dur'] for t in timing)
        lo, hi = nr['total_seconds']
        check(lo <= total <= hi, 'fail', f'旁白總長 {total:.2f} 秒（要 {lo}–{hi}）')
        check(timing[0]['dur'] <= nr['hook_max_seconds'], 'fail', f"第一句 {timing[0]['dur']:.2f} 秒（上限 {nr['hook_max_seconds']}）")
        approved = {}
        ap = os.path.join(d, 'voice', 'approved.json')
        if os.path.exists(ap):
            approved = {str(k): v for k, v in json.load(open(ap, encoding='utf-8')).items()}
        for t in timing:
            ok = t['score'] >= nr['pass_score']
            why = approved.get(str(t['id']))
            check(ok or bool(why), 'fail', f"第 {t['id']} 句配音 {t['score']:.0%}" + ('' if ok else f"（聽到「{t['heard']}」" + (f'；已放行：{why}）' if why else '；要重念，或確認只是同音字誤判後寫進 voice/approved.json）')))
    return report(out)


def report(out):
    for mark, msg in out:
        print(f'{mark} {msg}')
    fails = sum(1 for m, _ in out if m == '✗')
    print(f"\n{'通過' if not fails else f'不通過：{fails} 項'}")
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
