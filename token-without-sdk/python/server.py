"""The smallest token server: POST /token and GET /healthz, on http.server."""

import json
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

from issue import issue

SECRET = os.environ.get("PURPLEUME_API_SECRET", "")
PASSCODE = os.environ.get("ROOM_PASSCODE", "")


class Handler(BaseHTTPRequestHandler):
    def send(self, status, body):
        data = json.dumps(body).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        if self.path.split("?")[0] == "/healthz":
            self.send(200, {"ok": True})
        else:
            self.send(404, {"error": "Not found"})

    def do_POST(self):
        if self.path.split("?")[0] != "/token":
            return self.send(404, {"error": "Not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if length > 4096:
            return self.send(413, {"error": "Too large"})
        body = self.rfile.read(length).decode("utf-8", "replace")
        self.send(*issue(body, SECRET, PASSCODE))


if __name__ == "__main__":
    port = int(os.environ.get("PORT") or 8080)
    print(f"Listening on http://localhost:{port}")
    ThreadingHTTPServer(("", port), Handler).serve_forever()
