import Foundation
import CoreText
import CoreGraphics
import ImageIO
let a = CommandLine.arguments            // txt, cover, out
let W: CGFloat = 420, H: CGFloat = 595, mx: CGFloat = 48, mt: CGFloat = 56, mb: CGFloat = 60
var box = CGRect(x: 0, y: 0, width: W, height: H)
let ctx = CGContext(URL(fileURLWithPath: a[3]) as CFURL, mediaBox: &box, [kCGPDFContextTitle: "Dom Casmurro", kCGPDFContextAuthor: "Machado de Assis"] as CFDictionary)!
func font(_ n: String, _ s: CGFloat) -> CTFont { CTFontCreateWithName(n as CFString, s, nil) }
let body = font("Georgia", 10.5), bold = font("Georgia-Bold", 12), small = font("Georgia", 8.5), italic = font("Georgia-Italic", 11)
func pstyle(_ align: CTTextAlignment, indent: CGFloat, before: CGFloat, after: CGFloat) -> CTParagraphStyle {
    var al = align, ind = indent, b = before, af = after, lh: CGFloat = 1.3
    let s = [CTParagraphStyleSetting(spec: .alignment, valueSize: MemoryLayout<CTTextAlignment>.size, value: &al),
             CTParagraphStyleSetting(spec: .firstLineHeadIndent, valueSize: 8, value: &ind),
             CTParagraphStyleSetting(spec: .paragraphSpacingBefore, valueSize: 8, value: &b),
             CTParagraphStyleSetting(spec: .paragraphSpacing, valueSize: 8, value: &af),
             CTParagraphStyleSetting(spec: .lineHeightMultiple, valueSize: 8, value: &lh)]
    return CTParagraphStyleCreate(s, s.count)
}
let pBody = pstyle(.justified, indent: 16, before: 0, after: 2), pHead = pstyle(.center, indent: 0, before: 30, after: 4), pTitle = pstyle(.center, indent: 0, before: 0, after: 24)
func add(_ m: NSMutableAttributedString, _ t: String, _ f: CTFont, _ p: CTParagraphStyle) {
    m.append(NSAttributedString(string: t + "\n", attributes: [NSAttributedString.Key(kCTFontAttributeName as String): f, NSAttributedString.Key(kCTParagraphStyleAttributeName as String): p, NSAttributedString.Key("NSLanguage"): "pt", NSAttributedString.Key(kCTForegroundColorAttributeName as String): CGColor(gray: 0.08, alpha: 1)]))
}
var pageNo = 0
func newPage() { ctx.beginPDFPage(nil); pageNo += 1 }
func endPage(_ num: Bool) {
    if num { let l = CTLineCreateWithAttributedString(NSAttributedString(string: "\(pageNo)", attributes: [NSAttributedString.Key(kCTFontAttributeName as String): small]))
        let w = CTLineGetTypographicBounds(l, nil, nil, nil); ctx.textPosition = CGPoint(x: (W - CGFloat(w)) / 2, y: 30); CTLineDraw(l, ctx) }
    ctx.endPDFPage()
}
func flow(_ s: NSAttributedString) {
    let fs = CTFramesetterCreateWithAttributedString(s); var pos = 0
    var pages: [Int] = Array(repeating: 0, count: paraStarts.count); var pi = 0
    while pos < s.length {
        newPage()
        let path = CGPath(rect: CGRect(x: mx, y: mb, width: W - 2 * mx, height: H - mt - mb), transform: nil)
        let fr = CTFramesetterCreateFrame(fs, CFRange(location: pos, length: 0), path, nil)
        CTFrameDraw(fr, ctx); let n = CTFrameGetVisibleStringRange(fr).length
        while pi < paraStarts.count && paraStarts[pi] < pos + max(n, 1) { pages[pi] = pageNo; pi += 1 }
        endPage(true); if n == 0 { break }; pos += n
    }
    map.append(pages)
}
// cover
if let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: a[2]) as CFURL, nil), let img = CGImageSourceCreateImageAtIndex(src, 0, nil) {
    newPage(); let s = min(W / CGFloat(img.width), H / CGFloat(img.height)); let w = CGFloat(img.width) * s, h = CGFloat(img.height) * s
    ctx.draw(img, in: CGRect(x: (W - w) / 2, y: (H - h) / 2, width: w, height: h)); endPage(false)
}
// title page
let tp = NSMutableAttributedString(); add(tp, "\n\n\n\n\nDOM CASMURRO", font("Georgia-Bold", 24), pTitle); add(tp, "Machado de Assis", italic, pTitle)
newPage(); CTFrameDraw(CTFramesetterCreateFrame(CTFramesetterCreateWithAttributedString(tp), CFRange(), CGPath(rect: CGRect(x: mx, y: mb, width: W - 2 * mx, height: H - mt - mb), transform: nil), nil), ctx); endPage(false)
// chapters
var cur: NSMutableAttributedString? = nil; var chapters = 0
var paraStarts: [Int] = []
var map: [[Int]] = []  // per chapter: page of each paragraph (index 0 = heading)
for line in try! String(contentsOfFile: a[1], encoding: .utf8).split(separator: "\n") {
    let kind = line.prefix(1); var t = String(line.dropFirst(2)).replacingOccurrences(of: "--", with: "—")
    if kind == "H" {
        if let c = cur { flow(c) }; cur = NSMutableAttributedString(); chapters += 1; paraStarts = [0]
        let parts = t.components(separatedBy: "/").map { $0.trimmingCharacters(in: .whitespaces) }
        add(cur!, parts[0], bold, pHead); if parts.count > 1 { add(cur!, parts[1...].joined(separator: " / "), italic, pTitle) }
    } else if let c = cur { t = t.trimmingCharacters(in: .whitespaces); paraStarts.append(c.length); add(c, t, body, pBody) }
}
if let c = cur { flow(c) }
ctx.closePDF(); print("chapters \(chapters), pages \(pageNo)")
let js = try! JSONSerialization.data(withJSONObject: map)
try! js.write(to: URL(fileURLWithPath: a[4]))
