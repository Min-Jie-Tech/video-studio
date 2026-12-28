"""追蹤主體：找人臉（Mac 用內建的 Vision，Linux 用 OpenCV YuNet）；Mac 沒有人臉時用注意力顯著區（saliency）。

輸入代理檔，每秒取 N 張，輸出 JSON：
{rate, width, height, samples: [{t, faces: [[x, y, w, h, 信心]], focus: [x, y] | null}]}
座標都是 0–1、左上角為原點。進度：stdout 印出 `PROGRESS k/n`，結束印出 `DONE`。
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

FACES = Path(__file__).resolve().parent / "faces" / "yunet.onnx"


class MacEyes:
    """macOS 內建的 Vision：找臉；沒有臉時給畫面上最顯眼的地方"""

    def __init__(self):
        import Vision
        from Foundation import NSURL

        self.v, self.url = Vision, NSURL.fileURLWithPath_

    def detect(self, path: str) -> tuple[list[list[float]], list[float] | None]:
        Vision = self.v
        handler = Vision.VNImageRequestHandler.alloc().initWithURL_options_(self.url(path), None)
        faces_req = Vision.VNDetectFaceRectanglesRequest.alloc().init()
        saliency_req = Vision.VNGenerateAttentionBasedSaliencyImageRequest.alloc().init()
        ok, _err = handler.performRequests_error_([faces_req, saliency_req], None)
        if not ok:
            return [], None
        faces = []
        for obs in faces_req.results() or []:
            bb = obs.boundingBox()  # Vision 的原點在左下角
            x, y, w, h = bb.origin.x, bb.origin.y, bb.size.width, bb.size.height
            faces.append([round(x, 4), round(1 - y - h, 4), round(w, 4), round(h, 4), round(float(obs.confidence()), 3)])
        focus = None
        results = saliency_req.results()
        if results:
            objects = results[0].salientObjects() or []
            if objects:
                best = max(objects, key=lambda o: o.boundingBox().size.width * o.boundingBox().size.height)
                bb = best.boundingBox()
                focus = [round(bb.origin.x + bb.size.width / 2, 4), round(1 - (bb.origin.y + bb.size.height / 2), 4)]
        return faces, focus


class LinuxEyes:
    """OpenCV 的 YuNet：只找臉；不找顯眼的地方（focus 給 None，畫面就照原本的構圖）"""

    def __init__(self):
        import cv2

        self.cv2, self.net = cv2, cv2.FaceDetectorYN.create(str(FACES), "", (320, 320), 0.75, 0.3, 50)

    def detect(self, path: str) -> tuple[list[list[float]], list[float] | None]:
        img = self.cv2.imread(path)
        if img is None:
            return [], None
        h, w = img.shape[:2]
        self.net.setInputSize((w, h))
        _, found = self.net.detect(img)
        faces = []
        for f in found if found is not None else []:
            # 臉有一部分在畫面外時，框會超出去：收回畫面裡
            x0, y0, x1, y1 = max(0.0, f[0] / w), max(0.0, f[1] / h), min(1.0, (f[0] + f[2]) / w), min(1.0, (f[1] + f[3]) / h)
            if x1 > x0 and y1 > y0:
                faces.append([round(float(v), 4) for v in (x0, y0, x1 - x0, y1 - y0)] + [round(float(f[-1]), 3)])
        return faces, None


def eyes():
    return MacEyes() if sys.platform == "darwin" else LinuxEyes()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--video", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--rate", type=float, default=4.0, help="每秒取幾張")
    args = ap.parse_args()

    with tempfile.TemporaryDirectory() as tmp:
        subprocess.run(
            ["ffmpeg", "-v", "error", "-i", args.video, "-vf", f"fps={args.rate},scale=640:-2", "-q:v", "4", os.path.join(tmp, "%06d.jpg")],
            check=True,
        )
        files = sorted(f for f in os.listdir(tmp) if f.endswith(".jpg"))
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", args.video],
            capture_output=True, text=True, check=True,
        ).stdout.strip().split(",")
        samples, look = [], eyes()
        for i, name in enumerate(files):
            faces, focus = look.detect(os.path.join(tmp, name))
            samples.append({"t": round(i / args.rate, 3), "faces": faces, "focus": focus})
            if i % 8 == 0 or i == len(files) - 1:
                print(f"PROGRESS {i + 1}/{len(files)}", flush=True)

    out = {"rate": args.rate, "width": int(probe[0]), "height": int(probe[1]), "samples": samples}
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f)
    print("DONE", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
