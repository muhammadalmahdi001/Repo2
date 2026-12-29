"""Opens FreeCAD on this computer and has it draw a checked list of steps."""
import base64, glob, json, math, os, shutil, subprocess, tempfile, time

HERE = os.path.dirname(os.path.abspath(__file__))


def find():
    found = os.environ.get("FREECAD")
    if found:
        return found
    for root in (os.environ.get("ProgramFiles", ""), os.path.join(os.environ.get("LOCALAPPDATA", ""), "Programs")):
        hits = sorted(glob.glob(os.path.join(root, "FreeCAD*", "bin", "freecad.exe")))
        if root and hits:
            return hits[-1]
    hit = shutil.which("freecad") or shutil.which("FreeCAD")
    if not hit:
        raise ValueError("FreeCAD was not found on this computer.")
    return hit


def number(value, positive=False):
    value = float(value)
    if not math.isfinite(value) or abs(value) > 100000 or (positive and value <= 0):
        raise ValueError("A size in the drawing steps is not usable.")
    return value


def lines(value):
    return [str(v)[:300] for v in value[:10]] if isinstance(value, list) else []


def check(steps):
    if not isinstance(steps, list) or not 0 < len(steps) <= 300:
        raise ValueError("The drawing needs between 1 and 300 steps.")
    clean = []
    for s in steps:
        kind = s.get("shape")
        item = {"part": str(s.get("part") or "Part")[:40], "op": "cut" if s.get("op") == "cut" else "add", "shape": kind}
        if kind in ("fillet", "chamfer"):
            edges = s.get("edges", "vertical")
            if edges not in ("vertical", "top", "bottom", "all"):
                raise ValueError("Unknown edge choice.")
            item.update(r=number(s["r"], True), edges=edges)
            clean.append(item)
            continue
        fit = str(s.get("fit", ""))[:14]
        if fit and all(ch.isalnum() or ch in " +-./±" for ch in fit):
            item["fit"] = fit
        item["at"] = [number(v) for v in s.get("at", [0, 0, 0])][:3]
        if len(item["at"]) != 3:
            raise ValueError("Each position needs three numbers.")
        if kind == "box":
            item["size"] = [number(v, True) for v in s["size"]][:3]
        elif kind in ("prism", "revolve"):
            points = [[number(a), number(b)] for a, b in s["points"]]
            if not 3 <= len(points) <= 200 or (kind == "revolve" and min(p[0] for p in points) < 0):
                raise ValueError("A profile needs 3 to 200 points, with radius not below zero.")
            item["points"] = points
            if kind == "prism":
                item["h"] = number(s["h"], True)
        elif kind in ("cylinder", "cone", "thread") and s.get("axis", "z") in ("x", "y", "z"):
            item.update(d=number(s["d"], True), h=number(s["h"], True), axis=s.get("axis", "z"))
            if kind == "cone":
                item["d2"] = number(s["d2"])
                if item["d2"] < 0 or item["d2"] == item["d"]:
                    raise ValueError("A cone needs two different diameters.")
            if kind == "thread":
                item["pitch"] = number(s["pitch"], True)
                if item["pitch"] * 1.3 >= item["d"] or not 2 <= item["h"] / item["pitch"] <= 80:
                    raise ValueError("That thread size cannot be drawn.")
        else:
            raise ValueError("Unknown drawing step.")
        clean.append(item)
    return clean


def parts_info(value):
    return {str(k)[:40]: {"material": str(v.get("material", ""))[:40] or "Mild steel", "notes": lines(v.get("notes"))}
            for k, v in list((value or {}).items())[:30] if isinstance(v, dict)}


def message(item, drawn):
    """One checked message of a live drawing: a part, or the end. drawn is the number of steps so far."""
    if item.get("end"):
        return {"end": True, "notes": lines(item.get("notes")), "warning": str(item.get("warning", ""))[:300]}
    name = str(item.get("name") or "Part")[:40]
    try:
        steps = check(item.get("steps"))
        if drawn + len(steps) > 600:
            raise ValueError("Too many drawing steps.")
    except (ValueError, KeyError, TypeError) as error:
        return {"steps": [], "warning": "%s was not drawn: %s" % (name, error)}
    return {"steps": steps, "parts": parts_info({name: item})}


def put(folder, name, value):
    with open(os.path.join(folder, name + ".tmp"), "w", encoding="utf-8") as f:
        json.dump(value, f)
    os.replace(os.path.join(folder, name + ".tmp"), os.path.join(folder, name))


def draw(request, note, seconds=600, feed=None, cancelled=None):
    """feed is a list that grows while FreeCAD is drawing, when the request is "live"."""
    program = find()
    live = bool(request.get("live"))
    folder = tempfile.mkdtemp(prefix="cadbook-")  # kept, so the open FreeCAD file stays on disk
    put(folder, "plan.json", {"title": str(request.get("title", "Drawing"))[:120], "author": str(request.get("author", ""))[:30],
                              "checker": str(request.get("checker", ""))[:30], "notes": lines(request.get("notes")), "live": live,
                              "parts": parts_info(request.get("parts")), "steps": [] if live else check(request.get("steps"))})
    macro = os.path.join(folder, "cadbook.py")
    with open(os.path.join(HERE, "freecad_macro.py"), encoding="utf-8") as f:
        code = f.read().replace("__FOLDER__", folder)
    with open(macro, "w", encoding="utf-8") as f:
        f.write(code)
    shutil.copy(os.path.join(HERE, "sheet_template.py"), folder)
    env = {k: v for k, v in os.environ.items() if not k.startswith(("CADBOOK", "PYTHON"))}
    process = subprocess.Popen([program, macro], env=env)
    note({"text": "Opening FreeCAD"})
    result, progress = os.path.join(folder, "result.json"), os.path.join(folder, "progress.txt")
    end = time.time() + seconds
    sent, drawn, shot, said = 0, 0, None, None
    while time.time() < end:
        time.sleep(1)
        if cancelled is not None and cancelled.is_set():
            process.terminate()
            raise ValueError("Stopped from the site.")
        while live and feed is not None and sent < len(feed):
            item = message(feed[sent], drawn)
            drawn += len(item.get("steps", []))
            sent += 1
            put(folder, "inbox-%d.json" % sent, item)
            end = time.time() + seconds  # the AI is still sending, so allow more time
        if os.path.exists(progress):
            with open(progress, encoding="utf-8") as f:
                text = f.read()
            if text != said:
                said = text
                note({"text": text})
        picture = os.path.join(folder, "view.json")
        if os.path.exists(picture) and os.path.getmtime(picture) != shot:
            shot = os.path.getmtime(picture)
            with open(picture, encoding="utf-8") as f:
                note(json.load(f))
        if os.path.exists(result):
            with open(result, encoding="utf-8") as f:
                out = json.load(f)
            if "error" in out:
                raise ValueError(out["error"])
            if out.get("sheets"):
                from pypdf import PdfWriter
                book = PdfWriter()
                for n in range(1, out["sheets"] + 1):
                    book.append(os.path.join(folder, "sheet%d.pdf" % n))
                whole = os.path.join(folder, "drawings.pdf")
                book.write(whole)
                with open(whole, "rb") as f:
                    out["pdf"] = base64.b64encode(f.read()).decode()
            with open(os.path.join(tempfile.gettempdir(), "cadbook-last.txt"), "w", encoding="utf-8") as f:
                f.write(folder)
            return out
    raise ValueError("FreeCAD did not finish. Look at the FreeCAD window for a message.")
