"""發布文案檢查（第 9 階段的關卡）：照 brand/quality.yaml 的 caption 規則檢查單集的 caption.md。
寫法在 brand/caption.md。

用法：uv run --project kit python kit/lint_caption.py <單集資料夾>
有 fail 就結束碼 1。
"""
import os
import re
import sys

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HASHTAG = re.compile(r'#[^\s#]+')
EMOJI = re.compile('[\U0001F000-\U0001FAFF\u2600-\u27BF\u2B00-\u2BFF\u2190-\u21FF]')   # 含 ✅ ✔ ⭐ ➡ 這類符號


def chars(text):
    """字數：中文一個字算 1，英文字母、數字算 0.5，標點、emoji 不算（和字幕、稿子的算法一樣）"""
    n = 0.0
    for ch in text:
        if re.match(r'[A-Za-z0-9]', ch):
            n += 0.5
        elif re.match(r'[㐀-鿿]', ch):
            n += 1
    return n


def sections(md):
    """把 caption.md 用「## 標題」切段：{標題: 內容}"""
    out, cur = {}, None
    for line in md.splitlines():
        m = re.match(r'^##\s+(.+?)\s*$', line)
        if m:
            cur = m.group(1)
            out[cur] = []
        elif cur is not None:
            out[cur].append(line)
    return {k: '\n'.join(v).strip() for k, v in out.items()}


def nonempty(text):
    return [l.strip() for l in text.splitlines() if l.strip()]


