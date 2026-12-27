"""Command line, export and thermal expansion checks."""
import contextlib, io, json, os, shutil, tempfile, unittest
import cli
from test_solvers import B, E, L, bar_step

ALPHA, RISE = 12e-6, 50


@unittest.skipUnless(os.environ.get("CCX") or shutil.which("ccx"), "CalculiX not found")
class CommandLine(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.folder = tempfile.TemporaryDirectory()
        cls.step = os.path.join(cls.folder.name, "bar.step")
        with open(cls.step, "w") as f:
            f.write(bar_step())

    @classmethod
    def tearDownClass(cls):
        cls.folder.cleanup()

    def run_cli(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = cli.main([args[0], self.step, *args[1:]])
        return code, json.loads(out.getvalue()) if code == 0 else err.getvalue()

    def test_lists_six_faces(self):
        code, faces = self.run_cli("faces")
        self.assertEqual((code, len(faces)), (0, 6))

    def test_free_expansion(self):
        code, out = self.run_cli("expansion", "--fix", "x-min", "--temperature", "70", "--size", "5")
        self.assertEqual(code, 0)
        self.assertAlmostEqual(out["maxDisplacement"], ALPHA * RISE * L, delta=0.003)

    def test_held_bar_stress(self):
        code, out = self.run_cli(
            "expansion", "--fix", "x-min", "x-max", "--temperature", "70", "--size", str(B / 2)
        )
        self.assertEqual(code, 0)
        self.assertAlmostEqual(out["typicalVonMises"], E * ALPHA * RISE, delta=4)

    def test_exports(self):
        vtk = os.path.join(self.folder.name, "out.vtk")
        table = os.path.join(self.folder.name, "out.csv")
        code, _ = self.run_cli(
            "static", "--fix", "x-min", "--load", "x-max", "--force", "0", "0", "-100",
            "--vtk", vtk, "--csv", table,
        )
        self.assertEqual(code, 0)
        with open(vtk) as f:
            self.assertIn("SCALARS von_mises", f.read())
        with open(table) as f:
            self.assertGreater(len(f.readlines()), 10)

    def test_bad_face_is_reported(self):
        code, message = self.run_cli("static", "--fix", "left")
        self.assertEqual(code, 1)
        self.assertIn("Bad face", message)


if __name__ == "__main__":
    unittest.main()
