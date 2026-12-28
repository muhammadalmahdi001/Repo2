# Runs inside the FreeCAD window. Draws the plan one step at a time so the person can watch.
# The plan is data only; nothing from the AI is ever executed.
import base64, json, os, traceback
import FreeCAD as App, FreeCADGui as Gui, Part
try:
    from PySide import QtCore
except ImportError:
    from PySide2 import QtCore

FOLDER = r"__FOLDER__"
plan = json.load(open(os.path.join(FOLDER, "plan.json"), encoding="utf-8"))
doc = App.newDocument("CADbook")
steps = list(plan["steps"])
parts, total = {}, len(steps)


def put(name, text):
    with open(os.path.join(FOLDER, name + ".tmp"), "w", encoding="utf-8") as f:
        f.write(text)
    os.replace(os.path.join(FOLDER, name + ".tmp"), os.path.join(FOLDER, name))


def guard(work):
    def run():
        try:
            work()
        except Exception:
            put("result.json", json.dumps({"error": traceback.format_exc()[-600:]}))
    return run


def step():
    if not steps:
        return finish()
    s = steps.pop(0)
    at = App.Vector(*s["at"])
    if s["shape"] == "box":
        solid = Part.makeBox(*s["size"], at)
    else:
        axis = {"x": (1, 0, 0), "y": (0, 1, 0), "z": (0, 0, 1)}[s["axis"]]
        solid = Part.makeCylinder(s["d"] / 2, s["h"], at, App.Vector(*axis))
    name = s["part"]
    if name not in parts:
        if s["op"] == "cut":
            raise ValueError("Cut before anything was added to " + name)
        parts[name] = doc.addObject("Part::Feature", "Part")
        parts[name].Label = name
        parts[name].Shape = solid
    else:
        old = parts[name].Shape
        parts[name].Shape = (old.cut(solid) if s["op"] == "cut" else old.fuse(solid)).removeSplitter()
    doc.recompute()
    Gui.SendMsgToActiveView("ViewFit")
    put("progress.txt", "FreeCAD: step %d of %d" % (total - len(steps), total))
    QtCore.QTimer.singleShot(900, guard(step))


def read(path):
    with open(path, "rb") as f:
        return base64.b64encode(f.read()).decode()


def finish():
    objects = list(parts.values())
    model, step_file = os.path.join(FOLDER, "model.FCStd"), os.path.join(FOLDER, "model.step")
    doc.saveAs(model)
    Part.export(objects, step_file)
    result = {"title": plan["title"], "fcstd": read(model), "step": open(step_file, encoding="utf-8", errors="replace").read(), "pdf": ""}
    put("progress.txt", "FreeCAD: making the drawing sheet")
    try:
        import glob, TechDrawGui
        templates = glob.glob(os.path.join(App.getResourceDir(), "Mod", "TechDraw", "Templates", "**", "*A3*Landscape*.svg"), recursive=True)
        page = doc.addObject("TechDraw::DrawPage", "Sheet")
        template = doc.addObject("TechDraw::DrawSVGTemplate", "Template")
        template.Template = sorted(templates, key=len)[0]
        page.Template = template
        box = Part.makeCompound([o.Shape for o in objects]).BoundBox
        scale = min(1.0, 80.0 / max(box.XLength, box.YLength, box.ZLength))
        for label, direction, x, y in (("Front", (0, -1, 0), 110, 210), ("Top", (0, 0, 1), 110, 100), ("Iso", (1, -1, 1), 300, 180)):
            view = doc.addObject("TechDraw::DrawViewPart", label)
            page.addView(view)
            view.Source = objects
            view.Direction = App.Vector(*direction)
            view.ScaleType = "Custom"
            view.Scale = scale
            view.X, view.Y = x, y
        doc.recompute()
        page.ViewObject.show()

        def export():  # views are computed in the background, so wait before printing
            pdf = os.path.join(FOLDER, "drawing.pdf")
            TechDrawGui.exportPageAsPdf(page, pdf)
            result["pdf"] = read(pdf)
            doc.save()
            result["fcstd"] = read(model)
            put("result.json", json.dumps(result))

        QtCore.QTimer.singleShot(5000, guard(export))
    except Exception as error:
        result["warning"] = "No drawing sheet: %s" % error
        put("result.json", json.dumps(result))


QtCore.QTimer.singleShot(1500, guard(step))
