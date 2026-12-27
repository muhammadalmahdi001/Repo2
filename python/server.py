"""Local solver service. Listens on this computer only."""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
from solve import solve


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        if self.path != "/static" or self.headers.get("content-type") != "application/json":
            return self.reply(404, {"error": "Not found"})
        try:
            b = json.loads(self.rfile.read(int(self.headers["content-length"])))
            args = (b["step"], float(b["size"]), b["fix"], b["load"], [float(v) for v in b["force"]])
            self.reply(200, solve(*args, float(b.get("e", 210000)), float(b.get("nu", 0.3))))
        except Exception as error:
            self.reply(400, {"error": str(error)})


if __name__ == "__main__":
    HTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
