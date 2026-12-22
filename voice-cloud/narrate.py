"""用 OneClick 的旁白聲音念一份稿子：每句照情緒指示合成，轉錄回來檢查，不清楚就重做，留最清楚的一次。

用法（要有轉錄模型的環境）：
  uv run --project media-ai python voice-cloud/narrate.py <稿子.json> <輸出資料夾>
  uv run --project voice-local python voice-cloud/narrate.py <稿子.json> <輸出資料夾> --voice voice-local/qwen-design.json

--reuse：沿用上次每句挑好的 takes/<id>-best.wav 和 timing.json 的分數，不重新合成，只重新調語速、接起來
         （例如旁白太長，加 --tempo 1.22 再跑一次）。配 --redo 22,29 只重做那幾句（其他句沿用）。
設定檔的 asr_prompt：轉錄檢查的提示詞（預設「會提到OneClick。」）；客戶的片寫客戶的品牌、專有名詞，才不會被聽錯扣分。

--voice：聲音設定檔，預設 voice-cloud/brand-voice.json（Gemini）。engine 可以是
  gemini       Google Gemini 語音（雲端，只送旁白文字）
  qwen-design  Qwen3-TTS VoiceDesign（本機，用 persona 描述做出聲音）
  qwen-custom  Qwen3-TTS CustomVoice（本機，內建聲音 speaker＋情緒指示）
稿子格式：[{"id": 1, "text": "字幕上的字", "say": "給語音的字，Gemini 可加 [sigh]、[short pause]（沒有就用 text）",
           "mood": "這句的情緒（英文）", "mood_zh": "這句的情緒（中文，Qwen 用）", "pad": 0.12}]
輸出：<id>.wav（每句，已裁掉頭尾靜音、後面留 pad 秒）、narration.wav（全部接起來，48kHz）、
     timing.json（每句開始時間、長度、轉錄分數、試了幾次、聽到什麼）。
設定檔的 tempo：數字＝合成後加速幾倍（不變調）；target_s＝把所有句子的總長（不含 pad）調到這個秒數，
用來讓不同引擎的語速一樣再比較。
"""
import argparse
import difflib
import json
import os
import re
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(ROOT, 'media-ai'))

PARTICLES = '欸誒唉耶啊呀喔哦啦嘛囉'
TRIM = ('silenceremove=start_periods=1:start_threshold=-45dB,areverse,'
        'silenceremove=start_periods=1:start_threshold=-45dB,areverse')


def clean(s: str) -> str:
    s = re.sub(r'\[[^\]]*\]', '', s)
    s = re.sub(r'[^\w]', '', s).lower().replace('開啟', '打開')
    return s.strip(PARTICLES)


def duration(path: str) -> float:
    return float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path],
                                capture_output=True, text=True).stdout)


def ffmpeg(*args):
    subprocess.run(['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', *args], check=True)


class Gemini:
    def __init__(self, cfg):
        import compare
        self.cfg, self.g = cfg, compare.Gemini(compare.settings())

    def synth(self, line, path, attempt):
        cfg = self.cfg
        body = {'input': {'prompt': cfg['persona'] + ' ' + line.get('mood', ''), 'text': line.get('say', line['text'])},
                'voice': {'languageCode': cfg['language'], 'name': cfg['voice'], 'modelName': cfg['model']},
                'audioConfig': {'audioEncoding': 'LINEAR16', 'sampleRateHertz': 24000}}
        open(path, 'wb').write(self.g.synth(body))


class Qwen:
    """Qwen3-TTS（mlx-audio）。只在 voice-local 環境裡能用。"""

    def __init__(self, cfg):
        import mlx.core as mx
        from mlx_audio.tts.utils import load_model
        from opencc import OpenCC
        self.cfg, self.mx = cfg, mx
        self.model = load_model(cfg['model'])
        self.t2s = OpenCC('t2s.json') if cfg.get('simplify', True) else None  # 模型多半用簡體字訓練

    def synth(self, line, path, attempt):
        import numpy as np
        from scipy.io import wavfile
        cfg = self.cfg
        text = re.sub(r'\[[^\]]*\]', '', line.get('say', line['text'])).strip()
        if self.t2s:
            text = self.t2s.convert(text)
        instruct = (cfg.get('persona', '') + line.get('mood_zh', '')).strip() or None
        self.mx.random.seed(cfg.get('seed', 7) + attempt)  # 同一次嘗試用同一個種子，各句的聲音比較一致
        kw = dict(text=text, language='chinese', instruct=instruct)
        if cfg['engine'] == 'qwen-design':
            results = list(self.model.generate_voice_design(**kw))
        else:
            results = list(self.model.generate_custom_voice(speaker=cfg['speaker'], **kw))
        audio = np.concatenate([np.array(r.audio, dtype=np.float32) for r in results])
        wavfile.write(path, self.model.sample_rate, (np.clip(audio, -1, 1) * 32767).astype(np.int16))


