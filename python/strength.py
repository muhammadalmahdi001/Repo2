"""Static strength check with directional supports, reactions, principal stresses and fatigue.

    python python\\strength.py part.step job.json --vtk result.vtk

job.json:
    {"material": "s235", "size": 5,
     "supports": [{"faces": ["x-min"], "directions": "x"},
                  {"faces": ["y-min"], "directions": "y"},
                  {"faces": ["z-min"], "directions": "z"}],
     "load": ["x-max"], "force": [1000, 0, 0],
     "torque": {"faces": ["x-max"], "axis": "x", "value": 5000},
     "probes": [[50, 5, 10]],
     "fatigue": {"ratio": -1, "surface": "machined"}}

A support holds only the directions listed, so "x" on a face is a roller or symmetry plane.
"""
import argparse, json, math, os, sys, tempfile
import gmsh
import fatigue
import geometry
import loads
import stress
import traction
from analysis import analyze, run_ccx, surface, tet_volume
from cli import select
from export import write_vtk
from materials import MATERIALS
from solve import area, deck

DOF = {"x": 1, "y": 2, "z": 3}
GRAVITY = 9810.0


def mesh(step_path, size, groups):
    """Tet10 mesh, plus the 6-node triangles of each group of face numbers."""
    with geometry.opened(step_path):
        gmsh.option.setNumber("Mesh.MeshSizeMax", size)
        gmsh.model.mesh.generate(3)
        gmsh.model.mesh.setOrder(2)
        _, conn = gmsh.model.mesh.getElementsByType(11)
        tets = [[int(n) for n in conn[i : i + 10]] for i in range(0, len(conn), 10)]
        triangles = [[t for face in faces for t in geometry.triangles(face, 9, 6)] for faces in groups]
        return geometry.node_map(), tets, triangles


def held(supports, triangles):
    """Node number -> set of restrained degrees of freedom."""
    found = {}
    for support, tris in zip(supports, triangles):
        for tri in tris:
            for node in tri:
                found.setdefault(node, set()).update(DOF[d] for d in support["directions"])
    return found


def check_supports(supports):
    if not supports:
        raise ValueError("List at least one support")
    for support in supports:
        directions = support.get("directions", "xyz")
        if not directions or not set(directions) <= set(DOF):
            raise ValueError("Support directions use only the letters x, y and z")
        if not support.get("faces"):
            raise ValueError("Every support needs at least one face")
    restrained = {d for s in supports for d in s.get("directions", "xyz")}
    if restrained != set(DOF):
        free = ", ".join(sorted(set(DOF) - restrained))
        raise ValueError(f"Nothing holds the part along {free}")


def build(nodes, tets, supports, support_tris, loaded, pressure, gravity, material, point_loads):
    fixed = [t for tris in support_tris for t in tris]
    text = deck(nodes, tets, fixed, loaded or fixed, [0, 0, 0], material["e"], material["nu"])
    restraints = held(supports, support_tris)
    lines = [f"{n}, {d}, {d}" for n in sorted(restraints) for d in sorted(restraints[n])]
    text = text.replace("*BOUNDARY\nFIX, 1, 3", "\n".join(["*BOUNDARY", *lines]))
    text = text.replace("*SOLID SECTION", f"*DENSITY\n{material['rho']}\n*SOLID SECTION")
    cards = [
        f"{n}, {d + 1}, {f[d]:.9g}" for n, f in sorted(point_loads.items()) for d in range(3) if f[d]
    ]
    text = text.replace("*CLOAD\n", "".join(f"{line}\n" for line in (["*CLOAD", *cards] if cards else [])))
    text = loads.apply(text, tets, loaded, pressure, gravity)
    # Reactions are printed first so that the displacement and stress blocks stay last.
    return text.replace("*NODE PRINT, NSET=ALL", "*NODE PRINT, NSET=FIX\nRF\n*NODE PRINT, NSET=ALL"), restraints


def parse(dat):
    """Reaction forces and displacements by node, and stress tensors by element."""
    block, forces, disp, tensors = None, {}, {}, {}
    for line in dat.splitlines():
        low, f = line.lower(), line.split()
        if low.lstrip().startswith("forces"):
            block = "rf"
        elif "displacements" in low:
            block = "u"
        elif "stresses" in low:
            block = "s"
        elif block == "rf" and len(f) == 4:
            forces[int(f[0])] = [float(v) for v in f[1:]]
        elif block == "u" and len(f) == 4:
            disp[int(f[0])] = [float(v) for v in f[1:]]
        elif block == "s" and len(f) >= 8:
            tensors.setdefault(int(f[0]), []).append([float(v) for v in f[2:8]])
    return forces, disp, tensors


