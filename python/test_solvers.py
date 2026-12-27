"""Solvers against beam and bar theory. Run: python -m unittest discover -s python"""
import math, os, shutil, tempfile, unittest
import gmsh
import buckling
import thermal
from analysis import analyze

L, B = 200.0, 10.0  # square bar along X, mm
E, NU, RHO = 210000.0, 0.3, 7.85e-9
I, A = B**4 / 12, B * B


def bar_step():
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "bar.step")
        gmsh.initialize(interruptible=False)
        try:
            gmsh.option.setNumber("General.Terminal", 0)
            gmsh.model.occ.addBox(0, 0, 0, L, B, B)
            gmsh.model.occ.synchronize()
            gmsh.write(path)
        finally:
            gmsh.finalize()
        with open(path) as f:
            return f.read()


@unittest.skipUnless(os.environ.get("CCX") or shutil.which("ccx"), "CalculiX not found")
class Solvers(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.step = bar_step()
        view = analyze({"type": "faces", "step": cls.step})

        def end(x):
            for tri, face in zip(view["triangles"], view["faceOf"]):
                if all(abs(view["points"][n][0] - x) < 1e-6 for n in tri):
                    return face

        cls.root, cls.tip = end(0), end(L)

    def request(self, **extra):
        base = {"step": self.step, "size": 5, "fix": [self.root], "load": [self.tip], "force": [0, 0, 0]}
        return {**base, **extra}

    def close(self, got, expected, percent):
        self.assertLess(abs(got / expected - 1) * 100, percent, f"got {got}, expected {expected}")

    def test_cantilever_tip_deflection(self):
        out = analyze(self.request(force=[0, 0, -100]))
        shear = 100 * L / (5 / 6 * E / (2 * (1 + NU)) * A)
        self.close(out["maxDisplacement"], 100 * L**3 / (3 * E * I) + shear, 2)

    def test_self_weight_deflection(self):
        out = analyze(self.request(gravity=True, load=[]))
        q = RHO * 9810 * A
        self.close(out["maxDisplacement"], q * L**4 / (8 * E * I), 3)

    def test_pressure_shortens_bar(self):
        out = analyze(self.request(pressure=10))
        self.close(out["maxDisplacement"], 10 * L / E, 3)

    def test_first_natural_frequency(self):
        out = analyze(self.request(type="modal"))
        exact = 1.875104**2 / (2 * math.pi * L**2) * math.sqrt(E * I / (RHO * A))
        self.close(out["frequencies"][0], exact, 2)

    def test_euler_column(self):
        out = buckling.run(self.request(force=[-1000, 0, 0]))
        euler = math.pi**2 * E * I / (4 * L**2)
        self.close(out["critical"] * 1000, euler, 3)

    def test_heat_through_bar(self):
        out = thermal.run(self.request(mode="power", value=5, cold=20))
        self.close(out["maxTemp"] - 20, 5000 * L / (50 * A), 1)

    def test_rejects_shared_face(self):
        with self.assertRaises(ValueError):
            buckling.run(self.request(force=[-1, 0, 0], load=[self.root]))


if __name__ == "__main__":
    unittest.main()
