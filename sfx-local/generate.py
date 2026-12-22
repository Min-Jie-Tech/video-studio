"""本機產生音效候選（Stable Audio 3 Small SFX，MLX 版；2026-11-23 使用者同意下載）。

用法（在專案根目錄）：
  uv run --project sfx-local python sfx-local/generate.py sfx-local/prompts.json sfx-local/out
prompts.json：[{ "role": "sting", "name": "tech-pluck", "prompt": "...", "duration": 2.0, "seeds": [1, 2, 3] }, ...]
每個提示 × 每個種子輸出一個 wav，另外寫 out/manifest.json（模型、提示、種子、日期），挑中的匯入素材庫時照抄進 generator 欄位。
授權：Stability AI Community License（年營收 100 萬美元以下可商用；OneClick 符合，2026-11-23 使用者確認），輸出歸使用者。
第一次跑會從 Hugging Face 下載模型（約 3.5 GB，放在 Hugging Face 快取，不在專案裡）。
"""
import datetime
import json
import sys
import time
from pathlib import Path

from mlx_audio.audio_io import write as audio_write
from mlx_audio.music.utils import load_model

MODEL = 'mlx-community/stable-audio-3-small-sfx'
NEGATIVE = 'vocals, speech, singing, cartoon, comedic, ukulele, acoustic guitar, lofi, muffled, low quality, distortion, noise floor'


def main():
    spec = json.load(open(sys.argv[1], encoding='utf-8'))
    out = Path(sys.argv[2])
    out.mkdir(parents=True, exist_ok=True)
    t0 = time.time()
    model = load_model(MODEL)
    print(f'模型載入 {time.time() - t0:.0f} 秒', flush=True)
    manifest = []
    for item in spec:
        for seed in item.get('seeds', [1]):
            t1 = time.time()
            kw = dict(text=item['prompt'], duration=item['duration'], seed=seed, steps=item.get('steps', 8), cfg_scale=item.get('cfg', 1.0))
            if kw['cfg_scale'] != 1.0:
                kw['negative_prompt'] = item.get('negative', NEGATIVE)
            chunks, sr = [], None
            for r in model.generate(**kw):
                sr = r.sample_rate
                chunks.append(r.audio)
            name = f"{item['role']}-{item['name']}-s{seed}.wav"
            audio_write(out / name, chunks[0], sr)
            manifest.append({'file': name, 'role': item['role'], 'model': MODEL, 'prompt': item['prompt'], 'seed': seed, 'duration': item['duration'],
                             'steps': kw['steps'], 'cfg': kw['cfg_scale'], 'date': datetime.date.today().isoformat()})
            print(f'{name}（{time.time() - t1:.1f} 秒）', flush=True)
    json.dump(manifest, open(out / 'manifest.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=1)


if __name__ == '__main__':
    main()
