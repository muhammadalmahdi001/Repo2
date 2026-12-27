"""Run the solvers without the browser.

    python python\\cli.py faces part.step
    python python\\cli.py static part.step --fix x-min --load x-max --force 0 0 -100 --vtk out.vtk
"""
import argparse, json, sys
import buckling
import expansion
from analysis import analyze
from export import write_csv, write_vtk
from materials import MATERIALS

AXES = {"x": 0, "y": 1, "z": 2}


def face_points(view):
    found = {}
    for tri, face in zip(view["triangles"], view["faceOf"]):
        found.setdefault(face, set()).update(tri)
    return {face: [view["points"][n] for n in ns] for face, ns in found.items()}


def select(view, specs):
    """Turn face numbers, or positions such as x-min and z-max, into face numbers."""
    faces = face_points(view)
    everything = view["points"]
    span = max(max(p[i] for p in everything) - min(p[i] for p in everything) for i in range(3))
    chosen = []
    for spec in specs:
        if spec.isdigit():
            if int(spec) not in faces:
                raise ValueError(f"There is no face {spec}")
            chosen.append(int(spec))
            continue
        axis, _, side = spec.lower().partition("-")
        if axis not in AXES or side not in ("min", "max"):
            raise ValueError(f"Bad face '{spec}'. Use a number or x-min, x-max, y-min ...")
        i = AXES[axis]
        target = (min if side == "min" else max)(p[i] for p in everything)
        matches = [
            face for face, pts in faces.items() if all(abs(p[i] - target) <= span * 1e-6 for p in pts)
        ]
        if not matches:
            raise ValueError(f"No flat face at {spec}")
        chosen += matches
    return sorted(set(chosen))


def parser():
    top = argparse.ArgumentParser(description="CADbook command-line solver (mm, N, MPa)")
    top.add_argument("analysis", choices=["faces", "static", "check", "modal", "buckling", "expansion"])
    top.add_argument("step", help="STEP file")
    top.add_argument("--fix", nargs="+", default=[], help="faces to hold")
    top.add_argument("--load", nargs="+", default=[], help="faces to load")
    top.add_argument("--force", nargs=3, type=float, default=[0, 0, 0], metavar=("FX", "FY", "FZ"))
    top.add_argument("--pressure", type=float, default=0)
    top.add_argument("--gravity", action="store_true")
    top.add_argument("--temperature", type=float, help="final temperature for expansion, deg C")
    top.add_argument("--material", choices=sorted(MATERIALS), default="s235")
    top.add_argument("--size", type=float, help="mesh size in mm")
    top.add_argument("--vtk", help="write the result surface for ParaView")
    top.add_argument("--csv", help="write the result surface as a table")
    return top


def solve(args):
    with open(args.step) as f:
        step = f.read()
    view = analyze({"type": "faces", "step": step})
    if args.analysis == "faces":
        faces = face_points(view)
        return {
            str(face): [round(sum(p[i] for p in pts) / len(pts), 3) for i in range(3)]
            for face, pts in sorted(faces.items())
        }
    if args.analysis == "expansion" and args.temperature is None:
        raise ValueError("Give --temperature")
    request = {
        "type": args.analysis,
        "step": step,
        "material": args.material,
        "size": view["size"] if args.size is None else args.size,
        "fix": select(view, args.fix),
        "load": select(view, args.load),
        "force": args.force,
        "pressure": args.pressure,
        "gravity": args.gravity,
        "temperature": args.temperature,
    }
    if not request["fix"]:
        raise ValueError("Give at least one face with --fix")
    solver = {"buckling": buckling.run, "expansion": expansion.run}.get(args.analysis, analyze)
    return solver(request)


def main(argv=None):
    args = parser().parse_args(argv)
    try:
        result = solve(args)
        skin = result.pop("surface", None)
        if (args.vtk or args.csv) and not skin:
            raise ValueError(f"{args.analysis} has no result surface to export")
        if args.vtk:
            write_vtk(args.vtk, skin)
        if args.csv:
            write_csv(args.csv, skin)
    except (ValueError, OSError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
