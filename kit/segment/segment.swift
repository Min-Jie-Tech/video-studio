// 人像去背（2026-11-27）：用 macOS 內建的 Vision 人像分割（VNGeneratePersonSegmentationRequest），不用下載模型。
// 輸入一個資料夾的影格（00001.jpg…），輸出同名的遮罩 PNG：白色、透明度＝人像（CSS mask-image 直接用）。
// 用 VNSequenceRequestHandler 連續處理，邊緣在格與格之間比較穩。
// 編譯：swiftc -O kit/segment/segment.swift -o kit/segment/.bin/segment（kit/render-talk.mjs 會自動編譯）
// 用法：segment <影格資料夾> <遮罩資料夾> [accurate|balanced|fast] [objects]
//   objects（2026-12-24）：手上拿的東西（麥克風、工具）也留著。人像分割只認人，會把它們挖成洞；
//   這個選項再跑一次主體分割（VNGenerateForegroundInstanceMaskRequest，macOS 14 以上），兩個遮罩取聯集。
import AppKit
import CoreImage
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

let args = CommandLine.arguments
guard args.count >= 3 else {
  print("用法：segment <影格資料夾> <遮罩資料夾> [accurate|balanced|fast] [objects]")
  exit(1)
}
let inDir = URL(fileURLWithPath: args[1]), outDir = URL(fileURLWithPath: args[2])
try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
let level: VNGeneratePersonSegmentationRequest.QualityLevel = args.count > 3 ? (args[3] == "fast" ? .fast : args[3] == "balanced" ? .balanced : .accurate) : .accurate

let files = (try FileManager.default.contentsOfDirectory(atPath: inDir.path)).filter { $0.hasSuffix(".jpg") || $0.hasSuffix(".png") }.sorted()
let request = VNGeneratePersonSegmentationRequest()
request.qualityLevel = level
request.outputPixelFormat = kCVPixelFormatType_OneComponent8
let withObjects = args.count > 4 && args[4] == "objects"
let handler = VNSequenceRequestHandler()
let ctx = CIContext(options: [.workingColorSpace: NSNull()])

for (i, name) in files.enumerated() {
  autoreleasepool {
    let url = inDir.appendingPathComponent(name)
    guard let src = CGImageSourceCreateWithURL(url as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return }
    let w = img.width, h = img.height
    do {
      try handler.perform([request], on: img)
      guard let mask = request.results?.first?.pixelBuffer else { return }
      let mw = CGFloat(CVPixelBufferGetWidth(mask)), mh = CGFloat(CVPixelBufferGetHeight(mask))
      let scaled = CIImage(cvPixelBuffer: mask).transformed(by: CGAffineTransform(scaleX: CGFloat(w) / mw, y: CGFloat(h) / mh))
      var gray = [UInt8](repeating: 0, count: w * h)
      ctx.render(scaled, toBitmap: &gray, rowBytes: w, bounds: CGRect(x: 0, y: 0, width: w, height: h), format: .L8, colorSpace: nil)
      if withObjects, #available(macOS 14.0, *) {
        let subject = VNGenerateForegroundInstanceMaskRequest()
        let one = VNImageRequestHandler(cgImage: img)
        try one.perform([subject])
        if let obs = subject.results?.first {
          let buf = try obs.generateScaledMaskForImage(forInstances: obs.allInstances, from: one)
          var extra = [UInt8](repeating: 0, count: w * h)
          ctx.render(CIImage(cvPixelBuffer: buf), toBitmap: &extra, rowBytes: w, bounds: CGRect(x: 0, y: 0, width: w, height: h), format: .L8, colorSpace: nil)
          for p in 0..<(w * h) where extra[p] > gray[p] { gray[p] = extra[p] }
        }
      }
      // 白色＋透明度＝遮罩
      var rgba = [UInt8](repeating: 255, count: w * h * 4)
      for p in 0..<(w * h) { rgba[p * 4 + 3] = gray[p] }
      let cs = CGColorSpaceCreateDeviceRGB()
      let out = rgba.withUnsafeMutableBytes { buf -> CGImage? in
        CGContext(data: buf.baseAddress, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: cs, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)?.makeImage()
      }
      let dst = outDir.appendingPathComponent((name as NSString).deletingPathExtension + ".png")
      if let out, let d = CGImageDestinationCreateWithURL(dst as CFURL, UTType.png.identifier as CFString, 1, nil) {
        CGImageDestinationAddImage(d, out, nil)
        CGImageDestinationFinalize(d)
      }
    } catch {
      print("✗ \(name)：\(error.localizedDescription)")
    }
  }
  if i % 100 == 0 { print("去背 \(i + 1)/\(files.count)") }
}
print("去背完成：\(files.count) 格 → \(outDir.path)")
