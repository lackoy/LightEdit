// swift icon/small.swift   turns icon.icns into small.icns, the one in the app.
// The 512 px picture is stored as JPEG 2000 and the 1024 px one is left out: they made up
// 90 percent of the file. The sizes that the Dock and Finder show most stay as they are.
import AppKit
let dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let whole = try Data(contentsOf: dir.appendingPathComponent("icon.icns"))
func number(_ at: Int) -> Int { whole[at..<at + 4].reduce(0) { $0 << 8 | Int($1) } }
func big(_ n: Int) -> Data { withUnsafeBytes(of: UInt32(n).bigEndian) { Data($0) } }
var parts = Data(), at = 8
while at < whole.count {
  let kind = String(decoding: whole[at..<at + 4], as: UTF8.self), size = number(at + 4)
  var picture = whole.subdata(in: at + 8..<at + size)
  if kind == "ic09" {
    let small = NSMutableData()
    let to = CGImageDestinationCreateWithData(small, "public.jpeg-2000" as CFString, 1, nil)!
    CGImageDestinationAddImage(to, NSBitmapImageRep(data: picture)!.cgImage!, [kCGImageDestinationLossyCompressionQuality: 0.3] as CFDictionary)
    guard CGImageDestinationFinalize(to) else { fatalError("no JPEG 2000") }
    picture = small as Data
  }
  if ["ic07", "ic08", "ic09"].contains(kind) { parts += Data(kind.utf8) + big(picture.count + 8) + picture }
  at += size
}
try (Data("icns".utf8) + big(parts.count + 8) + parts).write(to: dir.appendingPathComponent("small.icns"))
