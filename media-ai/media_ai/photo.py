"""看一張照片裡有什麼：每個人的範圍（分開去背）、臉、畫面上的字。kit/render-photo.mjs 用來決定裁哪裡、打亮誰、避開誰。

全部用 macOS 內建的 Vision，不用下載模型（macOS 14 以上）。照片先轉正（手機直拍的方向寫在檔案裡）再看。
用法：python -m media_ai.photo --photo <照片> --out <資料夾>
輸出：photo.jpg（轉正後的照片）、p1.png、p2.png…（白色＋透明度＝那個人，手上拿的東西算他的）、photo.json：
{width, height, people: [{box, head: [x, y], face, cells}], texts: [{text, box}]}
座標都是 0–1、左上角為原點；people 由左到右。cells 是 ROWS×COLS 格，每格有幾成是這個人。
"""

from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

import numpy as np
from scipy import ndimage as nd

ROWS, COLS = 48, 36
SMALL = 0.003  # 不到畫面 0.3% 的不算一個人


def split_people(instances: list[np.ndarray], subjects: list[np.ndarray], person: np.ndarray) -> list[np.ndarray]:
    """每個人一塊（布林遮罩），由左到右。給的都是 0–1 的遮罩。

    系統的分人遮罩有時把離很遠的兩個人當成同一個、或漏掉站在旁邊的人；主體分割剛好相反（分得開，但不知道是不是人）。兩個合起來看。
    頭、手上拿的牌子在分人遮罩裡常常只有一兩成的分數，不能用一半當門檻，要比「比較像誰的」。
    """
    height, width = person.shape
    least = SMALL * height * width
    solid = [s > 0.5 for s in subjects]
    seeds: list[np.ndarray] = []
    for m in instances:
        lab, n = nd.label(m > 0.5)
        groups: dict[int, np.ndarray] = {}
        for k in range(1, n + 1):
            part = lab == k
            if part.sum() < least * 0.1:
                continue
            home = max(range(len(solid)), key=lambda j: int((part & solid[j]).sum()), default=-1)
            if home >= 0 and (part & solid[home]).sum() < part.sum() * 0.3:
                home = -1
            groups[home] = groups.get(home, np.zeros(part.shape, bool)) | part
        if groups:
            own = np.argmin(np.stack([nd.distance_transform_edt(~g) for g in groups.values()]), axis=0)
            seeds += [np.where(own == k, m, 0) for k in range(len(groups))]
    for s in solid:  # 是人、但上面沒認出來的
        if not any((s & (x > 0.5)).any() for x in seeds) and (s & (person > 0.5)).sum() > s.sum() * 0.4:
            seeds.append(np.where(s, person, 0))
    if not seeds:
        return []
    core = [x > 0.5 for x in seeds]
    region = np.logical_or.reduce([*core, *(s for s in solid if any((s & x).any() for x in core))])
    like = np.stack([nd.gaussian_filter(x.astype(np.float32), width * 0.003) for x in seeds])
    near = np.argmin(np.stack([nd.distance_transform_edt(~x) for x in core]), axis=0)
    who = np.where(like.max(0) > 0.008, np.argmax(like, axis=0), near)
    # 交界修平，零星的小點併到旁邊
    who = np.argmax(np.stack([nd.gaussian_filter((who == k).astype(np.float32), width * 0.004) for k in range(len(seeds))]), axis=0)
    out = [region & (who == k) for k in range(len(seeds))]
    return sorted((m for m in out if m.sum() >= least), key=lambda m: float(np.flatnonzero(m.any(0)).mean()))


def box_of(m: np.ndarray) -> list[float]:
    ys, xs = np.flatnonzero(m.any(1)), np.flatnonzero(m.any(0))
    h, w = m.shape
    return [round(float(v), 4) for v in (xs[0] / w, ys[0] / h, (xs[-1] + 1 - xs[0]) / w, (ys[-1] + 1 - ys[0]) / h)]


