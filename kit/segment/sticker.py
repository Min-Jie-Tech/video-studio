"""去背的人做成貼紙：一格畫面＋遮罩（segment.swift 產生）→ 邊緣乾淨、外面一圈白邊的 PNG（裁到剛好）。首圖用（kit/render-cover.mjs 的 scene 版型）。
髮絲、背景的碎片修掉（白邊會讓碎片更明顯），只留最大的一塊，人的顏色不動。
用法：uv run --project media-ai python kit/segment/sticker.py <畫面.jpg> <遮罩.png> <輸出.png> [白邊幾 px]
"""
import json
import subprocess
import sys

import numpy as np
from scipy import ndimage as nd

frame, mask, out = sys.argv[1:4]
W, H = (int(x) for x in subprocess.check_output(["ffprobe", "-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", frame], text=True).strip().split(",")[:2])
edge = float(sys.argv[4]) if len(sys.argv) > 4 else W * 0.012


def read(path, vf, fmt, ch):
    b = subprocess.check_output(["ffmpeg", "-v", "error", "-i", path, "-frames:v", "1", "-vf", vf, "-f", "rawvideo", "-pix_fmt", fmt, "-"])
    return np.frombuffer(b, np.uint8).reshape(H, W, ch).astype(np.float32)


def disk(r):
    r = int(round(r))
    return np.hypot(*np.mgrid[-r : r + 1, -r : r + 1]) <= r + 0.3


rgb = read(frame, "null", "rgb24", 3)
a = read(mask, f"alphaextract,scale={W}:{H}:flags=bicubic", "gray", 1)[..., 0] / 255
P = int(edge * 3)  # 畫面邊緣補一圈，才不會把碰到邊的地方也修圓
core = np.pad(a > 0.55, P, mode="edge")
core = nd.binary_fill_holes(nd.binary_opening(core, disk(W / 150)))
lab, n = nd.label(core)
if not n:
    sys.exit("這一格去不出人")
core = lab == 1 + np.argmax(nd.sum(core, lab, range(1, n + 1)))
near = nd.distance_transform_edt(~core) - nd.distance_transform_edt(core)  # 人的裡面是負的
near = nd.gaussian_filter(near.astype(np.float32), W / 360)
inside = np.clip(0.5 - (near + 2.0), 0, 1)[P:-P, P:-P]  # 往內收 2 px：背景的顏色不要留在邊上
ring = np.clip(0.5 - (near - edge), 0, 1)[P:-P, P:-P]
img = rgb * inside[..., None] + 255 * (1 - inside[..., None])
ys, xs = np.flatnonzero((ring > 0.02).any(1)), np.flatnonzero((ring > 0.02).any(0))
y0, y1, x0, x1 = ys[0], ys[-1] + 1, xs[0], xs[-1] + 1
png = np.dstack([img, ring * 255]).clip(0, 255).astype(np.uint8)[y0:y1, x0:x1]
subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{x1 - x0}x{y1 - y0}", "-i", "-", "-frames:v", "1", out], input=png.tobytes(), check=True)
print(json.dumps({"x": int(x0), "y": int(y0), "w": int(x1 - x0), "h": int(y1 - y0)}))