def reactions(forces, restraints, external):
    """CalculiX prints RF as reaction plus any load on that node, so the load is taken off."""
    total = [0.0, 0.0, 0.0]
    for node, values in forces.items():
        load = external.get(node, (0.0, 0.0, 0.0))
        for dof in restraints.get(node, ()):
            total[dof - 1] += values[dof - 1] - load[dof - 1]
    return total


def nodal_loads(nodes, tets, loaded, force, pressure, gravity, rho):
    """Consistent nodal forces in N. Exact for flat faces and straight-sided elements."""
    found = {}

    def add(node, vector, scale):
        old = found.setdefault(node, [0.0, 0.0, 0.0])
        for i in range(3):
            old[i] += vector[i] * scale

    if any(force):
        total = sum(area(nodes, t) for t in loaded)
        for tri in loaded:
            for node in tri[3:]:
                add(node, force, area(nodes, tri) / 3 / total)
    if pressure:
        midside = {frozenset(t[:3]): t[3:] for t in loaded}
        for tet in tets:
            for corners in loads.SIDES:
                face = [tet[i] for i in corners]
                for node in midside.get(frozenset(face), ()):
                    add(node, push(nodes, face, tet), pressure / 3)
    if gravity:
        for tet in tets:
            weight = [0.0, 0.0, -rho * GRAVITY * tet_volume(nodes, tet)]
            for i, node in enumerate(tet):  # tet10: corners take -1/20, midsides 1/5
                add(node, weight, -0.05 if i < 4 else 0.2)
    return found


def push(nodes, face, tet):
    """Area vector of a flat element face, pointing into its element."""
    p, q, r = (nodes[n] for n in face)
    u = [q[i] - p[i] for i in range(3)]
    v = [r[i] - p[i] for i in range(3)]
    area = [(u[1] * v[2] - u[2] * v[1]) / 2, (u[2] * v[0] - u[0] * v[2]) / 2, (u[0] * v[1] - u[1] * v[0]) / 2]
    other = nodes[next(n for n in tet[:4] if n not in face)]
    inside = sum(area[i] * (other[i] - p[i]) for i in range(3)) > 0
    return area if inside else [-a for a in area]


def fatigue_check(tensors, options, key, yield_strength):
    """Worst Goodman point for a load cycling between R times the load and the load."""
    ratio = float(options.get("ratio", -1))
    limit = fatigue.endurance(key, options.get("surface", "machined"), float(options.get("factor", 1)))
    ultimate = fatigue.ULTIMATE[key]
    worst = None
    for values in tensors.values():
        for tensor in values:
            amplitude, mean = fatigue.cycle(stress.signed_von_mises(tensor), ratio)
            factors = fatigue.safety(amplitude, mean, limit, ultimate, yield_strength)
            if factors["goodman"] is not None and (not worst or factors["goodman"] < worst["goodman"]):
                cycles = fatigue.life(amplitude, mean, limit, ultimate)
                worst = {**factors, "amplitude": amplitude, "mean": mean, "cycles": cycles}
    return {"ratio": ratio, "enduranceLimit": limit, **(worst or {})}


def merge(*sets):
    """Add up several sets of nodal forces."""
    total = {}
    for found in sets:
        for node, vector in found.items():
            old = total.setdefault(node, [0.0, 0.0, 0.0])
            for i in range(3):
                old[i] += vector[i]
    return total


def probe(skin, where):
    """Result at the surface mesh point nearest to each requested position."""
    out = []
    for target in where:
        if len(target) != 3:
            raise ValueError("Each probe is [x, y, z]")
        at = [float(v) for v in target]
        i = min(range(len(skin["points"])), key=lambda k: math.dist(skin["points"][k], at))
        out.append({
            "asked": at,
            "point": skin["points"][i],
            "distance": math.dist(skin["points"][i], at),
            "displacement": skin["disp"][i],
            "vonMises": skin["stress"][i],
        })
    return out


