// macOS Vision OCR 助手：读取 PNG 路径，输出识别文本（UTF-8）
// 用法: swift vision_ocr.swift <image.png> [lang]
import Foundation
import Vision
import AppKit

let args = CommandLine.arguments
guard args.count >= 2 else {
    FileHandle.standardError.write("用法: vision_ocr <image.png>\n".data(using: .utf8)!)
    exit(2)
}

let path = args[1]
guard let image = NSImage(contentsOfFile: path),
      let tiff = image.tiffRepresentation,
      let rep = NSBitmapImageRep(data: tiff),
      let cgImage = rep.cgImage else {
    FileHandle.standardError.write("无法读取图片: \(path)\n".data(using: .utf8)!)
    exit(3)
}

let request = VNRecognizeTextRequest { request, error in
    if let error = error {
        FileHandle.standardError.write("识别失败: \(error)\n".data(using: .utf8)!)
        exit(4)
    }
    guard let observations = request.results as? [VNRecognizedTextObservation] else {
        print("")
        exit(0)
    }
    // 按版面顺序拼接：Vision 返回顺序已基本从上到下、从左到右
    let lines = observations.compactMap { $0.topCandidates(1).first?.string }
    print(lines.joined(separator: "\n"))
}

request.recognitionLevel = .accurate
request.recognitionLanguages = ["zh-Hans", "en-US"]
request.usesLanguageCorrection = true

let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
do {
    try handler.perform([request])
} catch {
    FileHandle.standardError.write("执行失败: \(error)\n".data(using: .utf8)!)
    exit(5)
}
