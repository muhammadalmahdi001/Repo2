"""Torque loading against torsion theory for a round tube."""
import math, os, shutil, unittest
import strength
import traction
from parts import tube

L, RO, RI, T = 100.0, 10.0, 5.0, 50000.0
G = 210000.0 / 2.6
J = math.pi * (RO**4 - RI**4) / 2

SQUARE = {1: (0, 0, 0), 2: (0, 2, 0), 3: (0, 2, 2), 4: (0, 0, 2)}
MIDS = {5: (0, 1, 0), 6: (0, 2, 1), 7: (0, 1, 1), 8: (0, 1, 2), 9: (0, 0, 1)}
NODES = {**SQUARE, **MIDS}
TRIS = [[1, 2, 3, 5, 6, 7], [1, 3, 4, 7, 8, 9]]


class Integration(unittest.TestCase):
    def test_area_and_centre(self):
        centre, area = traction.centroid(NODES, TRIS)
        self.assertAlmostEqual(area, 4)
        for got, want in zip(centre, (0, 1, 1)):
            self.assertAlmostEqual(got, want)

    def test_torque_resultants(self):
        forces = traction.torque(NODES, TRIS, "x", 120)
        for i in range(3):
            self.assertAlmostEqual(sum(f[i] for f in forces.values()), 0)
        moment = traction.moment_about(NODES, forces, (0, 1, 1))
        self.assertAlmostEqual(moment[0], 120)


@unittest.skipUnless(os.environ.get("CCX") or shutil.which("ccx"), "CalculiX not found")
class Torsion(unittest.TestCase):
    def test_tube_twist_and_stress(self):
        out = strength.run(tube(L, 2 * RO, 2 * RI), {
            "size": 4,
            "supports": [{"faces": ["x-min"]}],
            "torque": {"faces": ["x-max"], "axis": "x", "value": T},
            "probes": [[L / 2, 0, RO]],
        })
        self.assertAlmostEqual(out["maxDisplacement"], T * L / (G * J) * RO, delta=T * L / (G * J) * RO * 0.02)
        shear = math.sqrt(3) * T * RO / J  # von Mises of pure shear
        self.assertAlmostEqual(out["probes"][0]["vonMises"], shear, delta=shear * 0.05)
        self.assertLess(out["imbalance"], 1e-4)


if __name__ == "__main__":
    unittest.main()
