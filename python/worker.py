"""Run one solve in its own process: python worker.py request.json reply.json"""
import json, sys
import buckling
import progress
import thermal
import webtools
from analysis import analyze

SOLVERS = {"thermal": thermal.run, "buckling": buckling.run, **webtools.HANDLERS}


def main(request_path, reply_path):
    try:
        progress.install()
        with open(request_path) as f:
            request = json.load(f)
        progress.emit("stage", name="start", label="Reading the request")
        reply = {"ok": SOLVERS.get(request.get("type"), analyze)(request)}
    except Exception as error:
        reply = {"error": str(error)}
    with open(reply_path, "w") as f:
        json.dump(reply, f)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
