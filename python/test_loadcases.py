"""Load cases against linearity, and the register builder."""
import os, shutil, tempfile, unittest
import loadcases
import register
from test_solvers import bar_step


def case(name, force):
    return {"name": name, "load": ["x-max"], "force": [0, 0, force]}


class Checks(unittest.TestCase):
    def test_names_must_differ(self):
        with self.assertRaises(ValueError):
            loadcases.check({"fix": ["x-min"], "cases": [case("a", 1), case("a", 2)]})

    def test_envelope_picks_the_worst_point_by_point(self):
        def skin(stress):
            return {"points": [[0, 0, 0], [1, 0, 0]], "disp": [[0, 0, 0]] * 2, "stress": stress}

        out = loadcases.envelope({"a": skin([5, 1]), "b": skin([2, 9])})
        self.assertEqual((out["stress"], out["governing"]), ([5, 9], ["a", "b"]))

    def test_register_colours(self):
        from openpyxl import load_workbook

        with tempfile.TemporaryDirectory() as folder:
            path = os.path.join(folder, "r.xlsx")
            count = register.build(register.SOURCE, path)
            sheet = load_workbook(path)["Register"]
            self.assertEqual(sheet.max_row, count + 1)
            self.assertTrue(sheet["C2"].fill.fgColor.rgb.endswith(register.COLOURS[sheet["C2"].value]))


@unittest.skipUnless(os.environ.get("CCX") or shutil.which("ccx"), "CalculiX not found")
class Solved(unittest.TestCase):
    def test_double_load_doubles_response(self):
        spec = {"fix": ["x-min"], "size": 5, "cases": [case("one", -100), case("two", -200)]}
        out = loadcases.run(bar_step(), spec)
        one, two = out["cases"]
        self.assertEqual(out["governing"], "two")
        self.assertAlmostEqual(two["maxDisplacement"] / one["maxDisplacement"], 2, places=3)
        self.assertAlmostEqual(two["maxVonMises"] / one["maxVonMises"], 2, places=3)


if __name__ == "__main__":
    unittest.main()
