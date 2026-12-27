"""Surface stress from the main solver against beam theory."""
import os, shutil, unittest
import analysis
import study
from parts import bar


@unittest.skipUnless(os.environ.get("CCX") or shutil.which("ccx"), "CalculiX not found")
class Cantilever(unittest.TestCase):
    def test_midspan_surface_stress_on_a_coarse_mesh(self):
        request = study.request_for(bar(200, 10, 10), ["x-min"], ["x-max"], 10, force=[0, 0, -100])
        skin = analysis.analyze(request)["surface"]
        top = [
            value
            for point, value in zip(skin["points"], skin["stress"])
            if abs(point[0] - 100) < 5 and abs(point[2] - 10) < 1e-6
        ]
        self.assertTrue(top)
        theory = 100 * 100 * 5 / (10**4 / 12)  # M y / I
        for value in top:
            self.assertAlmostEqual(value, theory, delta=theory * 0.03)


if __name__ == "__main__":
    unittest.main()
