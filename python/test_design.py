"""Parts and studies against hand calculations."""
import os, shutil, unittest
import parts
import study
from analysis import analyze


class Numbers(unittest.TestCase):
    def test_richardson_recovers_limit(self):
        self.assertAlmostEqual(study.extrapolate([4, 2, 1], [6.0, 8.0, 9.0]), 10.0)

    def test_diverging_has_no_estimate(self):
        self.assertIsNone(study.extrapolate([4, 2, 1], [1.0, 2.0, 4.0]))

    def test_bisection(self):
        value, _ = study.smallest(lambda x: {"ok": x >= 7.3}, 1, 20, tolerance=0.001)
        self.assertAlmostEqual(value, 7.3, delta=0.02)

    def test_impossible_size(self):
        with self.assertRaises(ValueError):
            study.smallest(lambda x: {"ok": False}, 1, 2)

    def test_bad_dimensions(self):
        with self.assertRaises(ValueError):
            parts.tube(outer=10, inner=12)


@unittest.skipUnless(os.environ.get("CCX") or shutil.which("ccx"), "CalculiX not found")
class AgainstTheory(unittest.TestCase):
    def test_stress_at_a_hole(self):
        """Heywood: Kt = 2 + (1 - d/W)^3 on the net section. A 2 mm mesh reads about 9% low."""
        step = parts.plate(120, 40, 4, 10)
        out = analyze(study.request_for(step, ["x-min"], ["x-max"], 1.4, pressure=-50))
        expected = (2 + 0.75**3) * 50 / 0.75
        self.assertLess(abs(out["maxVonMises"] / expected - 1), 0.08, out["maxVonMises"])

    def test_bar_height_for_deflection(self):
        """h = (4 P L^3 / (E b d))^(1/3)."""
        found = study.size_part(
            parts.bar, "height", 4, 30, ["x-min"], ["x-max"], {"force": [0, 0, -100]},
            safety=1, deflection=1.0, mesh=5,
        )
        expected = (4 * 100 * 200**3 / (210000 * 10 * 1.0)) ** (1 / 3)
        self.assertLess(abs(found["height"] / expected - 1), 0.03, found)

    def test_every_part_solves(self):
        for name, make in parts.PARTS.items():
            with self.subTest(name):
                request = study.request_for(make(), ["x-min"], ["x-max"], force=[0, 0, -50])
                self.assertGreater(analyze(request)["maxDisplacement"], 0)


if __name__ == "__main__":
    unittest.main()
