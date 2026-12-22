"""雲端配音試聽：同一份旁白用 Azure、Google 的台灣中文語音各做一版，產生試聽頁。

用法（在 voice-cloud/ 裡執行）：
  python3 compare.py --voices        只列出可用的台灣中文語音（不花額度）
  python3 compare.py [--max 4]       每一組最多試幾個語音，做出 out/index.html

設定讀 keys.env（照 keys.example.env）：
- Azure：AZURE_SPEECH_KEY、AZURE_SPEECH_REGION。
- Google：GOOGLE_PROJECT；登入用 gcloud（gcloud auth application-default login，使用者自己登入），
  不存金鑰。分兩組：一般語音（cmn-TW 的 Standard／WaveNet 等）和 Gemini 語音（cmn-tw，預覽版，可以用文字指定語氣）。
只有旁白文字會送到 Azure／Google。
"""
import argparse
import base64
import glob
import html
import json
import os
import subprocess
import urllib.error
import urllib.parse
import urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
LINES = [
    '還在用紙本簽到嗎？',
    '漏簽、代簽，月底算工時算到頭痛。',
    '打開 OneClick，點上下班打卡。',
    '確認時間，按確認簽到，上班打卡就完成了。',
    '下班再按一次確認簽退，工時自動算好。',
    '追蹤 OneClick，看更多好用功能。',
]
# Gemini 語音可以用一段文字指定怎麼念
GEMINI_PROMPT = '用台灣口音的華語，像在跟客戶介紹產品一樣：親切、自然、有精神，語速適中，句尾不要拖長。'
GEMINI_MODEL = 'gemini-2.5-flash-tts'
# Gemini 的語音不分語言；挑女聲、男聲各三個先試
GEMINI_VOICES = [('Kore', '女'), ('Aoede', '女'), ('Leda', '女'), ('Charon', '男'), ('Puck', '男'), ('Orus', '男')]


def settings():
    path = os.path.join(HERE, 'keys.env')
    out = {}
    if os.path.exists(path):
        for line in open(path, encoding='utf-8'):
            if '=' in line and not line.lstrip().startswith('#'):
                k, v = line.strip().split('=', 1)
                if v.strip():
                    out[k.strip()] = v.strip()
    return out


def call(url, data=None, headers=None):
    req = urllib.request.Request(url, data=data, headers=headers or {})
    try:
        return urllib.request.urlopen(req, timeout=90).read()
    except urllib.error.HTTPError as e:
        raise RuntimeError(f'{e.code}：{e.read()[:400].decode("utf-8", "replace")}') from None


class Azure:
    label = 'Azure'

    def __init__(self, s):
        self.key = s['AZURE_SPEECH_KEY']
        self.base = f"https://{s.get('AZURE_SPEECH_REGION', 'eastasia')}.tts.speech.microsoft.com/cognitiveservices"

    def voices(self):
        all_ = json.loads(call(f'{self.base}/voices/list', headers={'Ocp-Apim-Subscription-Key': self.key}))
        return [(v['ShortName'], f"{v.get('LocalName', '')}・{'女' if v.get('Gender') == 'Female' else '男'}・{v.get('VoiceType', '')}")
                for v in all_ if v['Locale'] == 'zh-TW']

    def speak(self, voice, text):
        ssml = f"<speak version='1.0' xml:lang='zh-TW'><voice name='{voice}'>{html.escape(text)}</voice></speak>"
        return call(f'{self.base}/v1', ssml.encode('utf-8'), {
            'Ocp-Apim-Subscription-Key': self.key, 'Content-Type': 'application/ssml+xml',
            'X-Microsoft-OutputFormat': 'riff-48khz-16bit-mono-pcm', 'User-Agent': 'video-studio'})


class GoogleBase:
    def __init__(self, s):
        self.project = s['GOOGLE_PROJECT']
        r = subprocess.run(['gcloud', 'auth', 'application-default', 'print-access-token'], capture_output=True, text=True)
        if r.returncode != 0:
            raise RuntimeError('gcloud 還沒登入：在終端機執行 gcloud auth application-default login')
        self.token = r.stdout.strip()

    def headers(self):
        return {'Authorization': f'Bearer {self.token}', 'x-goog-user-project': self.project, 'Content-Type': 'application/json'}

    def synth(self, body):
        d = json.loads(call('https://texttospeech.googleapis.com/v1/text:synthesize', json.dumps(body).encode(), self.headers()))
        return base64.b64decode(d['audioContent'])


class Google(GoogleBase):
    label = 'Google 一般'

    def voices(self):
        d = json.loads(call('https://texttospeech.googleapis.com/v1/voices?languageCode=cmn-TW', headers=self.headers()))
        rank = lambda n: next((i for i, t in enumerate(['Chirp3-HD', 'Chirp', 'Neural2', 'Wavenet']) if t in n), 9)
        vs = sorted(d.get('voices', []), key=lambda v: (rank(v['name']), v['name']))
        return [(v['name'], '女' if v.get('ssmlGender') == 'FEMALE' else '男') for v in vs if v['name'].lower().startswith('cmn-tw')]

    def speak(self, voice, text):
        return self.synth({'input': {'text': text}, 'voice': {'languageCode': 'cmn-TW', 'name': voice},
                           'audioConfig': {'audioEncoding': 'LINEAR16', 'sampleRateHertz': 48000}})


