"""Local solver service. Listens on this computer only."""
import json, os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import progress
from jobs import Runner
from materials import MATERIALS

RUNNER = Runner(seconds=int(os.environ.get("JOB_SECONDS", "900")))
LARGEST_REQUEST = 50 * 1024 * 1024


class Handler(BaseHTTPRequestHandler):
    def reply(self, status, value):
        body = json.dumps(value).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"ok": True, **progress.environment()})
        if self.path != "/materials":
            return self.reply(404, {"error": "Not found"})
        self.reply(200, MATERIALS)

    def stream(self, body):
        """Answer with one JSON object per line: event lines while it runs, then done or error."""
        self.send_response(200)
        self.send_header("content-type", "application/x-ndjson")
        self.send_header("cache-control", "no-store")
        self.end_headers()

        def write(kind, data):
            self.wfile.write((json.dumps({"type": kind, "data": data}) + "\n").encode())
            self.wfile.flush()

        def relay(event):
            try:
                write("event", event)
            except OSError:
                RUNNER.cancel()  # the browser went away: stop spending the computer's time
                raise

        try:
            write("done", RUNNER.run(body, on_event=relay))
        except OSError:
            RUNNER.cancel()
        except Exception as error:
            try:
                write("error", str(error))
            except OSError:
                pass

    def do_POST(self):
        if self.path not in ("/analyze", "/analyze/stream") or self.headers.get("content-type") != "application/json":
            return self.reply(404, {"error": "Not found"})
        try:
            length = int(self.headers["content-length"])
            if not 0 < length <= LARGEST_REQUEST:
                raise ValueError("The file is too large")
            body = json.loads(self.rfile.read(length))
        except Exception as error:
            return self.reply(400, {"error": str(error)})
        if self.path == "/analyze/stream":
            return self.stream(body)
        try:
            if body.get("type") == "cancel":
                return self.reply(200, {"cancelled": RUNNER.cancel()})
            self.reply(200, RUNNER.run(body))
        except Exception as error:
            self.reply(400, {"error": str(error)})


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
