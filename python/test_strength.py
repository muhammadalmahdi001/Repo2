"""Strength check against exact bar theory and hand calculations."""
import math, os, shutil, unittest
import fatigue
import strength
import stress
from parts import bar

L, B, E, NU = 100.0, 10.0, 210000.0, 0.3
ROLLERS = [{"faces": [f"{a}-min"], "directions": a} for a in "xyz"]


class Stress(unittest.TestCase):
    def test_principal_of_pure_shear(self):
        for got, want in zip(stress.principal((0, 0, 0, 50, 0, 0)), (50, 0, -50)):
            self.assertAlmostEqual(got, want)
        self.assertAlmostEqual(stress.tresca((0, 0, 0, 50, 0, 0)), 100)
        self.assertAlmostEqual(stress.von_mises((0, 0, 0, 50, 0, 0)), 50 * math.sqrt(3))

    def test_hydrostatic_has_no_shear(self):
        self.assertEqual(stress.principal((7, 7, 7, 0, 0, 0)), (7, 7, 7))


class Extrapolation(unittest.TestCase):
    def test_linear_field_is_recovered_at_the_corners(self):
        corners = [10.0, 40.0, -20.0, 5.0]
        total = sum(corners)
        samples = [[stress.FAR * total + (stress.NEAR - stress.FAR) * v] * 6 for v in corners]
        for got, want in zip(stress.at_corners(samples), corners):
            self.assertAlmostEqual(got[0], want)


class Fatigue(unittest.TestCase):
    def test_goodman_hand_calculation(self):
        factors = fatigue.safety(50, 100, 200, 400, 300)
        self.assertAlmostEqual(factors["goodman"], 1 / (0.25 + 0.25))
        self.assertAlmostEqual(factors["soderberg"], 1 / (0.25 + 1 / 3))
        n = factors["gerber"]  # Gerber: n a + (n m)^2 = 1
        self.assertAlmostEqual(n * 0.25 + (n * 0.25) ** 2, 1)

    def test_life_meets_both_ends_of_the_line(self):
        self.assertIsNone(fatigue.life(199, 0, 200, 400))
        self.assertAlmostEqual(fatigue.life(200.0001, 0, 200, 400) / 1e6, 1, places=3)
        self.assertAlmostEqual(fatigue.life(359.999, 0, 200, 400) / 1e3, 1, places=3)

    def test_only_steels(self):
        with self.assertRaisesRegex(ValueError, "only for steels"):
            fatigue.endurance("al6061")


class Supports(unittest.TestCase):
    def test_free_direction_is_rejected(self):
        with self.assertRaisesRegex(ValueError, "along z"):
            strength.check_supports([{"faces": ["x-min"], "directions": "xy"}])


@unittest.skipUnless(os.environ.get("CCX") or shutil.which("ccx"), "CalculiX not found")
class Solved(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.step = bar(L, B, B)

    def run_job(self, **extra):
        return strength.run(self.step, {"size": 5, "supports": ROLLERS, **extra})

    def test_uniaxial_tension_is_exact(self):
        out = self.run_job(load=["x-max"], force=[1000, 0, 0])
        sigma = 1000 / (B * B)
        for key in ("maxVonMises", "maxTresca", "maxPrincipal"):
            self.assertAlmostEqual(out[key], sigma, delta=sigma * 1e-3)
        side = NU * sigma / E * B
        self.assertAlmostEqual(out["maxDisplacement"], math.hypot(sigma / E * L, side, side), delta=1e-7)
        self.assertAlmostEqual(out["reaction"][0], -1000, delta=0.1)
        self.assertLess(out["imbalance"], 1e-4)

    def test_pressure_balances(self):
        out = self.run_job(load=["x-max"], pressure=5)
        self.assertAlmostEqual(out["applied"][0], -5 * B * B, delta=1e-6)
        self.assertLess(out["imbalance"], 1e-4)

    def test_self_weight_reaction(self):
        out = self.run_job(gravity=True)
        self.assertAlmostEqual(out["reaction"][2], 7.85e-9 * 9810 * L * B * B, delta=1e-4)

    def test_load_on_a_supported_face(self):
        clamp = [{"faces": ["x-min"]}, {"faces": ["x-max"]}]
        out = self.run_job(supports=clamp, gravity=True)
        self.assertLess(out["imbalance"], 1e-4)

    def test_fully_reversed_fatigue(self):
        out = self.run_job(load=["x-max"], force=[1000, 0, 0], fatigue={"ratio": -1})
        limit = fatigue.endurance("s235")
        self.assertAlmostEqual(out["fatigue"]["goodman"], limit / 10, delta=limit / 10 * 2e-3)
        self.assertIsNone(out["fatigue"]["cycles"])


if __name__ == "__main__":
    unittest.main()
