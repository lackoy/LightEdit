// swift icon/make.swift   turns icon.svg into icon.icns
import AppKit
let dir = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
let svg = NSImage(contentsOf: dir.appendingPathComponent("icon.svg"))!
let set = FileManager.default.temporaryDirectory.appendingPathComponent("LightEdit.iconset")
try? FileManager.default.removeItem(at: set)
try FileManager.default.createDirectory(at: set, withIntermediateDirectories: true)
// macOS puts a grey plate behind the 16 and 32 point versions, so it scales the others down itself.
for size in [128, 256, 512] {
  for scale in [1, 2] {
    let px = size * scale
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    svg.draw(in: NSRect(x: 0, y: 0, width: px, height: px))
    NSGraphicsContext.current?.flushGraphics()
    try rep.representation(using: .png, properties: [:])!.write(to: set.appendingPathComponent("icon_\(size)x\(size)\(scale == 2 ? "@2x" : "").png"))
  }
}
let tool = try Process.run(URL(fileURLWithPath: "/usr/bin/iconutil"), arguments: ["-c", "icns", "-o", dir.appendingPathComponent("icon.icns").path, set.path])
tool.waitUntilExit()
