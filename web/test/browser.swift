// browser <url> <script>: runs a script in the page in a hidden WebKit window.
// The script posts {log: text}, and {end: failures} when it is done.
import WebKit

final class Page: NSObject, WKNavigationDelegate, WKScriptMessageHandler {
  func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
    w.evaluateJavaScript(try! String(contentsOfFile: CommandLine.arguments[2], encoding: .utf8) + "\n;0") { _, e in
      if let e { print("script error:", e); exit(1) }
    }
  }
  func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
    let b = m.body as! [String: Any]
    if let l = b["log"] { print(l) }
    if let n = b["end"] as? Int { exit(n == 0 ? 0 : 1) }
  }
}
setvbuf(stdout, nil, _IONBF, 0)
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let page = Page(), config = WKWebViewConfiguration()
// The web version is tested with the private file system of the browser, which has to be stored.
if ProcessInfo.processInfo.environment["STORE"] == nil { config.websiteDataStore = .nonPersistent() }
config.userContentController.add(page, name: "m")
let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 760, height: 900), configuration: config)
view.navigationDelegate = page
let window = NSWindow(contentRect: view.frame, styleMask: [.borderless], backing: .buffered, defer: false)
window.contentView = view
window.level = NSWindow.Level(rawValue: -2147483000)
window.ignoresMouseEvents = true
window.alphaValue = 0.01
window.orderBack(nil)
// A hidden window must not slow the timers of the page down.
let awake = ProcessInfo.processInfo.beginActivity(options: [.userInitiated, .latencyCritical], reason: "page tests")
let detect = NSSelectorFromString("_setWindowOcclusionDetectionEnabled:")
if view.responds(to: detect) {
  typealias Set = @convention(c) (AnyObject, Selector, Bool) -> Void
  unsafeBitCast(view.method(for: detect), to: Set.self)(view, detect, false)
}
view.load(URLRequest(url: URL(string: CommandLine.arguments[1])!))
DispatchQueue.main.asyncAfter(deadline: .now() + 75) { print("timeout"); exit(1) }
app.run()
