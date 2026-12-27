"""Queue, cancel and time limit, using small stand-in workers."""
import sys, threading, time, unittest
from jobs import WORKER, Runner

ECHO = "import json,sys; json.dump({'ok': json.load(open(sys.argv[1]))}, open(sys.argv[2], 'w'))"
SLEEP = "import time; time.sleep(30)"


def stand_in(code, **options):
    return Runner([sys.executable, "-c", code], **options)


class Jobs(unittest.TestCase):
    def test_returns_the_result(self):
        self.assertEqual(stand_in(ECHO).run({"a": 1}), {"a": 1})

    def test_reports_solver_errors(self):
        with self.assertRaisesRegex(ValueError, "Mesh size"):
            Runner(WORKER).run({"step": "", "size": 0, "fix": [], "force": [0, 0, 1], "load": [1]})

    def test_crash_is_explained(self):
        with self.assertRaisesRegex(ValueError, "unexpectedly"):
            stand_in("pass").run({})

    def test_time_limit(self):
        with self.assertRaisesRegex(ValueError, "Stopped after"):
            stand_in(SLEEP, seconds=1).run({})

    def test_cancel_and_full_queue(self):
        runner, errors = stand_in(SLEEP, places=2), []

        def job():
            try:
                runner.run({})
            except ValueError as error:
                errors.append(str(error))

        threads = [threading.Thread(target=job) for _ in range(2)]
        for thread in threads:
            thread.start()
        deadline = time.time() + 10
        while (runner.jobs < 2 or not runner.process) and time.time() < deadline:
            time.sleep(0.02)
        with self.assertRaisesRegex(ValueError, "busy"):
            runner.run({})
        self.assertEqual(runner.cancel(), 2)
        for thread in threads:
            thread.join(timeout=10)
        self.assertEqual(errors, ["Cancelled", "Cancelled"])
        self.assertEqual(runner.jobs, 0)


if __name__ == "__main__":
    unittest.main()
