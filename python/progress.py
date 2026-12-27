"""Live progress from a solve.

The worker writes one tagged JSON line per event to its standard output. jobs.Runner reads them and
server.py relays them to the browser, so the person sees meshing, the CalculiX log and the stage they
are in while the solve is still running. Lines without the tag (library noise) are ignored.
"""
import json, os, shutil, subprocess, sys, time

PREFIX = "@@cadbook "
MAX_LOG_EVENTS = 300  # a long CalculiX run must not flood the browser


def emit(kind, **fields):
    sys.stdout.write(PREFIX + json.dumps({"kind": kind, "t": round(time.time(), 3), **fields}) + "\n")
    sys.stdout.flush()


def parse(line):
    """The event in a worker output line, or None for anything else."""
    line = line.rstrip("\r\n")
    if not line.startswith(PREFIX):
        return None
    try:
        event = json.loads(line[len(PREFIX):])
    except ValueError:
        return None
    return event if isinstance(event, dict) and "kind" in event else None


def find_ccx():
    """Full path of CalculiX from CCX or the search path, or None."""
    wanted = os.environ.get("CCX")
    if wanted:
        return wanted if os.path.isfile(wanted) else shutil.which(wanted)
    return shutil.which("ccx")


def environment():
    """What this computer has, for the start-up check and the Settings page."""
    try:
        import gmsh

        mesher = getattr(gmsh, "__version__", "installed")
    except ImportError:
        mesher = None
    return {"ccx": find_ccx(), "ccxSet": bool(os.environ.get("CCX")), "gmsh": mesher, "python": sys.version.split()[0]}


def streaming_ccx(text, folder):
    """Same job as analysis.run_ccx, but every CalculiX output line is reported as it appears."""
    ccx = find_ccx()
    if not ccx:
        raise ValueError("CalculiX (ccx) not found. Set CCX to its full path.")
    with open(os.path.join(folder, "job.inp"), "w") as f:
        f.write(text)
    emit("stage", name="solve", label="CalculiX is solving")
    process = subprocess.Popen(
        [ccx, "-i", "job"],
        cwd=folder,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        text=True,
        errors="replace",
    )
    tail, sent = [], 0
    for line in process.stdout:
        line = line.strip()
        if not line:
            continue
        tail = (tail + [line])[-40:]
        if sent < MAX_LOG_EVENTS:
            emit("log", line=line[:300])
            sent += 1
    code = process.wait()
    dat = os.path.join(folder, "job.dat")
    if code or not os.path.exists(dat):
        raise ValueError("CalculiX failed: " + "\n".join(tail)[-500:])
    emit("stage", name="results", label="Reading the results")
    with open(dat) as f:
        return f.read()


def install():
    """Make every solver in this process report progress. Safe to call twice."""
    import analysis, buckling, expansion, geometry, thermal

    if getattr(geometry.mesh, "reports", False):
        return
    mesh = geometry.mesh
    count = [0]

    def meshing(step, size, *args, **kwargs):
        count[0] += 1
        emit("stage", name="mesh", label=f"Meshing with Gmsh, element size {float(size):g} mm", run=count[0])
        began = time.time()
        out = mesh(step, size, *args, **kwargs)
        emit("meshed", nodes=len(out[0]), elements=len(out[1]), seconds=round(time.time() - began, 2), run=count[0])
        return out

    meshing.reports = True
    geometry.mesh = meshing
    for module in (analysis, buckling, expansion, thermal):
        module.run_ccx = streaming_ccx
