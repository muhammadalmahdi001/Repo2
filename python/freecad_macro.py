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
parts, total, notes = {}, len(steps), []
flat, threads = {}, {}  # plain copies for the sheet, where threads are shown simplified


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


def thread(s):
    d, p, h = s["d"], s["pitch"], s["h"]
    depth = 0.6134 * p
    r = d / 2 - depth
    core = Part.makeCylinder(r, h)
    helix = Part.makeHelix(p, h - p, r)
    points = [App.Vector(r - 0.02, 0, 0), App.Vector(d / 2, 0, p * 0.4), App.Vector(d / 2, 0, p * 0.525), App.Vector(r - 0.02, 0, p * 0.925)]
    profile = Part.makePolygon(points + points[:1])
    ridge = Part.Wire(helix).makePipeShell([profile], True, True)
    return core.fuse(ridge)


def make(s):
    at = App.Vector(*s["at"])
    kind = s["shape"]
    if kind == "box":
        return Part.makeBox(*s["size"], at)
    if kind == "prism":
        points = [App.Vector(x, y, 0) for x, y in s["points"]]
        solid = Part.Face(Part.makePolygon(points + points[:1])).extrude(App.Vector(0, 0, s["h"]))
    elif kind == "revolve":
        points = [App.Vector(r, 0, z) for r, z in s["points"]]
        face = Part.Face(Part.makePolygon(points + points[:1]))
        solid = face.revolve(App.Vector(0, 0, 0), App.Vector(0, 0, 1), 360)
    else:
        if kind == "thread":
            solid = thread(s)
        elif kind == "cone":
            solid = Part.makeCone(s["d"] / 2, s["d2"] / 2, s["h"])
        else:
            solid = Part.makeCylinder(s["d"] / 2, s["h"])
        if s["axis"] == "x":
            solid.rotate(App.Vector(), App.Vector(0, 1, 0), 90)
        elif s["axis"] == "y":
            solid.rotate(App.Vector(), App.Vector(1, 0, 0), -90)
    solid.translate(at)
    return solid


def plain(s):
    if s["shape"] != "thread":
        return make(s)
    minor = s["d"] - 1.2269 * s["pitch"]
    across = minor if s["op"] == "cut" else s["d"]
    threads[round(across / 2, 2)] = "M%gx%g" % (s["d"], s["pitch"])
    return make(dict(s, shape="cylinder", d=across))


def rounded(shape, s):
    box = shape.BoundBox
    def wanted(edge):
        b = edge.BoundBox
        if s["edges"] == "vertical":
            return b.XLength < 1e-6 and b.YLength < 1e-6
        if s["edges"] == "top":
            return abs(b.ZMin - box.ZMax) < 1e-6
        if s["edges"] == "bottom":
            return abs(b.ZMax - box.ZMin) < 1e-6
        return True
    edges = [e for e in shape.Edges if wanted(e)]
    if s["shape"] == "fillet":
        return shape.makeFillet(s["r"], edges)
    return shape.makeChamfer(s["r"], edges)


