"""「先放預告」用：把講過的一句話另外切成一個小檔案，放到影片最前面，正片一句不少（DESIGN.md 14.27）。

用法（在專案根目錄）：
  uv run --project kit python kit/teaser.py <專案 id> S012
  uv run --project kit python kit/teaser.py <專案 id> W00112-W00126     一句裡的一部分

時間軸上一個字只能出現一次，所以預告要另外切一個檔案。只讀專案，不改時間軸、不動原始素材；
已經剪掉的贅字、停頓不會跑回來。小檔案放在 projects/<id>/teaser/，影片會一直用到它，不要刪。
"""
import argparse
import json
import os
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
MAX_SECONDS = 4.0         # 預告最長幾秒（起始值，2026-12-28）


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def resolve(transcripts, ref):
    """S012、S012-S013、W00112、W00112-W00126 → (逐字稿, 第一個字, 最後一個字的下一個)"""
    parts = [x.strip().upper() for x in ref.split('-')]
    if len(parts) > 2:
        raise ValueError(f'看不懂 {ref}：寫 S012 或 W00112-W00126')
    found = []
    for x in parts:
        hit = next(((t, s['from'], s['to']) for t in transcripts for s in t['sentences'] if s['id'] == x), None) \
            or next(((t, i, i + 1) for t in transcripts for i, w in enumerate(t['words']) if w['id'] == x), None)
        if not hit:
            raise ValueError(f'找不到 {x}')
        found.append(hit)
    (a, first, _), (b, _, last) = found[0], found[-1]
    if a is not b or last <= first:
        raise ValueError(f'{ref} 要在同一支影片裡，而且前面的寫在前面')
    return a, first, last


def spans(project, transcript, first, last):
    """要留的影格 [起, 迄)：照主軌現在留著的片段，邊緣不超過前後兩個字中間"""
    fps, s, words = project['fps'], project.get('settings', {}), transcript['words']
    head, tail = s.get('padHeadMs', 60) / 1000, s.get('padTailMs', 90) / 1000
    a, b = words[first], words[last - 1]
    start = max(0, a['start'] - head, (words[first - 1]['end'] + a['start']) / 2 if first else 0)
    end = min(b['end'] + tail, (b['end'] + words[last]['start']) / 2 if last < len(words) else float('inf'),
              project['media'][transcript['media']]['durationFrames'] / fps)
    start, end = round(start * fps), round(end * fps)
    out = []
    for c in sorted((c for c in project['tracks']['V1'] if c['media'] == transcript['media']), key=lambda c: c['in']):
        x, y = max(start, c['in']), min(end, c['out'])
        if y <= x:
            continue
        if out and x <= out[-1][1]:
            out[-1][1] = max(out[-1][1], y)
        else:
            out.append([x, y])
    if not out:
        raise ValueError('這一句已經剪掉了，先用 cut 的 restore 加回來')
    return out


def cut(src, parts, fps, has_audio, out):
    """切出來接成一個檔：畫質接近無損，聲音不壓縮"""
    base = max(0, parts[0][0] / fps - 1)       # 先跳到附近再精準切，長片才不用從頭讀
    graph, pads = [], ''
    for i, (a, b) in enumerate(parts):
        t = f'start={a / fps - base:.5f}:end={b / fps - base:.5f}'
        graph.append(f'[0:v:0]fps={fps},trim={t},setpts=PTS-STARTPTS[v{i}]')
        pads += f'[v{i}]'
        if has_audio:
            graph.append(f'[0:a:0]aresample=async=1:first_pts=0,atrim={t},asetpts=PTS-STARTPTS[a{i}]')
            pads += f'[a{i}]'
    graph.append(f'{pads}concat=n={len(parts)}:v=1:a={int(has_audio)}[v]' + ('[a]' if has_audio else ''))
    subprocess.run(['ffmpeg', '-y', '-v', 'error', '-ss', f'{base:.5f}', '-t', f'{parts[-1][1] / fps - base + 1:.5f}', '-i', src,
                    '-filter_complex', ';'.join(graph), '-map', '[v]', *(['-map', '[a]', '-c:a', 'pcm_s16le'] if has_audio else []),
                    '-c:v', 'libx264', '-preset', 'fast', '-crf', '12', out], check=True)


def main(argv=None):
    ap = argparse.ArgumentParser(description='把一句話另外切成小檔案，當影片開頭的預告')
    ap.add_argument('project', help='studio 專案 id')
    ap.add_argument('ref', help='S012，或一句裡的一部分 W00112-W00126')
    a = ap.parse_args(argv)
    d = os.path.join(ROOT, 'projects', a.project)
    if not os.path.exists(os.path.join(d, 'project.json')):
        sys.exit(f'找不到專案 {a.project}')
    p = load(os.path.join(d, 'project.json'))
    folder = os.path.join(d, 'transcripts')
    ts = [load(os.path.join(folder, f)) for f in sorted(os.listdir(folder)) if f.endswith('.json')] if os.path.isdir(folder) else []
    try:
        t, first, last = resolve(ts, a.ref)
        parts = spans(p, t, first, last)
    except ValueError as e:
        sys.exit(f'✗ {e}')
    seconds = sum(y - x for x, y in parts) / p['fps']
    if seconds > MAX_SECONDS:
        sys.exit(f'✗ 這一段有 {seconds:.1f} 秒，預告最長 {MAX_SECONDS:g} 秒：只取其中意思完整的一段（用字的 ID），或換別的開頭')
    m = p['media'][t['media']]
    os.makedirs(os.path.join(d, 'teaser'), exist_ok=True)
    out = os.path.join(d, 'teaser', f'預告-{a.ref.strip().upper()}.mov')
    cut(m['path'], parts, p['fps'], m.get('hasAudio', True), out)
    print(f"切好了，{seconds:.1f} 秒：「{''.join(w['text'] for w in t['words'][first:last])}」\n{out}")


if __name__ == '__main__':
    main()
