"""Local solver service. Listens on this computer only."""
import json
from http.server import BaseHTTPRequestHandler, HTTPServer
import buckling
import thermal
import webtools
from analysis import analyze
from materials import MATERIALS


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path != "/materials":
            return self.reply(404, {"error": "Not found"})
        self.reply(200, MATERIALS)

    def do_POST(self):
        if self.path != "/analyze" or self.headers.get("content-type") != "application/json":
            return self.reply(404, {"error": "Not found"})
        try:
            body = json.loads(self.rfile.read(int(self.headers["content-length"])))
            solvers = {"thermal": thermal.run, "buckling": buckling.run, **webtools.HANDLERS}
            self.reply(200, solvers.get(body.get("type"), analyze)(body))
        except Exception as error:
            self.reply(400, {"error": str(error)})


if __name__ == "__main__":
    HTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
