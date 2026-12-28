"""Opens FreeCAD on this computer and has it draw a checked list of steps."""
import glob, json, math, os, shutil, subprocess, tempfile, time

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


def draw(request, note, seconds=600):
    program = find()
    folder = tempfile.mkdtemp(prefix="cadbook-")  # kept, so the open FreeCAD file stays on disk
    with open(os.path.join(folder, "plan.json"), "w", encoding="utf-8") as f:
        json.dump({"title": str(request.get("title", "Drawing"))[:120], "author": str(request.get("author", ""))[:40], "steps": check(request.get("steps"))}, f)
    macro = os.path.join(folder, "cadbook.py")
    with open(os.path.join(HERE, "freecad_macro.py"), encoding="utf-8") as f:
        code = f.read().replace("__FOLDER__", folder)
    with open(macro, "w", encoding="utf-8") as f:
        f.write(code)
    env = {k: v for k, v in os.environ.items() if not k.startswith(("CADBOOK", "PYTHON"))}
    subprocess.Popen([program, macro], env=env)
    note({"text": "Opening FreeCAD"})
    result, progress = os.path.join(folder, "result.json"), os.path.join(folder, "progress.txt")
    end = time.time() + seconds
    while time.time() < end:
        time.sleep(1)
        if os.path.exists(progress):
            with open(progress, encoding="utf-8") as f:
                note({"text": f.read()})
        if os.path.exists(result):
            with open(result, encoding="utf-8") as f:
                out = json.load(f)
            if "error" in out:
                raise ValueError(out["error"])
            return out
    raise ValueError("FreeCAD did not finish. Look at the FreeCAD window for a message.")
