"""檢查素材庫的配樂原檔在不在（音樂原檔不進 GitHub，換電腦要重新下載）。

用法：uv run --project kit python kit/music_check.py
列出每首配樂：檔案在不在、情境標籤、授權、下載頁網址。缺的照網址到 Pixabay 下載，存成同樣的檔名放進 library/music/。
"""
import glob
import json
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def main():
    missing = 0
    for meta_path in sorted(glob.glob(os.path.join(ROOT, 'library', 'music', '*.asset.json'))):
        meta = json.load(open(meta_path, encoding='utf-8'))
        f = meta_path[: -len('.asset.json')]
        lic = meta.get('license', {})
        tags = [t for t in meta.get('tags', []) if t not in ('music', 'pixabay')]
        ok = os.path.exists(f)
        missing += not ok
        usable = lic.get('commercial') and '不可發布' not in meta.get('tags', [])
        print(f"{'✓' if ok else '✗ 缺'} {os.path.basename(f)}｜{'、'.join(tags)}｜{lic.get('type', '?')}{'' if usable else '（不可用在發布的影片）'}")
        if not ok and lic.get('url'):
            print(f"    下載：{lic['url']}")
    print(f"\n{'全部都在' if not missing else f'缺 {missing} 首，照上面的網址下載，存成同樣的檔名放進 library/music/'}")


if __name__ == '__main__':
    main()
