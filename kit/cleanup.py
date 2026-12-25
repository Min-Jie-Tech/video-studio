"""清理：列出可以清掉的東西（預設只列，不動任何檔案）。2026-11-27。

用法（在專案根目錄）：
  uv run --project kit python kit/cleanup.py                       # 只列出來
  uv run --project kit python kit/cleanup.py --trash               # 把「安全」那幾類移到垃圾桶（使用者同意後才跑）
  uv run --project kit python kit/cleanup.py --trash --candidates  # 連音效試聽候選也移到垃圾桶

會列出的（都只移到垃圾桶、不永久刪除；清空垃圾桶由使用者自己決定）：
  安全：
    - studio 輸出的舊版本：projects/*/out/ 裡每個專案只留最新版本（和它的乾淨版、預覽版），舊版本可以清
    - 示意動畫的去背快取：projects/*/scenes/work/person-*，超過 1 天沒動的（要重算時會自動再做）
    - 算圖留下的暫存：系統暫存資料夾裡 kit-frames-*、talk-* 超過 1 小時的（算圖中斷時會留下）
  要使用者確認：
    - sfx-local/out/：音效試聽候選（挑中的已經匯入素材庫 library/sfx/oc/）
不會動的：原始素材、單集資料夾（episodes/）、素材庫（library/）、studio 的代理檔（projects/*/work/，studio 只在匯入時產生、不會自動重建）。
"""
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def size(path):
    if os.path.isfile(path):
        return os.path.getsize(path)
    total = 0
    for dp, _, fs in os.walk(path):
        for f in fs:
            try:
                total += os.path.getsize(os.path.join(dp, f))
            except OSError:
                pass
    return total


def human(n):
    for unit in ('B', 'KB', 'MB', 'GB'):
        if n < 1024 or unit == 'GB':
            return f'{n:.0f} {unit}' if unit in ('B', 'KB') else f'{n:.1f} {unit}'
        n /= 1024


def old_renders():
    """每個專案的 out/ 只留最新版本號的檔案（含 -乾淨版、-preview）"""
    out = []
    base = os.path.join(ROOT, 'projects')
    if not os.path.isdir(base):
        return out
    for proj in sorted(os.listdir(base)):
        d = os.path.join(base, proj, 'out')
        if not os.path.isdir(d):
            continue
        files = [f for f in os.listdir(d) if f.endswith('.mp4')]
        ver = {f: int(m.group(1)) for f in files if (m := re.search(r'-v(\d+)(?:-preview)?(?:-乾淨版)?\.mp4$', f))}
        if not ver:
            continue
        newest = max(ver.values())
        out += [os.path.join(d, f) for f, v in ver.items() if v < newest]
    return out


def temp_leftovers():
    tmp = tempfile.gettempdir()
    now = time.time()
    return [os.path.join(tmp, f) for f in os.listdir(tmp) if (f.startswith('kit-frames-') or f.startswith('talk-')) and now - os.path.getmtime(os.path.join(tmp, f)) > 3600]


def person_caches():
    """情境模型的去背快取（kit/person.mjs），剪輯沒變會沿用；超過 1 天沒動就可以清"""
    base, now, out = os.path.join(ROOT, 'projects'), time.time(), []
    for proj in sorted(os.listdir(base)) if os.path.isdir(base) else []:
        d = os.path.join(base, proj, 'scenes', 'work')
        if os.path.isdir(d):
            out += [p for f in sorted(os.listdir(d)) if f.startswith('person-') and now - os.path.getmtime(p := os.path.join(d, f)) > 86400]
    return out


def candidates():
    d = os.path.join(ROOT, 'sfx-local', 'out')
    return [d] if os.path.isdir(d) and os.listdir(d) else []


def trash(paths):
    tool = shutil.which('trash')
    if not tool:
        print('✗ 找不到 trash 指令（macOS 14 以上內建 /usr/bin/trash）；沒有移動任何檔案')
        sys.exit(1)
    for i in range(0, len(paths), 50):
        subprocess.run([tool, *paths[i:i + 50]], check=True)


def main():
    groups = [('studio 輸出的舊版本（每個專案留最新版）', old_renders(), True), ('示意動畫的去背快取（超過 1 天沒動）', person_caches(), True), ('算圖留下的暫存（超過 1 小時）', temp_leftovers(), True), ('音效試聽候選 sfx-local/out/（挑中的已匯入素材庫）', candidates(), False)]
    do_trash, with_cand = '--trash' in sys.argv, '--candidates' in sys.argv
    picked, total = [], 0
    for title, paths, safe in groups:
        s = sum(size(p) for p in paths)
        mark = '安全' if safe else '要確認'
        print(f'【{mark}】{title}：{len(paths)} 項，{human(s)}')
        for p in paths[:8]:
            print(f'    {os.path.relpath(p, ROOT) if p.startswith(ROOT) else p}（{human(size(p))}）')
        if len(paths) > 8:
            print(f'    …還有 {len(paths) - 8} 項')
        if safe or with_cand:
            picked += paths
            total += s
    if not do_trash:
        print(f'\n這是清單，沒有動任何檔案。要移到垃圾桶：加 --trash（安全那幾類，共 {human(sum(size(p) for _, ps, sf in groups if sf for p in ps))}）；連候選一起：--trash --candidates')
        return
    if not picked:
        print('\n沒有可以清的東西')
        return
    trash(picked)
    print(f'\n✓ 已移到垃圾桶：{len(picked)} 項、{human(total)}。清空垃圾桶才會真的釋放空間。')


if __name__ == '__main__':
    main()
