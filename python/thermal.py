"""Steady heat conduction. Units: mm, mW, deg C. k in W/(m K) equals mW/(mm K)."""
import os, tempfile
import geometry
from analysis import run_ccx, surface
from loads import pressure_cards
from solve import area

CONDUCTIVITY = {"s235": 50, "s355": 45, "ss304": 16.2, "al6061": 167, "al7075": 130, "ti64": 6.7, "brass": 115}


def node_set(name, tris):
    return [f"*NSET, NSET={name}", *[f"{n}," for n in sorted({n for t in tris for n in t})]]


def deck(nodes, tets, hot, cold, k, cold_temp, hot_temp=None, power=None):
    out = ["*NODE, NSET=ALL"]
    out += [f"{n}, {p[0]:.9g}, {p[1]:.9g}, {p[2]:.9g}" for n, p in nodes.items()]
    out.append("*ELEMENT, TYPE=C3D10, ELSET=BODY")
    for i, t in enumerate(tets, 1):
        out.append(f"{i}, " + ", ".join(map(str, t[:8] + [t[9], t[8]])))
    out += node_set("COLD", cold) + node_set("HOT", hot)
    out += ["*MATERIAL, NAME=M", "*CONDUCTIVITY", f"{k}", "*SOLID SECTION, ELSET=BODY, MATERIAL=M"]
    out += ["*STEP", "*HEAT TRANSFER, STEADY STATE", "*BOUNDARY", f"COLD, 11, 11, {cold_temp}"]
    if power is None:
        out.append(f"HOT, 11, 11, {hot_temp}")
    else:
        flux = power * 1000 / sum(area(nodes, t) for t in hot)
        # DFLUX numbers faces like DLOAD does, with S in place of P.
        cards = pressure_cards(tets, hot, flux)
        out += ["*DFLUX", *[c.replace(", P", ", S") for c in cards]]
    out += ["*NODE PRINT, NSET=ALL", "NT", "*END STEP"]
    return "\n".join(out) + "\n"


def temperatures(dat):
    found, reading = {}, False
    for line in dat.splitlines():
        f = line.split()
        if "temperatures" in line.lower():
            reading = True
        elif reading and len(f) == 2 and f[0].isdigit():
            found[int(f[0])] = float(f[1])
    return found


def run(req):
    k = CONDUCTIVITY[req.get("material", "s235")]
    size = float(req["size"])
    if size <= 0:
        raise ValueError("Mesh size must be above zero")
    hot, cold = req.get("load") or [], req.get("fix") or []
    if not hot or not cold:
        raise ValueError("Click at least one hot face and one cold face")
    if set(hot) & set(cold):
        raise ValueError("A face cannot be both hot and cold")
    by_power = req.get("mode") == "power"
    with tempfile.TemporaryDirectory() as folder:
        step = os.path.join(folder, "part.step")
        with open(step, "w") as f:
            f.write(req["step"])
        nodes, tets, cold_tris, hot_tris = geometry.mesh(step, size, cold, hot)
        value = float(req["value"])
        extra = {"power": value} if by_power else {"hot_temp": value}
        text = deck(nodes, tets, hot_tris, cold_tris, k, float(req["cold"]), **extra)
        temps = temperatures(run_ccx(text, folder))
    low, high = min(temps.values()), max(temps.values())
    # Carry each node's temperature through the surface builder, then use it as the colour value.
    carried = {n: [t - low, 0.0, 0.0] for n, t in temps.items()}
    skin = surface(nodes, tets, carried, {i: [0.0] for i in range(1, len(tets) + 1)})
    skin["stress"] = [u[0] for u in skin["disp"]]
    skin["disp"] = [[0.0, 0.0, 0.0] for _ in skin["points"]]
    return {"minTemp": low, "maxTemp": high, "elements": len(tets), "surface": skin}
