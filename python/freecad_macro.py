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
round_features, fits = {}, {}  # for centre lines and fit labels
flat, threads = {}, {}  # plain copies for the sheet, where threads are shown simplified
live, inbox = bool(plan.get("live")), [1]  # number of the next message from the AI
ended, done_steps = [not plan.get("live")], [0]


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


def receive():
    """Takes in the parts the AI has finished since the last look."""
    global total
    while not ended[0]:
        path = os.path.join(FOLDER, "inbox-%d.json" % inbox[0])
        if not os.path.exists(path):
            return
        with open(path, encoding="utf-8") as f:
            item = json.load(f)
        inbox[0] += 1
        if item.get("warning"):
            notes.append(item["warning"])
        if item.get("end"):
            ended[0] = True
            plan["notes"] = item.get("notes") or []
        else:
            steps.extend(item["steps"])
            total += len(item["steps"])
            plan.setdefault("parts", {}).update(item.get("parts") or {})


def snapshot(shown):
    """A picture of the FreeCAD view for the web page."""
    try:
        view = Gui.activeDocument().activeView()
        try:
            view.setAnimationEnabled(False)  # or the picture is taken while the view is still turning
            view.getViewer().setEnabledNaviCube(False)
        except Exception:
            pass
        view.viewIsometric()
        view.fitAll()
        path = os.path.join(FOLDER, "view.png")
        view.saveImage(path, 800, 560, "White")
        put("view.json", json.dumps({"image": read(path), "shown": shown}))
    except Exception as error:
        App.Console.PrintWarning("No picture: %s\n" % error)


def step():
    receive()
    if not steps:
        if not ended[0]:
            QtCore.QTimer.singleShot(700, guard(step))  # wait for the AI's next part
            return
        if not parts:
            raise ValueError("No part could be drawn. " + " ".join(notes))
        for obj in parts.values():
            obj.ViewObject.Visibility = True
        snapshot("Assembly")
        return finish()
    s = steps.pop(0)
    try:
        draw_step(s)
    except Exception as error:
        if not live:
            raise
        notes.append("A step on %s was skipped: %s" % (s["part"], error))
    done_steps[0] += 1
    name = s["part"]
    if name in parts:
        for other, obj in parts.items():
            obj.ViewObject.Visibility = other == name  # one part at a time; all together at the end
        doc.recompute()
        Gui.SendMsgToActiveView("ViewFit")
    put("progress.txt", "FreeCAD: drawing %s (step %d of %d)" % (name, done_steps[0], total))
    if name in parts and (not steps or steps[0]["part"] != name):
        snapshot(name)
        put("progress.txt", "FreeCAD: finished %s" % name)
    QtCore.QTimer.singleShot(900, guard(step))


def draw_step(s):
    name = s["part"]
    if s["shape"] in ("cylinder", "cone", "thread") and s["axis"] == "z":
        x, y, z = s["at"]
        round_features.setdefault(name, []).append((x, y, s["d"] / 2, z, z + s["h"], s["op"]))
        if s.get("fit"):
            fits[name, round(s["d"] / 2, 2)] = s["fit"]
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
        first, simple = make(s), plain(s)
        parts[name] = doc.addObject("Part::Feature", "Part")
        parts[name].Label = name
        parts[name].Shape = first
        flat[name] = simple
    else:
        old = parts[name].Shape
        flat[name] = flat[name].cut(plain(s)) if s["op"] == "cut" else flat[name].fuse(plain(s))
        parts[name].Shape = (old.cut(make(s)) if s["op"] == "cut" else old.fuse(make(s))).removeSplitter()

def read(path):
    with open(path, "rb") as f:
        return base64.b64encode(f.read()).decode()


