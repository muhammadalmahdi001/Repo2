"""Linear buckling: how many times the applied load the part can take before it buckles."""
import os, tempfile
import geometry
import loads
from analysis import run_ccx
from materials import MATERIALS
from solve import deck

MODES = 4


def factors(dat):
    found, reading = [], False
    for line in dat.splitlines():
        if "B U C K L I N G" in line:
            reading = True
            continue
        f = line.split()
        if reading and len(f) == 2 and f[0].isdigit():
            found.append(float(f[1]))
        elif reading and found and f:
            break
    return found


def run(req):
    material = MATERIALS[req.get("material", "s235")]
    size = float(req["size"])
    if size <= 0:
        raise ValueError("Mesh size must be above zero")
    force = [float(v) for v in req["force"]]
    pressure = float(req.get("pressure") or 0)
    gravity = bool(req.get("gravity"))
    fix, load = req["fix"], req.get("load") or []
    pushing = any(force) or pressure
    if not (pushing or gravity):
        raise ValueError("Enter a force or a pressure, or turn on self-weight")
    if pushing and not load:
        raise ValueError("Click at least one face to load")
    if not pushing:
        load = []
    if set(fix) & set(load):
        raise ValueError("A face cannot be both fixed and loaded")
    with tempfile.TemporaryDirectory() as folder:
        step = os.path.join(folder, "part.step")
        with open(step, "w") as f:
            f.write(req["step"])
        nodes, tets, fixed, loaded = geometry.mesh(step, size, fix, load or fix)
        text = deck(nodes, tets, fixed, loaded, force, material["e"], material["nu"])
        text = text.replace("*SOLID SECTION", f"*DENSITY\n{material['rho']}\n*SOLID SECTION")
        text = text.replace("*STATIC\n", f"*BUCKLE\n{MODES}\n")
        if not any(force):
            text = text.replace("*CLOAD\n", "")
        text = loads.apply(text, tets, loaded, pressure, gravity)
        found = factors(run_ccx(text, folder))
    if not found:
        raise ValueError("CalculiX returned no buckling factors")
    positive = [v for v in found if v > 0]
    return {
        "nodes": len(nodes),
        "elements": len(tets),
        "material": material["name"],
        "factors": found,
        "critical": min(positive) if positive else None,
    }
