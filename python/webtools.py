"""Browser requests for the design page: faces are chosen by position, such as x-min."""
import expansion
import strength
import study
from analysis import analyze
from parts import PARTS


def number(req, key, default=None):
    value = req.get(key)
    if value in (None, ""):
        if default is None:
            raise ValueError(f"Enter a value for {key}")
        return default
    return float(value)


def dimensions(req):
    return {name: float(value) for name, value in (req.get("dims") or {}).items() if value != ""}


def maker(req):
    if req.get("part") not in PARTS:
        raise ValueError("Choose a part")
    return PARTS[req["part"]]


def loading(req):
    force = [float(v or 0) for v in req.get("force") or [0, 0, 0]]
    pressure = number(req, "pressure", 0.0)
    if not (any(force) or pressure):
        raise ValueError("Enter a force or a pressure")
    return {"force": force, "pressure": pressure, "material": req.get("material", "s235")}


def make(req):
    step = maker(req)(**dimensions(req))
    return {"step": step, "preview": analyze({"type": "faces", "step": step})}


def converge(req):
    mesh = number(req, "size", 0.0) or None
    request = study.request_for(req["step"], req["fix"], req["load"], mesh, **loading(req))
    return study.converge(request)


def size(req):
    return study.size_part(
        maker(req),
        req["name"],
        number(req, "low"),
        number(req, "high"),
        req["fix"],
        req["load"],
        loading(req),
        safety=number(req, "safety", 2.0),
        deflection=number(req, "deflection", 0.0) or None,
        mesh=number(req, "size", 0.0) or None,
        **dimensions(req),
    )


def expand(req):
    mesh = number(req, "size", 0.0) or None
    request = study.request_for(req["step"], req["fix"], [], mesh, material=req.get("material", "s235"))
    return expansion.run({**request, "temperature": number(req, "temperature")})


def strength_check(req):
    return strength.run(req["step"], req.get("spec") or {})


HANDLERS = {"strength": strength_check, "make": make, "converge": converge, "size": size, "expansion": expand}