class Gemini(GoogleBase):
    label = 'Google Gemini'

    def voices(self):
        return [(name, f'{g}・{GEMINI_MODEL}・預覽版') for name, g in GEMINI_VOICES]

    def speak(self, voice, text):
        return self.synth({'input': {'prompt': GEMINI_PROMPT, 'text': text},
                           'voice': {'languageCode': 'cmn-tw', 'name': voice, 'modelName': GEMINI_MODEL},
                           'audioConfig': {'audioEncoding': 'LINEAR16', 'sampleRateHertz': 24000}})


def build(cls, s):
    try:
        return cls(s)
    except KeyError:
        return None
    except RuntimeError as e:
        print(f'{cls.label}：{e}')
        return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--voices', action='store_true')
    ap.add_argument('--max', type=int, default=4, help='每一組最多試幾個語音')
    ap.add_argument('--only', help='只跑這幾組，逗號分隔：azure,google,gemini（已做過的結果會保留在試聽頁）')
    args = ap.parse_args()
    s = settings()
    pick = {'azure': Azure, 'google': Google, 'gemini': Gemini}
    classes = [pick[k.strip()] for k in args.only.split(',')] if args.only else list(pick.values())
    services = [x for x in (build(c, s) for c in classes) if x]
    if not services:
        raise SystemExit('還沒有設定：照 README.md 建好 keys.env（Azure）和 gcloud 登入（Google）')

    rows, chars = [], {}
    for svc in services:
        try:
            vs = svc.voices()
        except RuntimeError as e:
            print(f'{svc.label}：列語音失敗 {e}')
            continue
        print(f'{svc.label}：{len(vs)} 個台灣中文語音')
        for name, info in vs:
            print(f'  {name}  {info}')
        if args.voices:
            continue
        for name, info in vs[:args.max]:
            d = os.path.join(HERE, 'out', svc.label.replace(' ', '-'), name)
            os.makedirs(d, exist_ok=True)
            parts = []
            try:
                for i, line in enumerate(LINES, 1):
                    p = os.path.join(d, f'{i}.wav')
                    open(p, 'wb').write(svc.speak(name, line))
                    parts.append(p)
                    chars[svc.label] = chars.get(svc.label, 0) + len(line)
            except RuntimeError as e:
                print(f'  {name} 失敗：{e}')
                continue
            # 每句之間留 0.35 秒，接成一段
            inputs = sum((['-i', p] for p in parts), [])
            graph = ''.join(f'[{i}:a]aresample=48000,aformat=channel_layouts=mono,apad=pad_dur=0.35[a{i}];' for i in range(len(parts)))
            graph += ''.join(f'[a{i}]' for i in range(len(parts))) + f'concat=n={len(parts)}:v=0:a=1[out]'
            full = os.path.join(d, 'full.wav')
            subprocess.run(['ffmpeg', '-y', '-hide_banner', '-loglevel', 'error', *inputs, '-filter_complex', graph,
                            '-map', '[out]', '-c:a', 'pcm_s16le', full], check=True)
            json.dump({'label': svc.label, 'name': name, 'info': info}, open(os.path.join(d, 'meta.json'), 'w', encoding='utf-8'), ensure_ascii=False)
            rows.append(name)
            print(f'  ✓ {name}')

    if rows:
        build_page()
        print('送出字數：' + '、'.join(f'{k} {v} 字' for k, v in chars.items()))
        print(os.path.join(HERE, 'out', 'index.html'))


def build_page():
    """試聽頁列出 out/ 底下所有做過的語音（之前跑過的組也會在）"""
    if True:  # noqa: 保留原本的縮排
        order = {'有溫度（導戲版）': -1, 'Azure': 0, 'Google 一般': 1, 'Google Gemini': 2}
        found = []
        for meta in sorted(glob.glob(os.path.join(HERE, 'out', '*', '*', 'meta.json'))):
            m = json.load(open(meta, encoding='utf-8'))
            found.append((m['label'], m['name'], m['info'], os.path.relpath(os.path.join(os.path.dirname(meta), 'full.wav'), os.path.join(HERE, 'out'))))
        found.sort(key=lambda r: (order.get(r[0], 9), r[1]))
        body = ''.join(
            f'<div class="row"><div><b>{html.escape(lab)}</b>　{html.escape(n)}　<small>{html.escape(i)}</small></div>'
            f'<audio controls preload="none" src="{html.escape(urllib.parse.quote(p))}"></audio></div>' for lab, n, i, p in found)
        page = ('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
                '<title>雲端配音試聽</title><style>body{font:16px/1.6 -apple-system,"PingFang TC",sans-serif;max-width:760px;'
                'margin:24px auto;padding:0 16px;color:#12324A;background:#F5F8F9}.row{background:#fff;border:1px solid #dfe8eb;'
                'border-radius:12px;padding:12px 14px;margin:10px 0}audio{width:100%;margin-top:6px}small{color:#5b7183}'
                '.script{background:#fff;border-radius:12px;padding:12px 16px;border:1px solid #dfe8eb}</style>'
                '<h1>雲端配音試聽</h1><p>每個語音念同一份 6 句旁白（上下班打卡），聽聽看哪個最自然、台灣腔最對。'
                '「有溫度（導戲版）」用的是改成口語的稿子，加上每句不同的情緒指示。</p>'
                '<div class="script">' + '<br>'.join(html.escape(l) for l in LINES) + '</div>' + body)
        open(os.path.join(HERE, 'out', 'index.html'), 'w', encoding='utf-8').write(page)


if __name__ == '__main__':
    main()
