"""Static analysis of a STEP solid: Gmsh tet10 mesh, CalculiX solve. Units: mm, N, MPa."""
import math, os, shutil, subprocess, tempfile
import gmsh

AXES = {"x": 0, "y": 1, "z": 2}


def mesh(step_path, size, fix, load):
    gmsh.initialize(interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.model.occ.importShapes(step_path)
        gmsh.model.occ.synchronize()
        gmsh.option.setNumber("Mesh.MeshSizeMax", size)
        gmsh.model.mesh.generate(3)
        gmsh.model.mesh.setOrder(2)
        tags, xyz, _ = gmsh.model.mesh.getNodes()
        nodes = {int(t): tuple(xyz[3 * i : 3 * i + 3]) for i, t in enumerate(tags)}
        _, conn = gmsh.model.mesh.getElementsByType(11)
        tets = [[int(n) for n in conn[i : i + 10]] for i in range(0, len(conn), 10)]
        box = gmsh.model.getBoundingBox(-1, -1)

        def end_faces(spec):
            axis, side = spec.split("-")
            a = AXES[axis]
            target = box[a] if side == "min" else box[a + 3]
            tris = []
            for _, s in gmsh.model.getEntities(2):
                b = gmsh.model.getBoundingBox(2, s)
                if abs(b[a] - target) < 1e-3 and abs(b[a + 3] - target) < 1e-3:
                    for kind, _, ns in zip(*gmsh.model.mesh.getElements(2, s)):
                        if kind == 9:
                            tris += [[int(n) for n in ns[i : i + 6]] for i in range(0, len(ns), 6)]
            if not tris:
                raise ValueError(f"No flat face at {spec}")
            return tris

        return nodes, tets, end_faces(fix), end_faces(load)
    finally:
        gmsh.finalize()


def area(nodes, tri):
    p, q, r = (nodes[n] for n in tri[:3])
    u = [q[i] - p[i] for i in range(3)]
    v = [r[i] - p[i] for i in range(3)]
    c = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    return math.hypot(*c) / 2


def deck(nodes, tets, fixed, loaded, force, e, nu):
    total = sum(area(nodes, t) for t in loaded)
    share = {}
    for t in loaded:  # uniform traction on a 6-node triangle goes to the midside nodes
        for n in t[3:]:
            share[n] = share.get(n, 0) + area(nodes, t) / 3 / total
    out = ["*NODE, NSET=ALL"]
    out += [f"{n}, {p[0]:.9g}, {p[1]:.9g}, {p[2]:.9g}" for n, p in nodes.items()]
    out.append("*ELEMENT, TYPE=C3D10, ELSET=BODY")
    for i, t in enumerate(tets, 1):
        c = t[:8] + [t[9], t[8]]  # Gmsh and CalculiX order the last two edges differently
        out.append(f"{i}, " + ", ".join(map(str, c)))
    out.append("*NSET, NSET=FIX")
    out += [f"{n}," for n in sorted({n for t in fixed for n in t})]
    out += ["*MATERIAL, NAME=M", "*ELASTIC", f"{e}, {nu}"]
    out += ["*SOLID SECTION, ELSET=BODY, MATERIAL=M", "*BOUNDARY", "FIX, 1, 3"]
    out += ["*STEP", "*STATIC", "*CLOAD"]
    out += [f"{n}, {d + 1}, {force[d] * w:.9g}" for n, w in share.items() for d in range(3) if force[d]]
    out += ["*NODE PRINT, NSET=ALL", "U", "*EL PRINT, ELSET=BODY", "S", "*END STEP"]
    return "\n".join(out) + "\n"


def results(dat):
    mode, umax, smax = None, 0.0, 0.0
    for line in dat.splitlines():
        low, f = line.lower(), line.split()
        if "displacements" in low:
            mode = "u"
        elif "stresses" in low:
            mode = "s"
        elif mode == "u" and len(f) == 4:
            umax = max(umax, math.hypot(*map(float, f[1:])))
        elif mode == "s" and len(f) >= 8:
            x, y, z, xy, xz, yz = map(float, f[2:8])
            vm = math.sqrt(0.5 * ((x - y) ** 2 + (y - z) ** 2 + (z - x) ** 2) + 3 * (xy**2 + xz**2 + yz**2))
            smax = max(smax, vm)
    return {"maxDisplacement": umax, "maxVonMises": smax}


def solve(step_text, size, fix, load, force, e=210000.0, nu=0.3):
    ccx = os.environ.get("CCX") or shutil.which("ccx")
    if not ccx:
        raise ValueError("CalculiX (ccx) not found. Install it or set CCX to its path.")
    with tempfile.TemporaryDirectory() as d:
        step = os.path.join(d, "part.step")
        with open(step, "w") as f:
            f.write(step_text)
        nodes, tets, fixed, loaded = mesh(step, size, fix, load)
        with open(os.path.join(d, "job.inp"), "w") as f:
            f.write(deck(nodes, tets, fixed, loaded, force, e, nu))
        run = subprocess.run([ccx, "-i", "job"], cwd=d, capture_output=True, text=True, timeout=600)
        dat = os.path.join(d, "job.dat")
        if run.returncode or not os.path.exists(dat):
            raise ValueError("CalculiX failed: " + run.stdout[-500:])
        with open(dat) as f:
            return {"nodes": len(nodes), "elements": len(tets), **results(f.read())}