def head_of(m: np.ndarray, face: list[float] | None) -> list[float]:
    """頭頂中間（名牌放這裡的上面）。有臉就從臉的那幾欄往上找，不會被舉高的手、牌子騙走"""
    h, w = m.shape
    if face:
        a, b = int(face[0] * w), int((face[0] + face[2]) * w)
        top = np.flatnonzero(m[: int((face[1] + face[3]) * h), a:b].any(1))
        return [round(face[0] + face[2] / 2, 4), round(float(top[0]) / h if top.size else face[1], 4)]
    ys = np.flatnonzero(m.any(1))
    band = m[ys[0] : ys[0] + max(1, (ys[-1] - ys[0]) // 8)]
    return [round(float(np.flatnonzero(band.any(0)).mean()) / w, 4), round(float(ys[0]) / h, 4)]


def cells_of(m: np.ndarray) -> list[list[float]]:
    h, w = m.shape
    rows = np.linspace(0, h, ROWS + 1).astype(int)
    cols = np.linspace(0, w, COLS + 1).astype(int)
    return [[round(float(m[a:b, c:d].mean()), 2) for c, d in zip(cols, cols[1:])] for a, b in zip(rows, rows[1:])]


def look(photo: str) -> tuple[np.ndarray, list[np.ndarray], list[np.ndarray], list[list[float]]]:
    """人像、每個人、每個主體、臉"""
    import Quartz
    import Vision
    from Foundation import NSURL, NSIndexSet

    def array(buf) -> np.ndarray:
        Quartz.CVPixelBufferLockBaseAddress(buf, 1)
        w, h, row = Quartz.CVPixelBufferGetWidth(buf), Quartz.CVPixelBufferGetHeight(buf), Quartz.CVPixelBufferGetBytesPerRow(buf)
        raw = b"".join(Quartz.CVPixelBufferGetBaseAddress(buf)[: row * h])
        Quartz.CVPixelBufferUnlockBaseAddress(buf, 1)
        if row >= w * 4:
            return np.frombuffer(raw, np.float32).reshape(h, row // 4)[:, :w].copy()
        return np.frombuffer(raw, np.uint8).reshape(h, row)[:, :w].astype(np.float32) / 255

    handler = Vision.VNImageRequestHandler.alloc().initWithURL_options_(NSURL.fileURLWithPath_(photo), None)
    people = Vision.VNGeneratePersonInstanceMaskRequest.alloc().init()
    subjects = Vision.VNGenerateForegroundInstanceMaskRequest.alloc().init()
    person = Vision.VNGeneratePersonSegmentationRequest.alloc().initWithCompletionHandler_(None)
    person.setQualityLevel_(Vision.VNGeneratePersonSegmentationRequestQualityLevelAccurate)
    faces = Vision.VNDetectFaceRectanglesRequest.alloc().init()
    ok, err = handler.performRequests_error_([people, subjects, person, faces], None)
    if not ok:
        raise SystemExit(f"看不了這張照片：{err}")

    def each(req) -> list[np.ndarray]:
        out = []
        for obs in req.results() or []:
            ids, i = obs.allInstances(), obs.allInstances().firstIndex()
            while i < 1 << 30:
                buf, _ = obs.generateScaledMaskForImageForInstances_fromRequestHandler_error_(NSIndexSet.indexSetWithIndex_(i), handler, None)
                if buf is not None:
                    out.append(array(buf))
                i = ids.indexGreaterThanIndex_(i)
        return out

    one, sub = each(people), each(subjects)
    boxes = []
    for f in faces.results() or []:
        b = f.boundingBox()
        boxes.append([round(float(v), 4) for v in (b.origin.x, 1 - b.origin.y - b.size.height, b.size.width, b.size.height)])
    soft = array(person.results()[0].pixelBuffer()) if person.results() else np.zeros((8, 8), np.float32)
    return soft, one, sub, boxes


def upright(src: str, dst: Path, limit: int = 3000) -> None:
    """照檔案裡寫的方向轉正，太大的縮小；HEIC 也可以"""
    import Quartz
    from Foundation import NSURL

    source = Quartz.CGImageSourceCreateWithURL(NSURL.fileURLWithPath_(str(Path(src).resolve())), None)
    if source is None or not Quartz.CGImageSourceGetCount(source):
        raise SystemExit(f"打不開照片：{src}")
    size = Quartz.CGImageSourceCopyPropertiesAtIndex(source, 0, None)
    longest = max(size[Quartz.kCGImagePropertyPixelWidth], size[Quartz.kCGImagePropertyPixelHeight])
    img = Quartz.CGImageSourceCreateThumbnailAtIndex(source, 0, {
        Quartz.kCGImageSourceCreateThumbnailFromImageAlways: True,
        Quartz.kCGImageSourceCreateThumbnailWithTransform: True,
        Quartz.kCGImageSourceThumbnailMaxPixelSize: min(limit, longest),
    })
    dest = Quartz.CGImageDestinationCreateWithURL(NSURL.fileURLWithPath_(str(dst)), "public.jpeg", 1, None)
    Quartz.CGImageDestinationAddImage(dest, img, {Quartz.kCGImageDestinationLossyCompressionQuality: 0.96})
    if not Quartz.CGImageDestinationFinalize(dest):
        raise SystemExit(f"照片轉不了：{src}")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--photo", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    from media_ai.ocr import reader

    out = Path(a.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    upright(a.photo, out / "photo.jpg")
    soft, one, sub, faces = look(str(out / "photo.jpg"))
    shape = (one or sub or [soft])[0].shape
    if soft.shape != shape:
        soft = nd.zoom(soft, (shape[0] / soft.shape[0], shape[1] / soft.shape[1]), order=1)
    whole = np.maximum.reduce([soft, *one, *sub])
    people = []
    for k, m in enumerate(split_people(one, sub, soft), 1):
        inside = lambda f: m[int((f[1] + f[3] * 0.5) * shape[0]), int((f[0] + f[2] * 0.5) * shape[1])]
        face = max((f for f in faces if inside(f)), key=lambda f: f[2] * f[3], default=None)
        # 邊緣照原本的柔邊，人和人交界的地方硬切
        alpha = np.where(nd.binary_dilation(m, iterations=2), whole, 0) * nd.gaussian_filter(m.astype(np.float32), 1.2).clip(0, 1)
        rgba = np.dstack([np.full((*shape, 3), 255, np.uint8), (np.clip(alpha * 1.15, 0, 1) * 255).astype(np.uint8)])
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgba", "-s", f"{shape[1]}x{shape[0]}", "-i", "-", "-frames:v", "1", str(out / f"p{k}.png")], input=rgba.tobytes(), check=True)
        people.append({"box": box_of(m), "head": head_of(m, face), "face": face, "cells": cells_of(m)})
    texts = [{"text": t["text"], "box": t["box"]} for t in reader().read(str(out / "photo.jpg")) if t["confidence"] >= 0.3]
    (out / "photo.json").write_text(json.dumps({"width": shape[1], "height": shape[0], "people": people, "texts": texts}, ensure_ascii=False), "utf8")
    print(f"DONE {len(people)} 個人、{len(texts)} 行字")


if __name__ == "__main__":
    main()
