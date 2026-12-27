"""Stress from a uniform temperature change. Units: mm, N, MPa, deg C."""
import math, os, statistics, tempfile
import geometry
from analysis import fields, run_ccx, surface
from materials import MATERIALS
from solve import deck

# Typical linear expansion coefficients near room temperature, per deg C.
ALPHA = {
    "s235": 12e-6,
    "s355": 12e-6,
    "ss304": 17.3e-6,
    "al6061": 23.6e-6,
    "al7075": 23.4e-6,
    "ti64": 8.6e-6,
    "brass": 20.5e-6,
}
REFERENCE = 20.0


def thermal_deck(nodes, tets, fixed, material, alpha, temperature):
    text = deck(nodes, tets, fixed, fixed, [0, 0, 0], material["e"], material["nu"])
    text = text.replace("*CLOAD\n", f"*TEMPERATURE\nALL, {temperature}\n")
    cards = f"*EXPANSION, ZERO={REFERENCE}\n{alpha}\n"
    start = f"*INITIAL CONDITIONS, TYPE=TEMPERATURE\nALL, {REFERENCE}\n"
    return text.replace("*SOLID SECTION", cards + start + "*SOLID SECTION")


def run(req):
    key = req.get("material", "s235")
    material = MATERIALS[key]
    size = float(req["size"])
    temperature = float(req["temperature"])
    fix = req.get("fix") or []
    if size <= 0:
        raise ValueError("Mesh size must be above zero")
    if not fix:
        raise ValueError("Click at least one face to fix")
    with tempfile.TemporaryDirectory() as folder:
        step = os.path.join(folder, "part.step")
        with open(step, "w") as f:
            f.write(req["step"])
        nodes, tets, fixed, _ = geometry.mesh(step, size, fix, fix)
        text = thermal_deck(nodes, tets, fixed, material, ALPHA[key], temperature)
        disp, stress = fields(run_ccx(text, folder))
    skin = surface(nodes, tets, disp, stress)
    peak = max(max(v) for v in stress.values())
    return {
        "nodes": len(nodes),
        "elements": len(tets),
        "material": material["name"],
        "temperatureChange": temperature - REFERENCE,
        "maxDisplacement": max(math.hypot(*u) for u in disp.values()),
        "maxVonMises": peak,
        "typicalVonMises": statistics.median(skin["stress"]),
        "safetyFactor": material["yield"] / peak if peak else None,
        "surface": skin,
    }
