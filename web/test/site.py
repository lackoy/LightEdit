# site.py <port>: serves site/ with the headers of vercel.json. /pick is the page with
# stub.js in front, which stands in for the file pickers of Chrome.
import http.server, json, os, sys
root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../..")
headers = json.load(open(root + "/web/vercel.json"))["headers"][0]["headers"]

class Site(http.server.SimpleHTTPRequestHandler):
    def __init__(self, *a): super().__init__(*a, directory=root + "/site")
    def log_message(self, *a): pass
    def end_headers(self):
        for h in headers: self.send_header(h["key"], h["value"])
        super().end_headers()
    def do_GET(self):
        path = self.path.split("?")[0]
        if path == "/engine.wasm" and "fail=1" in self.headers.get("Cookie", ""): # as if the network was gone, once
            self.send_response(503); self.send_header("Set-Cookie", "fail=0"); self.send_header("Content-Length", "0"); return self.end_headers()
        if path == "/pick":
            page = open(root + "/site/index.html").read().replace('<script src="app.js">', '<script src="stub.js"></script><script src="app.js">')
            return self.send(page, "text/html; charset=utf-8", "fail=1")
        if path == "/stub.js": return self.send(open(root + "/web/test/stub.js").read(), "text/javascript")
        super().do_GET()
    def send(self, text, kind, cookie=None):
        self.send_response(200); self.send_header("Content-Type", kind)
        if cookie: self.send_header("Set-Cookie", cookie)
        self.end_headers(); self.wfile.write(text.encode())

http.server.ThreadingHTTPServer(("127.0.0.1", int(sys.argv[1])), Site).serve_forever()
