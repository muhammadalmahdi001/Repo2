"""Live progress: line format, the worker pipe, and the CalculiX log."""
import contextlib, io, json, os, stat, sys, tempfile, unittest
import progress
from jobs import Runner

ANNOUNCE = (
    "import json, sys\n"
    "print('@@cadbook ' + json.dumps({'kind': 'stage', 'name': 'mesh'}), flush=True)\n"
    "print('library noise')\n"
    "print('@@cadbook {broken')\n"
    "print('@@cadbook ' + json.dumps({'kind': 'meshed', 'nodes': 7}), flush=True)\n"
    "json.dump({'ok': 42}, open(sys.argv[2], 'w'))\n"
)


class Format(unittest.TestCase):
    def test_round_trip(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            progress.emit("stage", name="mesh", label="Meshing")
        event = progress.parse(out.getvalue())
        self.assertEqual((event["kind"], event["name"]), ("stage", "mesh"))

    def test_noise_is_ignored(self):
        for line in ("hello", "", "@@cadbook {broken", '@@cadbook [1, 2]', '@@cadbook {"x": 1}'):
            self.assertIsNone(progress.parse(line), line)


class Pipe(unittest.TestCase):
    def test_events_arrive_in_order_and_result_is_returned(self):
        seen = []
        runner = Runner([sys.executable, "-c", ANNOUNCE])
        self.assertEqual(runner.run({}, on_event=seen.append), 42)
        self.assertEqual([e["kind"] for e in seen], ["stage", "meshed"])
        self.assertEqual(seen[1]["nodes"], 7)

    def test_a_failing_listener_does_not_break_the_solve(self):
        def broken(event):
            raise RuntimeError("browser closed")

        self.assertEqual(Runner([sys.executable, "-c", ANNOUNCE]).run({}, on_event=broken), 42)

    def test_without_a_listener_nothing_changes(self):
        self.assertEqual(Runner([sys.executable, "-c", ANNOUNCE]).run({}), 42)


@unittest.skipIf(os.name == "nt", "uses a shell script as a stand-in for CalculiX")
class CalculixLog(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.saved = os.environ.get("CCX")

    def tearDown(self):
        if self.saved is None:
            os.environ.pop("CCX", None)
        else:
            os.environ["CCX"] = self.saved

    def fake(self, body):
        path = os.path.join(self.folder.name, "fake_ccx")
        with open(path, "w") as f:
            f.write("#!/bin/sh\n" + body)
        os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)
        os.environ["CCX"] = path

    def run_ccx(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            try:
                result = progress.streaming_ccx("*HEADING\n", self.folder.name)
            except ValueError as error:
                result = error
        events = [progress.parse(line) for line in out.getvalue().splitlines()]
        return result, [e for e in events if e]

    def test_log_lines_are_reported_and_dat_is_returned(self):
        self.fake('echo "increment 1"\necho\necho "iteration 2"\nprintf results > job.dat\n')
        result, events = self.run_ccx()
        self.assertEqual(result, "results")
        self.assertEqual([e["line"] for e in events if e["kind"] == "log"], ["increment 1", "iteration 2"])
        self.assertEqual([e["name"] for e in events if e["kind"] == "stage"], ["solve", "results"])

    def test_failure_shows_the_end_of_the_log(self):
        self.fake('echo "*ERROR in e_c3d: negative jacobian"\nexit 1\n')
        result, _ = self.run_ccx()
        self.assertIsInstance(result, ValueError)
        self.assertIn("negative jacobian", str(result))

    def test_missing_program_is_explained(self):
        os.environ["CCX"] = os.path.join(self.folder.name, "nope")
        result, _ = self.run_ccx()
        self.assertIsInstance(result, ValueError)
        self.assertIn("not found", str(result))


if __name__ == "__main__":
    unittest.main()