def step():
    if not steps:
        return finish()
    s = steps.pop(0)
    name = s["part"]
    if s["shape"] in ("fillet", "chamfer"):
        if name not in parts:
            raise ValueError("No part called " + name)
        try:
            done = rounded(parts[name].Shape, s)
            flat[name] = rounded(flat[name], s)
            parts[name].Shape = done
        except Exception:
            notes.append("%s of %s on %s was too large to make." % (s["shape"], s["r"], name))
    elif name not in parts:
        if s["op"] == "cut":
            raise ValueError("Cut before anything was added to " + name)
        parts[name] = doc.addObject("Part::Feature", "Part")
        parts[name].Label = name
        parts[name].Shape = make(s)
        flat[name] = plain(s)
    else:
        old = parts[name].Shape
        flat[name] = flat[name].cut(plain(s)) if s["op"] == "cut" else flat[name].fuse(plain(s))
        parts[name].Shape = (old.cut(make(s)) if s["op"] == "cut" else old.fuse(make(s))).removeSplitter()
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
        import datetime, glob, TechDraw, TechDrawGui
        templates = glob.glob(os.path.join(App.getResourceDir(), "Mod", "TechDraw", "Templates", "**", "*A3*Landscape*.svg"), recursive=True)
        sheet_parts = []
        for name, shape in flat.items():
            copy = doc.addObject("Part::Feature", "SheetCopy")
            copy.Shape = shape.removeSplitter()
            copy.ViewObject.Visibility = False
            sheet_parts.append(copy)
        page = doc.addObject("TechDraw::DrawPage", "Sheet")
        template = doc.addObject("TechDraw::DrawSVGTemplate", "Template")
        template.Template = sorted(templates, key=len)[0]
        page.Template = template
        box = Part.makeCompound([o.Shape for o in objects]).BoundBox
        longest = max(box.XLength, box.YLength, box.ZLength)
        scale = next((k for k in (5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02) if longest * k <= 130), 0.01)
        for label, direction, x, y in (("Front", (0, -1, 0), 130, 235), ("Top", (0, 0, 1), 130, 115), ("Iso", (1, -1, 1), 310, 185)):
            view = doc.addObject("TechDraw::DrawViewPart", label)
            page.addView(view)
            view.Source = sheet_parts
            view.Direction = App.Vector(*direction)
            if label != "Iso":
                view.XDirection = App.Vector(1, 0, 0)
            view.ScaleType = "Custom"
            view.Scale = scale
            view.X, view.Y = x, y
        doc.recompute()
        page.ViewObject.show()
        texts = template.EditableTexts
        texts.update({"FC-Title": plan["title"][:40], "AuthorName": plan["author"], "CreationDate": datetime.date.today().strftime("%d/%m/%Y"),
                      "scale": "%g:1" % scale if scale >= 1 else "1:%g" % (1 / scale), "SheetNumber": "1 / 1", "Subtitle": "mm, first angle",
                      "SupervisorName": "", "CheckDate": "", "Weight": "", "drawing_number": ""})
        template.EditableTexts = texts

        def dimension():
            front, top = doc.getObject("Front"), doc.getObject("Top")
            c = box.Center
            x0, x1 = box.XMin - c.x, box.XMax - c.x
            y0, y1 = box.YMin - c.y, box.YMax - c.y
            z0, z1 = box.ZMin - c.z, box.ZMax - c.z
            V = App.Vector
            def line(view, kind, a, b, x, y):
                true = abs(b.x - a.x) if kind == "DistanceX" else abs(b.y - a.y)
                factor = scale
                for attempt in (1, 2):  # versions differ on point units, so measure and correct
                    d = TechDraw.makeDistanceDim(view, kind, a * factor, b * factor)
                    doc.recompute()
                    got = abs(d.getRawValue())
                    if abs(got - true) <= 0.01 * true or not got:
                        break
                    if attempt == 1:
                        doc.removeObject(d.Name)
                        factor *= true / got
                    else:
                        notes.append("Check the dimensions: one does not match the model.")
                d.X, d.Y = x, y
            gap = 9
            line(front, "DistanceX", V(x0, z1, 0), V(x1, z1, 0), 0, z1 * scale + gap)
            line(front, "DistanceY", V(x1, z0, 0), V(x1, z1, 0), x1 * scale + gap, 0)
            line(top, "DistanceY", V(x1, y0, 0), V(x1, y1, 0), x1 * scale + gap, 0)
            circles = {}
            for i, edge in enumerate(top.getVisibleEdges()):
                if type(edge.Curve).__name__ == "Circle" and edge.isClosed():
                    circles.setdefault(round(edge.Curve.Radius / scale, 2), []).append((i, edge.Curve.Center))
            for n, (radius, found) in enumerate(sorted(circles.items())[:6]):
                d = doc.addObject("TechDraw::DrawViewDimension", "Dia")
                d.Type = "Diameter"
                d.References2D = [(top, "Edge%d" % found[0][0])]
                d.FormatSpec = ("%d x " % len(found) if len(found) > 1 else "") + threads.get(radius, "\u00d8%.6g")
                d.Arbitrary = radius in threads
                page.addView(d)
                d.X, d.Y = x0 * scale - 14, y1 * scale - 9 * n
            # Hole positions from the left and lower faces, smallest first so the lines do not cross.
            centres = [c for found in circles.values() for _, c in found]
            xs = sorted({round(c.x / scale, 1) for c in centres})[:6]
            ys = sorted({round(-c.y / scale, 1) for c in centres})[:6]  # drawn edges have Y downwards
            for n, px in enumerate(xs, 1):
                line(top, "DistanceX", V(x0, y0, 0), V(px, y0, 0), (x0 + px) / 2 * scale, y0 * scale - 8 * n)
            for n, py in enumerate(ys, 1):
                line(top, "DistanceY", V(x0, y0, 0), V(x0, py, 0), x0 * scale - 8 * n, (y0 + py) / 2 * scale)
            seen_x = xs
            line(top, "DistanceX", V(x0, y0, 0), V(x1, y0, 0), 0, y0 * scale - 8 * (len(seen_x) + 1))
            doc.recompute()

        def add_dimensions():
            try:
                dimension()
            except Exception as error:
                notes.append("Some dimensions are missing: %s" % error)
            QtCore.QTimer.singleShot(3000, guard(export))

        def export():  # views are computed in the background, so wait before printing
            result["warning"] = " ".join(notes)
            pdf = os.path.join(FOLDER, "drawing.pdf")
            TechDrawGui.exportPageAsPdf(page, pdf)
            result["pdf"] = read(pdf)
            doc.save()
            result["fcstd"] = read(model)
            put("result.json", json.dumps(result))

        QtCore.QTimer.singleShot(5000, guard(add_dimensions))
    except Exception as error:
        result["warning"] = "No drawing sheet: %s" % error
        put("result.json", json.dumps(result))


QtCore.QTimer.singleShot(1500, guard(step))
