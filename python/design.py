"""Make parts, study meshes and size dimensions from Command Prompt.

    python python\\design.py make plate plate.step hole=12
    python python\\design.py converge plate.step --fix x-min --load x-max --pressure -50
    python python\\design.py size bar height 4 30 --fix x-min --load x-max --force 0 0 -100 --deflection 1
"""
import argparse, json, sys
import study
from materials import MATERIALS
from parts import PARTS


def dimensions(pairs):
    found = {}
    for pair in pairs:
        name, sep, value = pair.partition("=")
        if not sep:
            raise ValueError(f"Write dimensions as name=value, not '{pair}'")
        found[name] = float(value)
    return found


def parser():
    top = argparse.ArgumentParser(description="CADbook design tools (mm, N, MPa)")
    commands = top.add_subparsers(dest="command", required=True)
    make = commands.add_parser("make", help="write a standard part as STEP")
    make.add_argument("part", choices=sorted(PARTS))
    make.add_argument("output")
    make.add_argument("dims", nargs="*")
    converge = commands.add_parser("converge", help="solve on three meshes")
    converge.add_argument("step")
    size = commands.add_parser("size", help="find the smallest dimension that is safe")
    size.add_argument("part", choices=sorted(PARTS))
    size.add_argument("name", help="dimension to change")
    size.add_argument("low", type=float)
    size.add_argument("high", type=float)
    size.add_argument("--dims", nargs="+", default=[])
    size.add_argument("--safety", type=float, default=2.0)
    size.add_argument("--deflection", type=float, help="largest movement allowed, mm")
    for command in (converge, size):
        command.add_argument("--fix", nargs="+", required=True)
        command.add_argument("--load", nargs="+", required=True)
        command.add_argument("--force", nargs=3, type=float, default=[0, 0, 0])
        command.add_argument("--pressure", type=float, default=0, help="negative pulls")
        command.add_argument("--material", choices=sorted(MATERIALS), default="s235")
        command.add_argument("--mesh", type=float, help="mesh size in mm")
    return top


def run(args):
    if args.command == "make":
        text = PARTS[args.part](**dimensions(args.dims))
        with open(args.output, "w") as f:
            f.write(text)
        return {"written": args.output}
    loads = {"force": args.force, "pressure": args.pressure, "material": args.material}
    if not (any(args.force) or args.pressure):
        raise ValueError("Give --force or --pressure")
    if args.command == "converge":
        with open(args.step) as f:
            step = f.read()
        return study.converge(study.request_for(step, args.fix, args.load, args.mesh, **loads))
    return study.size_part(
        PARTS[args.part], args.name, args.low, args.high, args.fix, args.load, loads,
        safety=args.safety, deflection=args.deflection, mesh=args.mesh, **dimensions(args.dims),
    )


def main(argv=None):
    args = parser().parse_args(argv)
    try:
        print(json.dumps(run(args), indent=2))
    except (ValueError, TypeError, OSError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