def finish():
    import datetime, glob, sys, TechDraw, TechDrawGui
    sys.path.insert(0, FOLDER)
    from sheet_template import sheet
    try:
        from PySide import QtGui
    except ImportError:
        from PySide2 import QtGui
    installed = QtGui.QFontDatabase().families()
    font = next((n for n in ("Century Gothic", "TeX Gyre Adventor", "Arial") if n in installed), "Century Gothic")
    objects = list(parts.values())
    model, step_file = os.path.join(FOLDER, "model.FCStd"), os.path.join(FOLDER, "model.step")
    doc.saveAs(model)
    Part.export(objects, step_file)
    put("progress.txt", "FreeCAD: making the drawing sheets")
    view3d = Gui.activeDocument().activeView()
    try:
        view3d.getViewer().setEnabledNaviCube(False)  # this window only; settings are not changed
    except Exception:
        pass
    for name, obj in parts.items():
        gold = any(w in name.lower() for w in ("work", "component", "hub", "bush"))
        obj.ViewObject.ShapeColor = (0.85, 0.63, 0.22) if gold else (0.55, 0.59, 0.63)

    def render(shown, lift=0):
        for o in doc.Objects:
            o.ViewObject.Visibility = o in shown
        ordered = sorted(shown, key=lambda o: o.Shape.BoundBox.ZMin)
        gap = lift * max(o.Shape.BoundBox.ZLength for o in ordered)
        for i, o in enumerate(ordered):
            o.Placement.Base.z += gap * i
        view3d.viewIsometric()
        view3d.fitAll()
        path = os.path.join(FOLDER, "render.png")
        view3d.saveImage(path, 1400, 1000, "White")
        for i, o in enumerate(ordered):
            o.Placement.Base.z -= gap * i
        return read(path)

    def mass(shapes):
        return "%.2f kg" % (sum(x.Volume for x in shapes) * 7.85e-6)

    info = plan.get("parts") or {}
    default_material = "MILD STEEL (AISI 1020 / 070M20)"
    jobs = []
    if len(parts) > 1:
        jobs.append(("assembly", plan["title"], list(parts)))
    jobs += [("detail", name, [name]) for name in parts]
    jobs.append(("views", plan["title"] + " - 3D views", list(parts)))
    renders = [render([parts[n] for n in names]) for _, _, names in jobs]
    exploded = render(objects, 1.2) if len(objects) > 1 else None
    whole = Part.makeCompound([o.Shape for o in objects]).BoundBox
    front_half = Part.makeBox(whole.XLength + 2, whole.YLength / 2 + 1, whole.ZLength + 2,
                              App.Vector(whole.XMin - 1, whole.YMin - 1, whole.ZMin - 1))
    halves = []
    for o in objects:
        h = doc.addObject("Part::Feature", "Half")
        h.Shape = o.Shape.cut(front_half)
        h.ViewObject.ShapeColor = o.ViewObject.ShapeColor
        halves.append(h)
    half = render(halves)
    for h in halves:
        doc.removeObject(h.Name)
    for name, picture in (("fig_assembled.png", renders[0]), ("fig_exploded.png", exploded)):
        if picture:
            with open(os.path.join(FOLDER, name), "wb") as f:
                f.write(base64.b64decode(picture))
    for o in doc.Objects:
        o.ViewObject.Visibility = o in objects
    pages, later = [], []
    for index, (kind, title, names) in enumerate(jobs, 1):
        shape = Part.makeCompound([flat[n].removeSplitter() for n in names])
        box = shape.BoundBox
        longest = max(box.XLength, box.YLength, box.ZLength)
        scale = next((k for k in (5, 2, 1, 0.5, 0.2, 0.1, 0.05) if longest * k <= 135), 0.02)
        data = {"font": font, "author": plan["author"], "checker": plan["checker"], "date": datetime.date.today().strftime("%d/%m/%y"),
                "comments": "MMEN 420 - JIGS & FIXTURES", "title": [title] if kind != "detail" else [title, "(DETAIL)"],
                "number": "MMEN420-%02d" % index, "sheet": "%d OF %d" % (index, len(jobs)), "weight": mass([flat[n] for n in names]),
                "scale": "%g:1" % scale if scale >= 1 else "1:%g" % (1 / scale),
                "material": (info.get(title) or {}).get("material", default_material) if kind == "detail" else "SEE PARTS LIST",
                "notes_title": "MANUFACTURING DATA" if kind == "detail" else "NOTES"}
        picture = renders[index - 1]
        if kind == "views":
            data.update(scale="N/A", weight="", images=[(30, 26, 154, 110, picture), (232, 26, 154, 110, half)], labels=[(20, 22, "ISOMETRIC - ASSEMBLED"), (222, 22, "ISOMETRIC - HALF SECTION")],
                        notes=plan["notes"], notes_title="ASSEMBLY SEQUENCE", notes_top=155)
            if exploded:
                data["images"].append((30, 150, 180, 129, exploded))
                data["labels"].append((20, 146, "EXPLODED VIEW"))
        else:
            data.update(images=[(250, 16, 154, 110, picture)], labels=[(20, 22, "SECTION A-A"), (20, 142, "PLAN")],
                        notes=(info.get(title) or {}).get("notes") if kind == "detail" else plan["notes"])
            if kind == "assembly":
                data["parts"] = [(i, n.upper()[:46], 1, (info.get(n) or {}).get("material", "Mild steel")[:38]) for i, n in enumerate(names, 1)]
        path = os.path.join(FOLDER, "sheet%d.svg" % index)
        with open(path, "w", encoding="utf-8") as f:
            f.write(sheet(data))
        page = doc.addObject("TechDraw::DrawPage", "Sheet%d" % index)
        template = doc.addObject("TechDraw::DrawSVGTemplate", "Template%d" % index)
        template.Template = path
        page.Template = template
        pages.append(page)
        if kind == "views":
            continue
        copy = doc.addObject("Part::Feature", "SheetCopy")
        copy.Shape = shape
        copy.ViewObject.Visibility = False
        top = doc.addObject("TechDraw::DrawViewPart", "Plan%d" % index)
        page.addView(top)
        top.Source = [copy]
        top.Direction, top.XDirection = App.Vector(0, 0, 1), App.Vector(1, 0, 0)
        top.ScaleType, top.Scale, top.X, top.Y = "Custom", scale, 115, 90
        top.HardHidden = True
        cut = doc.addObject("TechDraw::DrawViewSection", "Section%d" % index)
        page.addView(cut)
        cut.BaseView, cut.Source, cut.SectionOrigin = top, [copy], box.Center
        cut.SectionNormal = cut.Direction = App.Vector(0, -1, 0)
        cut.XDirection = App.Vector(1, 0, 0)
        cut.ScaleType, cut.Scale, cut.X, cut.Y = "Custom", scale, 115, 215
        cut.SectionSymbol = "A"
        later.append((kind, names, page, cut, top, box, scale))
    doc.recompute()

    def style(obj):
        for key, value in (("Font", font), ("Fontsize", 3.5), ("LineWidth", 0.25)):
            if hasattr(obj.ViewObject, key):
                setattr(obj.ViewObject, key, value)

    def dimension(kind, names, page, front, top, box, scale):
        c = box.Center
        x0, x1, y0, y1 = box.XMin - c.x, box.XMax - c.x, box.YMin - c.y, box.YMax - c.y
        z0, z1 = box.ZMin - c.z, box.ZMax - c.z
        V = App.Vector

        def line(view, way, a, b, x, y):
            true = abs(b.x - a.x) if way == "DistanceX" else abs(b.y - a.y)
            factor = scale
            for attempt in (1, 2):  # versions differ on point units, so measure and correct
                d = TechDraw.makeDistanceDim(view, way, a * factor, b * factor)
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
            style(d)

        line(front, "DistanceX", V(x0, z1, 0), V(x1, z1, 0), 0, z1 * scale + 9)
        line(front, "DistanceY", V(x1, z0, 0), V(x1, z1, 0), x1 * scale + 10, 0)
        if kind == "assembly":
            line(top, "DistanceY", V(x1, y0, 0), V(x1, y1, 0), x1 * scale + 20, 0)
            for i, name in enumerate(names, 1):
                m = parts[name].Shape.BoundBox
                b = doc.addObject("TechDraw::DrawViewBalloon", "Balloon")
                b.SourceView = front
                b.OriginX, b.OriginY = (m.Center.x - c.x) * scale, (m.Center.z - c.z) * scale
                b.Text = str(i)
                page.addView(b)
                b.X, b.Y = x1 * scale + 24, z0 * scale + 9 * (i - 1)
                style(b)
            return
        datum = doc.addObject("TechDraw::DrawViewBalloon", "Datum")
        datum.SourceView = front
        datum.OriginX, datum.OriginY = x0 * scale * 0.8, z1 * scale
        datum.Text = "A"
        datum.BubbleShape = "Rectangle"
        ends = datum.getEnumerationsOfProperty("EndType")  # the name differs between versions
        datum.EndType = next((e for e in ends if "Triangle" in e or "Pyramid" in e), ends[0])
        page.addView(datum)
        datum.X, datum.Y = x0 * scale - 10, z1 * scale + 16
        style(datum)
        pitch = pitch_circles(names[0], c)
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
            if (names[0], radius) in fits:
                d.FormatSpec += " " + fits[names[0], radius]
            if radius in pitch:
                d.FormatSpec += " ON PCD %g" % pitch[radius]
            page.addView(d)
            d.X, d.Y = x1 * scale + 18, y1 * scale + 4 - 12 * n
            style(d)
        # Holes on a pitch circle are placed by it, so they need no edge measurements.
        centres = [p for radius, found in circles.items() if radius not in pitch for _, p in found]
        round_part = any(abs(2 * r - box.XLength) < 0.01 and abs(box.XLength - box.YLength) < 0.01 for r in circles)
        xs = sorted({round(p.x / scale, 1) for p in centres if abs(p.x) > 0.05})[:4]
        ys = sorted({round(-p.y / scale, 1) for p in centres if abs(p.y) > 0.05})[:4]  # drawn edges have Y downwards
        for n, px in enumerate(xs, 1):
            line(top, "DistanceX", V(x0, y0, 0), V(px, y0, 0), (x0 + px) / 2 * scale, y0 * scale - 7 * n)
        for n, py in enumerate(ys, 1):
            line(top, "DistanceY", V(x0, y0, 0), V(x0, py, 0), x0 * scale - 7 * n, (y0 + py) / 2 * scale)
        if not round_part:
            line(top, "DistanceX", V(x0, y0, 0), V(x1, y0, 0), 0, y0 * scale - 7 * (len(xs) + 1))

    def holes(name):
        return [f for f in round_features.get(name, []) if f[5] == "cut"]

    def pitch_circles(name, c):
        groups = {}
        for x, y, r, z0, z1, op in holes(name):
            groups.setdefault(round(r, 2), set()).add((round(x, 2), round(y, 2)))
        found = {}
        for r, points in groups.items():
            away = [((x - c.x) ** 2 + (y - c.y) ** 2) ** 0.5 for x, y in points]
            if len(points) >= 2 and min(away) > 0.5 and max(away) - min(away) < 0.2:
                found[r] = round(2 * sum(away) / len(away), 1)
        return found

    def centre_lines(kind, names, page, cut, top, box, scale):
        c, marks = box.Center, []

        def dash(x1, y1, x2, y2):
            marks.append('<line x1="%.2f" y1="%.2f" x2="%.2f" y2="%.2f"/>' % (x1, y1, x2, y2))

        def at(view, u, v):  # model offsets from the centre to sheet millimetres
            return float(view.X) + u * scale, 297 - float(view.Y) - v * scale

        done = set()
        for name in names:
            for x, y, r, z0, z1, op in round_features.get(name, []):
                reach = r * scale + 3
                if (round(x, 1), round(y, 1), round(r, 1)) not in done:
                    done.add((round(x, 1), round(y, 1), round(r, 1)))
                    px, py = at(top, x - c.x, y - c.y)
                    dash(px - reach, py, px + reach, py), dash(px, py - reach, px, py + reach)
                if abs(y - c.y) <= r:  # this axis lies in the section plane
                    px, low = at(cut, x - c.x, max(z0, box.ZMin) - c.z)
                    high = at(cut, x - c.x, min(z1, box.ZMax) - c.z)[1]
                    dash(px, low + 3, px, high - 3)
            for r, across in pitch_circles(name, c).items():
                px, py = at(top, 0, 0)
                marks.append('<circle cx="%.2f" cy="%.2f" r="%.2f"/>' % (px, py, across * scale / 2))
        overlay = doc.addObject("TechDraw::DrawViewSymbol", "Centres")
        overlay.Symbol = ('<svg xmlns="http://www.w3.org/2000/svg" width="420mm" height="297mm" viewBox="0 0 420 297">'
                          '<g fill="none" stroke="black" stroke-width="0.18" stroke-dasharray="6 1.2 1 1.2">' + "".join(marks) + "</g></svg>")
        page.addView(overlay)
        overlay.X, overlay.Y, overlay.ScaleType, overlay.Scale = 210, 148.5, "Custom", 1.0

    def add_dimensions():
        for item in later:
            try:
                centre_lines(*item)
            except Exception as error:
                notes.append("Centre lines are missing: %s" % error)
            try:
                dimension(*item)
            except Exception as error:
                notes.append("Some dimensions are missing: %s" % error)
        doc.recompute()
        QtCore.QTimer.singleShot(5000, guard(export))

    def export():  # views are computed in the background, so wait before printing
        for n, page in enumerate(pages, 1):
            page.ViewObject.show()
            QtCore.QCoreApplication.processEvents()
            TechDrawGui.exportPageAsPdf(page, os.path.join(FOLDER, "sheet%d.pdf" % n))
        doc.save()
        put("result.json", json.dumps({"title": plan["title"], "fcstd": read(model), "sheets": len(pages), "pdf": "",
                                       "step": open(step_file, encoding="utf-8", errors="replace").read(), "warning": " ".join(notes)}))

    QtCore.QTimer.singleShot(8000, guard(add_dimensions))


QtCore.QTimer.singleShot(1500, guard(step))
