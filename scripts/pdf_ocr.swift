// PDF → 图片 → macOS Vision OCR  单进程批处理助手
// 用法: pdf_ocr <pdf路径> <dpi> [页码列表 如 1,3,5-9]
// 输出: JSON 数组 [{"page":1,"text":"...","blocks":N}]
import Foundation
import PDFKit
import Vision
import AppKit

let args = CommandLine.arguments
guard args.count >= 2 else {
    FileHandle.standardError.write("用法: pdf_ocr <pdf> <dpi> [pages]\n".data(using: .utf8)!)
    exit(2)
}
let pdfPath = args[1]
let dpi = args.count > 2 ? (Double(args[2]) ?? 200) : 200

var wantPages: [Int] = []
if args.count > 3 {
    for part in args[3].split(separator: ",") {
        let s = String(part)
        if s.contains("-") {
            let p = s.split(separator: "-").compactMap { Int($0) }
            if p.count == 2 { wantPages += Array(p[0]...p[1]) }
        } else if let n = Int(s) {
            wantPages.append(n)
        }
    }
}

guard let doc = PDFDocument(url: URL(fileURLWithPath: pdfPath)) else {
    FileHandle.standardError.write("无法打开 PDF: \(pdfPath)\n".data(using: .utf8)!)
    exit(3)
}

let scale = CGFloat(dpi / 72.0)
var results: [[String: Any]] = []

for idx in 0..<doc.pageCount {
    let pageNo = idx + 1
    if !wantPages.isEmpty && !wantPages.contains(pageNo) { continue }
    guard let page = doc.page(at: idx) else { continue }

    let bounds = page.bounds(for: .mediaBox)
    let w = Int(bounds.width * scale)
    let h = Int(bounds.height * scale)
    guard w > 0, h > 0, let ctx = CGContext(
        data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpaceCreateDeviceRGB(),
        bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue
    ) else { continue }

    ctx.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1))
    ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.scaleBy(x: scale, y: scale)
    ctx.translateBy(x: -bounds.origin.x, y: -bounds.origin.y)
    page.draw(with: .mediaBox, to: ctx)

    guard let cgImage = ctx.makeImage() else { continue }

    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["zh-Hans", "en-US"]
    request.usesLanguageCorrection = true

    let handler = VNImageRequestHandler(cgImage: cgImage, options: [:])
    do {
        try handler.perform([request])
        let obs = (request.results as? [VNRecognizedTextObservation]) ?? []
        // 按视觉阅读顺序：Vision 已按上→下、左→右排序，这里再按 y 坐标稳定排序
        let sorted = obs.sorted { a, b in
            if abs(a.boundingBox.midY - b.boundingBox.midY) > 0.006 {
                return a.boundingBox.midY > b.boundingBox.midY
            }
            return a.boundingBox.minX < b.boundingBox.minX
        }
        let lines = sorted.compactMap { $0.topCandidates(1).first?.string }
        results.append(["page": pageNo, "text": lines.joined(separator: "\n"), "blocks": lines.count])
    } catch {
        results.append(["page": pageNo, "text": "", "blocks": 0])
    }
}

let data = try! JSONSerialization.data(withJSONObject: results, options: [.prettyPrinted])
FileHandle.standardOutput.write(data)