def run(step, spec):
    supports = [{"directions": "xyz", **s} for s in spec.get("supports") or []]
    check_supports(supports)
    key = spec.get("material", "s235")
    if key not in MATERIALS:
        raise ValueError("Unknown material")
    material = MATERIALS[key]
    force = [float(v) for v in spec.get("force") or [0, 0, 0]]
    pressure = float(spec.get("pressure") or 0)
    gravity = bool(spec.get("gravity"))
    twist = spec.get("torque") or {}
    moment = float(twist.get("value") or 0)
    if not (any(force) or pressure or gravity or moment):
        raise ValueError("Enter a force, pressure or torque, or turn on self-weight")
    view = analyze({"type": "faces", "step": step})
    size = float(spec.get("size") or view["size"])
    if size <= 0:
        raise ValueError("Mesh size must be above zero")
    groups = [select(view, [str(f) for f in s["faces"]]) for s in supports]
    load = select(view, [str(f) for f in spec.get("load") or []]) if any(force) or pressure else []
    if (any(force) or pressure) and not load:
        raise ValueError("List the loaded faces under 'load'")
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "part.step")
        with open(path, "w") as f:
            f.write(step)
        turned = select(view, [str(f) for f in twist.get("faces") or []]) if moment else []
        nodes, tets, triangles = mesh(path, size, [*groups, load, turned])
        twisted = triangles.pop()
        loaded = triangles.pop()
        applied_force = nodal_loads(nodes, tets, loaded, force, 0, False, material["rho"])
        if moment:
            applied_force = merge(applied_force, traction.torque(nodes, twisted, twist.get("axis"), moment))
        text, restraints = build(
            nodes, tets, supports, triangles, loaded, pressure, gravity, material, applied_force
        )
        forces, disp, tensors = parse(run_ccx(text, folder))
    every = [t for values in tensors.values() for t in values]
    corners = stress.nodal(tets, tensors)
    sampled = max(stress.von_mises(t) for t in every)
    # Integration points sit inside the elements, so the surface value can be higher. Use the worst.
    peak = max(sampled, max(stress.von_mises(t) for t in corners.values()))
    every += corners.values()
    shear = max(stress.tresca(t) for t in every)
    spread = nodal_loads(nodes, tets, loaded, [0, 0, 0], pressure, gravity, material["rho"])
    external = merge(applied_force, spread)
    react = reactions(forces, restraints, external)
    push_total = [sum(v[i] for v in external.values()) for i in range(3)]
    # A pure torque has no resultant force, so compare with the size of the forces applied.
    scale = sum(math.hypot(*v) for v in external.values()) or 1.0
    mises = {n: [stress.von_mises(t) for t in values] for n, values in tensors.items()}
    out = {
        "nodes": len(nodes),
        "elements": len(tets),
        "material": material["name"],
        "maxDisplacement": max(math.hypot(*u) for u in disp.values()),
        "maxVonMises": peak,
        "maxVonMisesSampled": sampled,
        "maxPrincipal": max(stress.principal(t)[0] for t in every),
        "minPrincipal": min(stress.principal(t)[2] for t in every),
        "maxTresca": shear,
        "safetyVonMises": material["yield"] / peak if peak else None,
        "safetyTresca": material["yield"] / shear if shear else None,
        "applied": push_total,
        "reaction": react,
        "imbalance": math.hypot(*(react[i] + push_total[i] for i in range(3))) / scale,
        "surface": surface(nodes, tets, disp, mises),
    }
    # Colour and probe the surface with the extrapolated corner values.
    at_point = {tuple(nodes[n]): stress.von_mises(t) for n, t in corners.items()}
    out["surface"]["stress"] = [at_point[tuple(p)] for p in out["surface"]["points"]]
    if spec.get("probes"):
        out["probes"] = probe(out["surface"], spec["probes"])
    if "fatigue" in spec:
        out["fatigue"] = fatigue_check(tensors, spec["fatigue"] or {}, key, material["yield"])
    return out


def main(argv=None):
    top = argparse.ArgumentParser(description="Strength and fatigue check (mm, N, MPa)")
    top.add_argument("step")
    top.add_argument("job", help="JSON file")
    top.add_argument("--vtk", help="write the result surface for ParaView")
    args = top.parse_args(argv)
    try:
        with open(args.step) as f:
            step = f.read()
        with open(args.job) as f:
            spec = json.load(f)
        result = run(step, spec)
        skin = result.pop("surface")
        if args.vtk:
            write_vtk(args.vtk, skin, "Strength check")
    except (ValueError, OSError) as error:
        print(f"Error: {error}", file=sys.stderr)
        return 1
    print(json.dumps(result, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