ENGINES = {'gemini': Gemini, 'qwen-design': Qwen, 'qwen-custom': Qwen}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('script')
    ap.add_argument('out')
    ap.add_argument('--voice', default=os.path.join(HERE, 'brand-voice.json'))
    ap.add_argument('--tempo', type=float, help='直接指定加速倍數（蓋過設定檔的 tempo、target_s）')
    ap.add_argument('--reuse', action='store_true', help='沿用上次挑好的 takes/<id>-best.wav 和 timing.json 的分數，不重新合成')
    ap.add_argument('--redo', default='', help='和 --reuse 一起用：這幾句重新合成（逗號分隔的 id，例如 22,29）')
    args = ap.parse_args()
    cfg = json.load(open(args.voice, encoding='utf-8'))
    lines = json.load(open(args.script, encoding='utf-8'))
    out = args.out
    os.makedirs(os.path.join(out, 'takes'), exist_ok=True)
    redo = {s.strip() for s in args.redo.split(',') if s.strip()}
    prev = {}
    if args.reuse:
        tp = os.path.join(out, 'timing.json')
        prev = {str(x['id']): x for x in json.load(open(tp, encoding='utf-8'))} if os.path.exists(tp) else {}

    import mlx_whisper
    from media_ai.transcribe import BASE_PROMPT, DEFAULT_MODEL, make_converter
    cc = make_converter('s2twp')
    engine = None if args.reuse and not redo else ENGINES[cfg.get('engine', 'gemini')](cfg)
    asr_prompt = BASE_PROMPT + cfg.get('asr_prompt', '會提到OneClick。')

    picked = []
    for line in lines:
        sid = str(line['id'])
        kept = os.path.join(out, 'takes', f'{sid}-best.wav')
        if args.reuse and sid not in redo and sid in prev and os.path.exists(kept):
            p = prev[sid]
            if p.get('text') != line['text']:
                raise SystemExit(f'第 {sid} 句的稿子改過了（上次：{p.get("text")}），要用 --redo {sid} 重做')
            picked.append((line, (p['score'], kept, p['heard'], p['tries']), kept))
            continue
        if engine is None:
            raise SystemExit(f'第 {sid} 句沒有上次挑好的 takes/{sid}-best.wav，要用 --redo {sid} 重做')
        expected = len(clean(line['text'])) / 5.0  # 快節奏大約每秒 5 個字
        best = None
        for k in range(cfg['max_attempts']):
            take = os.path.join(out, 'takes', f"{line['id']}-{k}.wav")
            engine.synth(line, take, k)
            r = mlx_whisper.transcribe(take, path_or_hf_repo=DEFAULT_MODEL, language='zh',
                                       initial_prompt=asr_prompt, condition_on_previous_text=False)
            heard = ''.join(cc.convert(s['text']) for s in r['segments'])
            score = difflib.SequenceMatcher(None, clean(line['text']), clean(heard)).ratio()
            if duration(take) > expected * 2.2 + 1.5:  # 太長多半是重複念或多念東西
                score -= 0.2
            print(f"  第 {line['id']} 句 第 {k + 1} 次：{score:.0%}　{heard}", flush=True)
            if not best or score > best[0]:
                best = (score, take, heard, k + 1)
            if score >= cfg['pass_score']:
                break
        # 先裁掉頭尾靜音，速度最後一起調
        trimmed = os.path.join(out, 'takes', f"{line['id']}-best.wav")
        ffmpeg('-i', best[1], '-af', TRIM, '-c:a', 'pcm_s16le', trimmed)
        picked.append((line, best, trimmed))

    if args.tempo:
        tempo = args.tempo
    elif 'target_s' in cfg:
        raw = sum(duration(t) for _, _, t in picked)
        tempo = min(1.35, max(0.85, raw / cfg['target_s']))
        print(f'語速：原本 {raw:.2f}s → 目標 {cfg["target_s"]}s，加速 {tempo:.3f} 倍')
    else:
        tempo = cfg.get('tempo', 1.0)

    timing, t = [], 0.0
    for line, (score, take, heard, tries), trimmed in picked:
        final = os.path.join(out, f"{line['id']}.wav")
        pad = line.get('pad', 0.12)
        ffmpeg('-i', trimmed, '-af', f'atempo={tempo:.4f},aresample=48000,aformat=channel_layouts=mono,apad=pad_dur={pad}',
               '-c:a', 'pcm_s16le', final)
        d = duration(final)
        timing.append({'id': line['id'], 'text': line['text'], 'start': round(t, 3), 'dur': round(d, 3),
                       'score': round(score, 3), 'tries': tries, 'heard': heard})
        flag = '' if score >= cfg['pass_score'] else '　⚠ 沒有達標，請人工聽一下'
        print(f"✓ 第 {line['id']} 句：{d:.2f}s，{score:.0%}（試 {tries} 次）{flag}", flush=True)
        t += d

    lst = os.path.join(out, 'list.txt')
    open(lst, 'w').write(''.join(f"file '{l['id']}.wav'\n" for l in timing))
    ffmpeg('-f', 'concat', '-safe', '0', '-i', lst, '-c:a', 'pcm_s16le', os.path.join(out, 'narration.wav'))
    json.dump(timing, open(os.path.join(out, 'timing.json'), 'w', encoding='utf-8'), ensure_ascii=False, indent=1)
    print(f'共 {t:.2f} 秒 → {os.path.join(out, "narration.wav")}')


if __name__ == '__main__':
    main()
