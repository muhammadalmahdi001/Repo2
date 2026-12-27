"""Several load cases on one part, with the worst stress at every point.

    python python\\loadcases.py part.step cases.json --vtk envelope.vtk

cases.json:
    {"fix": ["x-min"], "material": "s235", "size": 5,
     "cases": [{"name": "down", "load": ["x-max"], "force": [0, 0, -100]},
               {"name": "weight", "gravity": true}]}
"""
import argparse, json, sys
from analysis import analyze
from cli import select
from export import write_vtk


def check(spec):
    cases = spec.get("cases") or []
    if not spec.get("fix"):
        raise ValueError("List the fixed faces under 'fix'")
    if not cases:
        raise ValueError("List at least one load case under 'cases'")
    names = [c.get("name") for c in cases]
    if not all(names) or len(set(names)) != len(names):
        raise ValueError("Every load case needs its own name")
    return cases


def envelope(skins):
    """Worst stress at each surface point, and the case that causes it."""
    names = list(skins)
    first = skins[names[0]]
    if any(skin["points"] != first["points"] for skin in skins.values()):
        raise ValueError("The load cases were meshed differently")
    worst, governing, disp = [], [], []
    for i in range(len(first["points"])):
        name = max(names, key=lambda n: skins[n]["stress"][i])
        governing.append(name)
        worst.append(skins[name]["stress"][i])
        disp.append(skins[name]["disp"][i])
    return {**first, "stress": worst, "disp": disp, "governing": governing}


def run(step, spec):
    cases = check(spec)
    view = analyze({"type": "faces", "step": step})
    fix = select(view, spec["fix"])
    size = spec.get("size") or view["size"]
    summary, skins = [], {}
    for case in cases:
        try:
            out = analyze({
                "step": step,
                "size": size,
                "material": spec.get("material", "s235"),
                "fix": fix,
                "load": select(view, case.get("load") or []),
                "force": case.get("force") or [0, 0, 0],
                "pressure": case.get("pressure", 0),
                "gravity": case.get("gravity", False),
            })
        except ValueError as error:
            raise ValueError(f"Load case '{case['name']}': {error}") from error
        skins[case["name"]] = out["surface"]
        keys = ("maxDisplacement", "maxVonMises", "safetyFactor")
        summary.append({"name": case["name"], **{k: out[k] for k in keys}})
    worst = max(summary, key=lambda c: c["maxVonMises"])
    return {"cases": summary, "governing": worst["name"], "surface": envelope(skins)}


def main(argv=None):
    top = argparse.ArgumentParser(description="Run several load cases")
    top.add_argument("step")
    top.add_argument("cases", help="JSON file")
    top.add_argument("--vtk", help="write the worst-case surface for ParaView")
    args = top.parse_args(argv)
    try:
        with open(args.step) as f:
            step = f.read()
        with open(args.cases) as f:
            spec = json.load(f)
        result = run(step, spec)
        skin = result.pop("surface")
        if args.vtk:
            write_vtk(args.vtk, skin, "Load case envelope")
    except (ValueError, OSError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
