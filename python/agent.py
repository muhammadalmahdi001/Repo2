"""Laptop agent: takes this account's jobs from the CADbook site and runs them natively."""
import json, os, sys, threading, time, urllib.request
from jobs import Runner
from draw import draw
import freecad

SITE = os.environ.get("CADBOOK_SITE", "https://cadbook.onrender.com").rstrip("/")
KEY = os.environ.get("CADBOOK_KEY", "")
TYPES = ("make", "converge", "draw", "freecad", "report")


def call(path, body=None):
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(f"{SITE}/api/laptop/{path}", data,
                                     {"authorization": f"Laptop {KEY}", "content-type": "application/json"})
    with urllib.request.urlopen(request, timeout=90) as reply:
        return json.load(reply)


def work(runner, job):
    latest = ["Started on your laptop"]
    done = threading.Event()
    feed = []  # parts of a live FreeCAD drawing, as the site's AI finishes them
    picture = {}
    cancelled = threading.Event()

    def report():  # one upload every 2 s, so a chatty solver cannot flood the site
        while not done.wait(2):
            try:
                shot = dict(picture)
                reply = call("update", {"id": job["id"], "progress": latest[0], "have": len(feed), **shot})
                if not reply.get("ok"):
                    cancelled.set()
                feed.extend(reply.get("more") or [])
                if shot and picture.get("image") == shot["image"]:
                    picture.clear()
            except OSError:
                pass

    def note(event):
        if event.get("image"):
            picture.update(image=event["image"], shown=event.get("shown", ""))
            return
        latest[0] = str(event.get("text") or event.get("name") or event.get("line") or event.get("kind"))

    sender = threading.Thread(target=report, daemon=True)
    sender.start()
    try:
        if job["request"].get("type") not in TYPES:
            raise ValueError("Unknown job type")
        if job["request"]["type"] == "report":
            import report_pdf
            latest[0] = "Building the report"
            outcome = {"result": report_pdf.build(job["request"])}
        elif job["request"]["type"] == "freecad":
            outcome = {"result": freecad.draw(job["request"], note, feed=feed, cancelled=cancelled)}
        elif job["request"]["type"] == "draw":
            latest[0] = "Drawing on your laptop"
            outcome = {"result": draw(job["request"].get("script", ""))}
        else:
            outcome = {"result": runner.run(job["request"], note)}
    except Exception as error:
        outcome = {"error": str(error)}
    done.set()
    sender.join()
    for _ in range(5):
        try:
            return call("update", {"id": job["id"], **outcome})
        except OSError as error:
            print("Upload failed, retrying:", error)
            time.sleep(5)


def main():
    if not KEY:
        sys.exit("CADBOOK_KEY is not set. Copy the setup command from the site's laptop page.")
    os.environ.setdefault("OMP_NUM_THREADS", str(os.cpu_count() or 1))
    runner = Runner(seconds=int(os.environ.get("JOB_SECONDS", "900")))
    print("Connected to", SITE, "- keep this window open.")
    while True:
        try:
            job = call("next")["job"]
            if job:
                work(runner, job)
                continue
        except (OSError, ValueError) as error:
            print("Waiting for the site:", error)
        time.sleep(3)


if __name__ == "__main__":
    main()
