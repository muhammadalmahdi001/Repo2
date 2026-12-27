"""One solve at a time, each in a separate process that can be stopped."""
import json, os, signal, subprocess, sys, tempfile, threading
import progress

WORKER = [sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "worker.py")]


def kill_tree(process):
    """Stop the worker and the CalculiX program it started."""
    if os.name == "nt":
        subprocess.run(["taskkill", "/F", "/T", "/PID", str(process.pid)], capture_output=True)
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def pump(stream, on_event):
    """Hand the worker's progress lines to on_event. Everything else it prints is dropped."""
    for line in stream:
        event = progress.parse(line)
        if event is None:
            continue
        try:
            on_event(event)
        except Exception:
            pass  # a closed browser tab must not break the solve


class Runner:
    def __init__(self, command=None, seconds=900, places=5):
        self.command = command or WORKER
        self.seconds = seconds
        self.places = places
        self.turn = threading.Lock()
        self.guard = threading.Lock()
        self.process = None
        self.jobs = 0  # running plus waiting
        self.generation = 0  # goes up on every cancel

    def cancel(self):
        """Stop the running job and drop the waiting ones. Returns how many there were."""
        with self.guard:
            self.generation += 1
            if self.process:
                kill_tree(self.process)
            return self.jobs

    def run(self, request, on_event=None):
        """Solve. With on_event, progress events (stage, meshed, log, queued) arrive while it runs."""
        with self.guard:
            if self.jobs >= self.places:
                raise ValueError("The solver is busy. Wait, or press Cancel.")
            self.jobs += 1
            mine = self.generation
            ahead = self.jobs - 1
        try:
            if ahead and on_event:
                on_event({"kind": "queued", "ahead": ahead})
            with self.turn:
                return self.solve(request, mine, on_event)
        finally:
            with self.guard:
                self.jobs -= 1

    def solve(self, request, mine, on_event=None):
        with tempfile.TemporaryDirectory() as folder:
            source, target = os.path.join(folder, "in.json"), os.path.join(folder, "out.json")
            with open(source, "w") as f:
                json.dump(request, f)
            piped = on_event is not None
            with self.guard:
                if mine != self.generation:
                    raise ValueError("Cancelled")
                # The worker's scratch folders go inside this one, so stopped jobs leave nothing.
                scratch = {**os.environ, "TMPDIR": folder, "TEMP": folder, "TMP": folder}
                options = {"stdout": subprocess.PIPE, "stderr": subprocess.STDOUT, "text": True, "errors": "replace"} if piped else {}
                self.process = subprocess.Popen(
                    [*self.command, source, target], env=scratch, start_new_session=os.name != "nt", **options
                )
            process = self.process
            reader = None
            if piped:
                reader = threading.Thread(target=pump, args=(process.stdout, on_event), daemon=True)
                reader.start()
            try:
                process.wait(timeout=self.seconds)
            except subprocess.TimeoutExpired:
                kill_tree(process)
                process.wait()
                raise ValueError(f"Stopped after {self.seconds} s. Try a larger mesh size.")
            finally:
                with self.guard:
                    self.process = None
                if reader:
                    reader.join(timeout=5)
            if mine != self.generation:
                raise ValueError("Cancelled")
            if not os.path.exists(target):
                raise ValueError("The solver stopped unexpectedly. It may have run out of memory.")
            with open(target) as f:
                reply = json.load(f)
        if "error" in reply:
            raise ValueError(reply["error"])
        return reply["ok"]