def main():
    d = sys.argv[1]
    style = yaml.safe_load(open(os.path.join(ROOT, 'brand', 'style.yaml'), encoding='utf-8'))
    brief = yaml.safe_load(open(os.path.join(d, 'brief.yaml'), encoding='utf-8')) or {}
    from qa import quality_for                     # brief.yaml 有 format 就套 formats.<format>（例如客戶的科普片 explainer）
    q = quality_for(brief)
    cp = os.path.join(d, 'caption.md')
    cq = q['caption']
    out = []

    def check(ok, msg, level='fail'):
        out.append(('✓' if ok else ('✗' if level == 'fail' else '⚠'), msg))

    if not os.path.exists(cp):
        check(False, f'找不到 {cp}（寫法見 brand/caption.md）')
        return report(out)
    sec = sections(open(cp, encoding='utf-8').read())
    get = lambda name: next((v for k, v in sec.items() if k.startswith(name)), None)

    kws = [str(k) for k in (brief.get('search_keywords') or [])]
    lo, hi = cq['search_keywords']
    check(lo <= len(kws) <= hi, f"選題卡的搜尋關鍵字 {len(kws)} 個（要 {lo}–{hi}）：{'、'.join(kws) or '—'}")
    main_kw = kws[0] if kws else None
    keyword = brief.get('cta_keyword')
    line_id = (((style.get('brand_kit') or {}).get('outro') or {}).get('line') or {}).get('id')
    brand_tag = '#OneClick'
    if 'line_id' in brief or 'brand_hashtag' in brief:   # 客戶的片（DESIGN.md 14.10）：LINE 帳號、品牌 hashtag 寫在選題卡
        line_id, brand_tag = (brief.get('line_id') or '').strip(), (brief.get('brand_hashtag') or '').strip()
        check(bool(line_id), '選題卡有客戶的 LINE 官方帳號（brief.yaml 的 line_id）')

    def found(text):
        """寫在句子裡的關鍵字（hashtag 不算）"""
        body = HASHTAG.sub('', text)
        return [k for k in kws if k in body]

    for name in cq['sections']:
        check(bool(get(name)), f'有「{name}」這段')

    # Reels
    reels = get('Reels')
    if reels:
        lines = nonempty(reels)
        first = lines[0]
        check(chars(first) <= cq['reels_first_line_max'] and first.endswith(('？', '?', '！', '!')),
              f"Reels 第一行是 {cq['reels_first_line_max']} 字以內的問句或驚嘆（hook）：{first}")
        if main_kw:
            check(any(main_kw in l for l in lines[:2]), f'Reels 前兩行（摺疊前）有主關鍵字「{main_kw}」')
        tags = HASHTAG.findall(reels)
        lo, hi = cq['reels_hashtags']
        check(lo <= len(tags) <= hi, f"Reels hashtag {len(tags)} 個（要 {lo}–{hi}）")
        if brand_tag:
            check(brand_tag in tags, f'Reels hashtag 有 {brand_tag}')
        f = found(reels)
        check(len(f) >= cq['reels_keywords_min'], f"Reels 句子裡的搜尋關鍵字 {len(f)} 個（至少 {cq['reels_keywords_min']}）：{'、'.join(f) or '—'}")

    # Threads
    th = get('Threads')
    if th:
        body = '\n'.join(l for l in th.splitlines() if not l.strip().startswith('主題：'))
        n = len(body.strip())
        check(n <= cq['threads_max_chars'], f"Threads {n} 字（上限 {cq['threads_max_chars']}，不算「主題：」那行）")
        para1 = body.strip().split('\n\n')[0]
        if main_kw:
            check(main_kw in para1, f'Threads 第一段有主關鍵字「{main_kw}」')
        check(any(l.strip().startswith('主題：') for l in th.splitlines()), 'Threads 有「主題：」（發文時在 App 選的主題標籤）')
        check(not HASHTAG.findall(body), 'Threads 不放 hashtag 列表（用主題標籤）', level='warn')
        f = found(body)
        check(len(f) >= cq['threads_keywords_min'], f"Threads 句子裡的搜尋關鍵字 {len(f)} 個（至少 {cq['threads_keywords_min']}）：{'、'.join(f) or '—'}")

    # TikTok
    tk = get('TikTok')
    if tk:
        lines = nonempty(tk)
        if main_kw:
            check(main_kw in lines[0], f'TikTok 第一行有主關鍵字「{main_kw}」')
        body = HASHTAG.sub('', tk).strip()
        check(len(body) <= cq['tiktok_max_chars'], f"TikTok {len(body)} 字（不算 hashtag，上限 {cq['tiktok_max_chars']}）")
        tags = HASHTAG.findall(tk)
        lo, hi = cq['tiktok_hashtags']
        check(lo <= len(tags) <= hi, f'TikTok hashtag {len(tags)} 個（要 {lo}–{hi}）')
        f = found(tk)
        check(len(f) >= cq['tiktok_keywords_min'], f"TikTok 句子裡的搜尋關鍵字 {len(f)} 個（至少 {cq['tiktok_keywords_min']}）：{'、'.join(f) or '—'}")

    # Threads 溫度打法：最後問讀者一個問題
    if th and cq.get('threads_ends_with_question'):
        last = [l for l in nonempty(th) if not l.startswith('主題：')][-1]
        check(last.endswith(('？', '?')), f'Threads 最後問讀者一個問題（帶回覆）：{last}')

    # 不要 AI 味：emoji 數量、行銷腔的詞
    for name, mx in (cq.get('emoji_max') or {}).items():
        t = get(name)
        if t is not None:
            n = len(EMOJI.findall(t))
            check(n <= mx, f'{name} emoji {n} 個（上限 {mx}）')
    for name in cq['sections']:
        t = get(name) or ''
        hit = [w for w in cq.get('ai_phrases', []) if w in t]
        check(not hit, f"{name} 沒有行銷腔的詞" + (f"：{'、'.join(hit)}" if hit else ''))
        # 講到產品就寫 OneClick，不用「系統」代稱；搜尋關鍵字、hashtag 裡的（派工系統）不算
        bare = re.sub(r'#\S+', '', t)
        for k in sorted(kws, key=len, reverse=True):
            bare = bare.replace(k, '')
        hit = [w for w in cq.get('product_by_name', []) if w in bare]
        check(not hit, f"{name} 講到產品寫 OneClick，不用「{'、'.join(hit) or '系統'}」代稱")

    # 置頂留言
    pin = get('置頂留言')
    if pin and main_kw:
        check(main_kw in pin, f'置頂留言有主關鍵字「{main_kw}」')

    # CTA：留言關鍵字、LINE 官方帳號
    for name in ('Reels', 'Threads', 'TikTok', '置頂留言'):
        t = get(name)
        if t and keyword:
            check(f'「{keyword}」' in t, f'{name} 有留言關鍵字「{keyword}」')
    for name in ('Reels', 'Threads', 'TikTok', '置頂留言', '私訊回覆'):
        t = get(name)
        if t and line_id:
            check(line_id in t, f'{name} 有 LINE 官方帳號 {line_id}')

    # 沒有根據的說法（和稿子同一份清單）
    claims = ' '.join(str(c) for c in (brief.get('claims') or []))
    whole = '\n'.join(sec.values())
    for w in q['script'].get('unverified_claims', []):
        if w in whole and w not in claims:
            check(False, f'文案有「{w}」，brief.yaml 的 claims 要寫根據')
    return report(out)


def report(out):
    for mark, msg in out:
        print(f'{mark} {msg}')
    fails = sum(1 for m, _ in out if m == '✗')
    print(f"\n{'通過' if not fails else f'不通過：{fails} 項'}")
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
