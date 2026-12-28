"""畫面文字辨識（Mac 用內建的 Vision，Linux 用 RapidOCR）：找出字幕、字卡的位置、大小和內容。參考影片分析、檢查字幕有沒有壓到插入畫面裡的字都用它。

從影片平均取 N 張（--count），或每秒取固定張數（--rate），輸出 JSON：
{width, height, frames: [{t, lines: [{text, box: [x, y, w, h], confidence}]}]}
座標都是 0–1、左上角為原點。進度：stdout 印出 `PROGRESS k/n`，結束印出 `DONE`。
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile


class MacReader:
    """macOS 內建的 Vision"""

    def __init__(self):
        import Vision
        from Foundation import NSURL

        self.v, self.url = Vision, NSURL.fileURLWithPath_

    def read(self, path: str) -> list[dict]:
        Vision = self.v
        handler = Vision.VNImageRequestHandler.alloc().initWithURL_options_(self.url(path), None)
        req = Vision.VNRecognizeTextRequest.alloc().init()
        req.setRecognitionLevel_(Vision.VNRequestTextRecognitionLevelAccurate)
        req.setRecognitionLanguages_(["zh-Hant", "zh-Hans", "en-US"])
        req.setUsesLanguageCorrection_(True)
        ok, _err = handler.performRequests_error_([req], None)
        if not ok:
            return []
        lines = []
        for obs in req.results() or []:
            cand = obs.topCandidates_(1)
            if not cand:
                continue
            bb = obs.boundingBox()  # Vision 的原點在左下角
            x, y, w, h = bb.origin.x, bb.origin.y, bb.size.width, bb.size.height
            lines.append(
                {
                    "text": str(cand[0].string()),
                    "box": [round(x, 4), round(1 - y - h, 4), round(w, 4), round(h, 4)],
                    "confidence": round(float(cand[0].confidence()), 3),
                }
            )
        return lines


class LinuxReader:
    """RapidOCR（模型跟著套件一起裝，不用另外下載）"""

    def __init__(self):
        import cv2
        from rapidocr_onnxruntime import RapidOCR

        self.cv2, self.engine = cv2, RapidOCR()

    def read(self, path: str) -> list[dict]:
        img = self.cv2.imread(path)
        if img is None:
            return []
        h, w = img.shape[:2]
        lines = []
        for corners, text, score in self.engine(img)[0] or []:
            xs, ys = [p[0] / w for p in corners], [p[1] / h for p in corners]
            box = [min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys)]
            lines.append({"text": str(text), "box": [round(float(v), 4) for v in box], "confidence": round(float(score), 3)})
        return lines


def reader():
    return MacReader() if sys.platform == "darwin" else LinuxReader()


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--video", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--count", type=int, default=16, help="平均取幾張")
    ap.add_argument("--duration", type=float, help="影片長度（秒），用 --count 時要給")
    ap.add_argument("--rate", type=float, help="每秒取幾張（給了就不看 --count）；第 i 張是 i / rate 秒")
    args = ap.parse_args()

    with tempfile.TemporaryDirectory() as tmp:
        if args.rate:
            subprocess.run(
                ["ffmpeg", "-v", "error", "-i", args.video, "-vf", f"fps={args.rate}:round=near:start_time=0,scale=-2:1280", "-q:v", "3", "-start_number", "0", os.path.join(tmp, "%03d.jpg")],
                check=True,
            )
            times = [i / args.rate for i in range(len(os.listdir(tmp)))]
        else:
            if not args.duration:
                ap.error("用 --count 時要給 --duration")
            times = [args.duration * (i + 0.5) / args.count for i in range(args.count)]
        frames, eye = [], reader()
        for i, t in enumerate(times):
            jpg = os.path.join(tmp, f"{i:03d}.jpg")
            if not args.rate:
                subprocess.run(
                    ["ffmpeg", "-v", "error", "-ss", f"{t:.3f}", "-i", args.video, "-frames:v", "1", "-vf", "scale=-2:1280", "-q:v", "3", jpg],
                    check=True,
                )
            frames.append({"t": round(t, 3), "lines": eye.read(jpg)})
            print(f"PROGRESS {i + 1}/{len(times)}", flush=True)
        probe = subprocess.run(
            ["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", args.video],
            capture_output=True, text=True, check=True,
        ).stdout.strip().split(",")

    out = {"width": int(probe[0]), "height": int(probe[1]), **({"rate": args.rate} if args.rate else {}), "frames": frames}
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    print("DONE", flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
