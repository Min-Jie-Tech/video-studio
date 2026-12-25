"""去背的後處理：影格＋遮罩（segment.swift 產生）→ 清乾淨的遮罩（灰階＋透明度的 PNG），並量出人在畫面的哪裡（標籤要讓開）。
只留最大的一塊（背景雜物的碎片丟掉）、只閃一格的碎片濾掉、衣服和工具中間的小洞補起來、邊緣往內收一點。
用法：uv run --project media-ai python kit/segment/cutout.py <遮罩資料夾> <輸出資料夾> <寬> <高> <格的編號,用逗號隔開>
遮罩從 00001 開始連號；編號是它們在影片裡的第幾格（相鄰的才拿來互相比對）。最後一行印 JSON：bands（由上到下每一條，人的左右範圍，畫面比例）、left／right／area。
"""
import json
import os
import subprocess
import sys

import numpy as np
from scipy import ndimage as nd

mask, out = sys.argv[1:3]
W, H = int(sys.argv[3]), int(sys.argv[4])
ids = [int(x) for x in sys.argv[5].split(",")]
n = len(ids)
os.makedirs(out, exist_ok=True)


def reader(pattern, vf):
    p = subprocess.Popen(["ffmpeg", "-v", "error", "-i", pattern, "-frames:v", str(n), "-vf", vf, "-f", "rawvideo", "-pix_fmt", "gray", "-"], stdout=subprocess.PIPE)

    def one():
        b = p.stdout.read(W * H)
        if len(b) != W * H:
            sys.exit(f"讀不到影格：{pattern}")
        return np.frombuffer(b, np.uint8).reshape(H, W)

    return one


rd = reader(f"{mask}/%05d.png", f"alphaextract,scale={W}:{H}:flags=area")
masks = [rd() for _ in range(n)]
enc = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "ya8", "-s", f"{W}x{H}", "-r", "30", "-i", "-", "-compression_level", "2", f"{out}/%05d.png"], stdin=subprocess.PIPE)
disk = np.hypot(*np.mgrid[-3:4, -3:4]) <= 3
half, ROWS = H // 2, 32
lo, hi = np.full(ROWS, 1.0), np.full(ROWS, 0.0)
area, sides = [], [0, 0]
for k in range(n):
    m = masks[k].astype(np.float32) / 255
    near = [masks[j] for j in (k - 1, k + 1) if 0 <= j < n and abs(ids[j] - ids[k]) == 1]
    if near:  # 上半部：前後格都沒有的就是雜訊
        m[:half] = np.minimum(m[:half], nd.maximum_filter(np.maximum.reduce(near)[:half], 13) / 255.0)
    core = nd.binary_opening(m > 0.45, disk)
    lab, c = nd.label(core)
    if c > 1:
        core = lab == 1 + np.argmax(nd.sum(core, lab, range(1, c + 1)))
    m = m * nd.binary_dilation(core, disk, iterations=2)
    m[half:] = np.maximum(m[half:], nd.binary_fill_holes(m > 0.5)[half:])
    m = nd.gaussian_filter(np.clip((nd.minimum_filter(m, 5) - 0.3) / 0.6, 0, 1), 0.7)
    enc.stdin.write(np.dstack([np.full_like(masks[k], 255), (m * 255).clip(0, 255).astype(np.uint8)]).tobytes())
    solid = m > 0.4
    area.append(float(solid.mean()))
    sides[0] += bool(solid[:, :4].any())
    sides[1] += bool(solid[:, -4:].any())
    for r in range(ROWS):
        cols = np.flatnonzero(solid[r * H // ROWS : (r + 1) * H // ROWS].any(0))
        if cols.size:
            lo[r], hi[r] = min(lo[r], cols[0] / W), max(hi[r], (cols[-1] + 1) / W)
enc.stdin.close()
if enc.wait():
    sys.exit("遮罩寫不出來")
bands = [[r / ROWS, (r + 1) / ROWS, round(float(lo[r]), 4), round(float(hi[r]), 4)] for r in range(ROWS) if hi[r] > lo[r]]
print(json.dumps({"bands": bands, "left": sides[0] > n * 0.1, "right": sides[1] > n * 0.1, "area": round(float(np.median(area)), 4)}))
