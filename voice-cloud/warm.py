"""有溫度的版本：用 Gemini 語音「導戲」——口語化的稿子＋每句不同的情緒指示＋語氣標記（[sigh]、[short pause]）。

用法（在 voice-cloud/ 裡執行）：python3 warm.py
設定同 compare.py（keys.env 的 GOOGLE_PROJECT、gcloud 登入）。輸出 out/Warm/<模型>-<語音>/，並更新 out/index.html。
"""
import json
import os
import subprocess

import compare

# 稿子改成講話的樣子：有語助詞、有停頓、有情緒；括號裡的標記不會念出來
LINES = [
    ('欸，你們公司還在用紙本簽到嗎？', 'Ask this like a friend casually catching up, curious and a little teasing, with a smile in your voice.'),
    ('[sigh] 漏簽、代簽……月底算工時，真的會算到頭痛。', 'Say this with genuine empathy and a tired, knowing tone, like you have been through this pain yourself.'),
    ('其實超簡單。打開 OneClick，點「上下班打卡」，', 'Switch to a bright, reassuring tone, like you are about to share a great tip with a friend.'),
    ('確認一下時間，按「確認簽到」[short pause] 好，上班打卡完成！', 'Walk through the steps lightly and confidently, then sound pleased and upbeat at the end.'),
    ('下班再按一次「確認簽退」，工時直接幫你算好。', 'Sound relaxed and satisfied, like this genuinely makes life easier.'),
    ('追蹤 OneClick，更多好用的功能帶你看！', 'End warmly and energetically, like inviting a friend to come along.'),
]
PERSONA = ('You are a friendly young business consultant from Taiwan talking to small-business owners in an Instagram short video. '
           'Speak natural Taiwanese Mandarin with a Taiwan accent, relaxed and conversational, with natural ups and downs in pitch. '
           'Do not sound like a news announcer or a robot. Read the text exactly as written; do not add or change any words. ')
TAKES = [('gemini-2.5-pro-tts', 'Aoede'), ('gemini-2.5-pro-tts', 'Orus'), ('gemini-2.5-flash-tts', 'Aoede'), ('gemini-2.5-flash-tts', 'Orus')]


def main():
    g = compare.Gemini(compare.settings())
    for model, voice in TAKES:
        d = os.path.join(compare.HERE, 'out', 'Warm', f'{model}-{voice}')
        os.makedirs(d, exist_ok=True)
        parts = []
        try:
            for i, (text, mood) in enumerate(LINES, 1):
                body = {'input': {'prompt': PERSONA + mood, 'text': text},
                        'voice': {'languageCode': 'cmn-tw', 'name': voice, 'modelName': model},
                        'audioConfig': {'audioEncoding': 'LINEAR16', 'sampleRateHertz': 24000}}
                p = os.path.join(d, f'{i}.wav')
                open(p, 'wb').write(g.synth(body))
                parts.append(p)
        except RuntimeError as e:
            print(f'{model} {voice} 失敗：{e}')
            continue
        inputs = sum((['-i', p] for p in parts), [])
        graph = ''.join(f'[{i}:a]aresample=48000,aformat=channel_layouts=mono,apad=pad_dur=0.25[a{i}];' for i in range(len(parts)))
        graph += ''.join(f'[a{i}]' for i in range(len(parts))) + f'concat=n={len(parts)}:v=0:a=1[out]'
        subprocess.run(['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', *inputs, '-filter_complex', graph,
                        '-map', '[out]', '-c:a', 'pcm_s16le', os.path.join(d, 'full.wav')], check=True)
        gender = '女' if voice == 'Aoede' else '男'
        json.dump({'label': '有溫度（導戲版）', 'name': f'{voice}・{model.replace("gemini-", "").replace("-tts", "")}',
                   'info': f'{gender}・口語稿＋每句情緒指示'}, open(os.path.join(d, 'meta.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        print(f'✓ {model} {voice}')
    print('送出字數：', sum(len(t) for t, _ in LINES) * len(TAKES))


if __name__ == '__main__':
    main()
