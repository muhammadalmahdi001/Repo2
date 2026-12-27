"""Face preview, static, mesh check and natural-frequency analysis."""
import math, os, shutil, subprocess, tempfile
import geometry
import loads
from materials import MATERIALS
from solve import deck
from stress import nodal, von_mises

FACES = ((0, 2, 1), (0, 1, 3), (1, 2, 3), (2, 0, 3))


def run_ccx(text, folder):
    ccx = os.environ.get("CCX") or shutil.which("ccx")
    if not ccx:
        raise ValueError("CalculiX (ccx) not found. Set CCX to its full path.")
    with open(os.path.join(folder, "job.inp"), "w") as f:
        f.write(text)
    done = subprocess.run([ccx, "-i", "job"], cwd=folder, capture_output=True, text=True, timeout=900)
    dat = os.path.join(folder, "job.dat")
    if done.returncode or not os.path.exists(dat):
        raise ValueError("CalculiX failed: " + done.stdout[-500:])
    with open(dat) as f:
        return f.read()


def tet_volume(nodes, tet):
    a, b, c, d = (nodes[n] for n in tet[:4])
    u, v, w = ([p[i] - a[i] for i in range(3)] for p in (b, c, d))
    cross = (v[1] * w[2] - v[2] * w[1], v[2] * w[0] - v[0] * w[2], v[0] * w[1] - v[1] * w[0])
    return abs(sum(u[i] * cross[i] for i in range(3))) / 6


def frequencies(dat):
    found, reading = [], False
    for line in dat.splitlines():
        if "E I G E N V A L U E" in line:
            reading = True
        elif "P A R T I C I P" in line:
            break
        f = line.split()
        if reading and len(f) == 5 and f[0].isdigit():
            found.append(float(f[3]))
    return found


def fields(dat):
    """Displacements by node and stress tensors by element."""
    mode, disp, tensors = None, {}, {}
    for line in dat.splitlines():
        low, f = line.lower(), line.split()
        if "displacements" in low:
            mode = "u"
        elif "stresses" in low:
            mode = "s"
        elif mode == "u" and len(f) == 4:
            disp[int(f[0])] = [float(v) for v in f[1:]]
        elif mode == "s" and len(f) >= 8:
            tensors.setdefault(int(f[0]), []).append([float(v) for v in f[2:8]])
    return disp, tensors


def surface(nodes, tets, disp, stress):
    """Outer triangles, with each corner's stress averaged over the elements that share it."""
    seen, at_node = {}, {}
    for number, tet in enumerate(tets, 1):
        values = stress[number]
        mean = sum(values) / len(values)
        for n in tet[:4]:
            at_node.setdefault(n, []).append(mean)
        for face in FACES:
            tri = [tet[i] for i in face]
            key = tuple(sorted(tri))
            seen[key] = None if key in seen else tri
    index, out = {}, {"points": [], "disp": [], "stress": [], "triangles": []}
    for tri in filter(None, seen.values()):
        for n in tri:
            if n not in index:
                index[n] = len(index)
                out["points"].append(nodes[n])
                out["disp"].append(disp[n])
                out["stress"].append(sum(at_node[n]) / len(at_node[n]))
        out["triangles"].append([index[n] for n in tri])
    return out


def stressed(nodes, tets, disp, tensors):
    """Result surface and peak von Mises stress, with stresses carried out to the corner nodes.

    Integration points sit inside the elements, so their values alone read low on a surface.
    The peak is the larger of the two. At sharp or clamped edges it keeps rising with a finer mesh.
    """
    sampled = {n: [von_mises(t) for t in values] for n, values in tensors.items()}
    corners = {n: von_mises(t) for n, t in nodal(tets, tensors).items()}
    skin = surface(nodes, tets, disp, sampled)
    at_point = {tuple(nodes[n]): value for n, value in corners.items()}
    skin["stress"] = [at_point[tuple(p)] for p in skin["points"]]
    peak = max(max(corners.values()), max(max(v) for v in sampled.values()))
    return skin, peak


def mesh_check(req):
    """Solve again with a finer mesh and report how far the answers move."""
    coarse = analyze({**req, "type": "static"})
    fine = analyze({**req, "type": "static", "size": float(req["size"]) * 0.7})
    change = {k: 100 * (fine[k] - coarse[k]) / fine[k] for k in ("maxDisplacement", "maxVonMises") if fine[k]}
    return {**fine, "check": {"coarseElements": coarse["elements"], "change": change}}


def analyze(req):
    if req.get("type") == "check":
        return mesh_check(req)
    with tempfile.TemporaryDirectory() as folder:
        step = os.path.join(folder, "part.step")
        with open(step, "w") as f:
            f.write(req["step"])
        if req.get("type") == "faces":
            return geometry.preview(step)
        material = MATERIALS[req.get("material", "s235")]
        size = float(req["size"])
        if size <= 0:
            raise ValueError("Mesh size must be above zero")
        modal = req.get("type") == "modal"
        force = [0.0, 0.0, 0.0] if modal else [float(v) for v in req["force"]]
        pressure = 0.0 if modal else float(req.get("pressure") or 0)
        gravity = not modal and bool(req.get("gravity"))
        fix, load = req["fix"], req.get("load") or []
        if not modal:
            if not (any(force) or pressure or gravity):
                raise ValueError("Enter a force or a pressure, or turn on self-weight")
            if (any(force) or pressure) and not load:
                raise ValueError("Click at least one face to load")
        if modal or not (any(force) or pressure):
            load = []
        if set(fix) & set(load):
            raise ValueError("A face cannot be both fixed and loaded")
        nodes, tets, fixed, loaded = geometry.mesh(step, size, fix, load or fix)
        text = deck(nodes, tets, fixed, loaded, force, material["e"], material["nu"])
        text = text.replace("*SOLID SECTION", f"*DENSITY\n{material['rho']}\n*SOLID SECTION")
        if not any(force):
            text = text.replace("*CLOAD\n", "")
        if modal:
            text = text.split("*STEP")[0] + "*STEP\n*FREQUENCY\n6\n*END STEP\n"
        else:
            text = loads.apply(text, tets, loaded, pressure, gravity)
        dat = run_ccx(text, folder)
    mass = sum(tet_volume(nodes, t) for t in tets) * material["rho"] * 1000
    out = {"nodes": len(nodes), "elements": len(tets), "massKg": mass, "material": material["name"]}
    if modal:
        return {**out, "frequencies": frequencies(dat)}
    disp, tensors = fields(dat)
    skin, peak = stressed(nodes, tets, disp, tensors)
    return {
        **out,
        "maxDisplacement": max(math.hypot(*u) for u in disp.values()),
        "maxVonMises": peak,
        "safetyFactor": material["yield"] / peak if peak else None,
        "surface": skin,
    }
