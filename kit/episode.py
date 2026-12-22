"""單集資料夾：建立、看進度、更新階段狀態（DESIGN.md 14.2）。

用法（在專案根目錄）：
  uv run --project kit python kit/episode.py new <題目> [--date 2026-11-17] [--format talking]
      --format talking：真人出鏡片（/talking-head；沒有配音、痛點動畫在版型裡，品質規格套 quality.yaml 的 formats.talking）
  uv run --project kit python kit/episode.py status <單集資料夾>
  uv run --project kit python kit/episode.py set <單集資料夾> <階段>=<狀態> [key=value ...]
      階段：brief script voice footage pain compose studio qa review publish
      狀態：todo｜doing｜done｜skip（skip 要寫理由：skip:沒有手機畫面）
      其他欄位：project=<studio 專案 id>、final=<成片路徑>、music=<lib:music/...>
"""
import datetime
import os
import re
import sys

import yaml

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
EPISODES = os.path.join(ROOT, 'episodes')
STAGES = ['brief', 'script', 'voice', 'footage', 'pain', 'compose', 'studio', 'qa', 'review', 'caption', 'cover', 'publish']
STAGE_NAMES = {'brief': '1 選題卡', 'script': '2 腳本', 'voice': '2 配音', 'footage': '3 錄真實畫面', 'pain': '4 痛點動畫',
               'compose': '5 畫面合成', 'studio': '6 studio 組片', 'qa': '7 自動品檢', 'review': '8 審片 Agent', 'caption': '9 文案', 'cover': '9 縮圖', 'publish': '9 審片＋發布'}

BRIEF = '''# 選題卡（階段 1）。Claude 填好、使用者確認（approved: true）才往下做。
title: {title}                  # 這支片的題目
feature: ""                     # 介紹哪個功能（要是 OneClick 真的有、demo 系統錄得到的）
audience: ""                    # 對誰講（例如：水電、冷氣工程行老闆）
old_way: ""                     # 客戶現在怎麼做（痛點動畫演的就是這個）。要是真的做法，不確定就問使用者
old_way_confirmed: false        # 使用者確認「以前的做法」是真的
promise: ""                     # 一句話：用了 OneClick 之後
highlights: []                  # 要講到的重點功能（成片 30 秒以上，每個重點一句旁白、畫面上要做出來）
flow:                          # 要錄的真實操作；where：desk（電腦，Claude 錄）或 phone（手機，使用者錄）
  - {{ where: desk, steps: "" }}
demo_data: ""                   # 要在 demo 系統準備什麼資料（例如開一張新報價單）
needs_phone: false              # 需要使用者用 iPhone 錄嗎
cta_keyword: ""                 # 結尾「留言「關鍵字」」，和主題相關、兩個字左右
search_keywords: []             # 文案要埋的搜尋關鍵字 5–8 個，第一個是主關鍵字（brand/caption.md）
music_mood: 輕快流行             # 素材庫的情境標籤：輕快流行、律動嘻哈、科技感
claims: []                      # 稿子裡的數字、比較（例如「省一半」）和它的根據
approved: false                 # 使用者批准這張選題卡
'''


def load(path):
    return yaml.safe_load(open(path, encoding='utf-8')) or {}


def save(path, data):
    with open(path, 'w', encoding='utf-8') as f:
        yaml.safe_dump(data, f, allow_unicode=True, sort_keys=False)


def template_version():
    return open(os.path.join(ROOT, 'kit', 'VERSION'), encoding='utf-8').read().strip()


TALKING_SKIP = {'voice': 'skip:真人片用現場收音', 'pain': 'skip:痛點在版型的對照卡裡（kit/render-talk.mjs）'}


def new(title, date=None, fmt=None):
    date = date or datetime.date.today().isoformat()
    slug = re.sub(r'[\\/:*?"<>|\s]+', '', title)
    d = os.path.join(EPISODES, f'{date}-{slug}')
    if os.path.exists(d):
        sys.exit(f'已經有這個單集：{d}')
    for sub in ['voice', 'pain', 'footage', 'qa', 'publish']:
        os.makedirs(os.path.join(d, sub))
    brief = BRIEF.format(title=title)
    if fmt:
        brief = brief.replace(f'title: {title}', f'title: {title}\nformat: {fmt}                  # 片型（brand/quality.yaml 的 formats）', 1)
    open(os.path.join(d, 'brief.yaml'), 'w', encoding='utf-8').write(brief)
    open(os.path.join(d, 'script.json'), 'w', encoding='utf-8').write('[]\n')
    save(os.path.join(d, 'episode.yaml'), {
        'title': title, 'created': date, 'template_version': template_version(),
        'project': None, 'final': None, 'music': None,
        'stages': {s: (TALKING_SKIP.get(s, 'todo') if fmt == 'talking' else 'todo') for s in STAGES},
    })
    print(d)


def status(d):
    ep = load(os.path.join(d, 'episode.yaml'))
    brief = load(os.path.join(d, 'brief.yaml')) if os.path.exists(os.path.join(d, 'brief.yaml')) else {}
    print(f"{ep.get('title')}（模板 {ep.get('template_version')}，現在 {template_version()}）")
    print(f"studio 專案：{ep.get('project') or '—'}｜成片：{ep.get('final') or '—'}｜配樂：{ep.get('music') or '—'}")
    print(f"選題：{'已批准' if brief.get('approved') else '待批准'}｜以前的做法：{'已確認' if brief.get('old_way_confirmed') else '待確認'}｜關鍵字：{brief.get('cta_keyword') or '—'}")
    for s in STAGES:
        print(f"  {STAGE_NAMES[s]:12s} {ep['stages'].get(s, 'todo')}")
    pub = ep.get('published') or {}   # 編輯台「影片」頁勾的（instagram、facebook、threads、tiktok：日期）
    if pub:
        print('已發布：' + '、'.join(f'{k} {v}' for k, v in pub.items()))


def set_(d, pairs):
    p = os.path.join(d, 'episode.yaml')
    ep = load(p)
    for kv in pairs:
        k, _, v = kv.partition('=')
        if k in STAGES:
            if not re.match(r'^(todo|doing|done|skip(:.+)?)$', v):
                sys.exit(f'狀態只能是 todo、doing、done、skip:理由（{kv}）')
            ep['stages'][k] = v
        elif k in ('project', 'final', 'music', 'template_version'):
            ep[k] = v
        else:
            sys.exit(f'不認得的欄位：{k}')
    save(p, ep)
    status(d)


def main():
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    cmd = sys.argv[1]
    if cmd == 'new':
        date = sys.argv[sys.argv.index('--date') + 1] if '--date' in sys.argv else None
        fmt = sys.argv[sys.argv.index('--format') + 1] if '--format' in sys.argv else None
        new(sys.argv[2], date, fmt)
    elif cmd == 'status':
        status(sys.argv[2])
    elif cmd == 'set':
        set_(sys.argv[2], sys.argv[3:])
    else:
        sys.exit(__doc__)


if __name__ == '__main__':
    main()
