"""Typical room-temperature values. e and yield in MPa, rho in t/mm^3. Check your supplier's data sheet."""

def _m(name, e, nu, rho, strength):
    return {"name": name, "e": e, "nu": nu, "rho": rho, "yield": strength}


MATERIALS = {
    "s235": _m("Steel S235", 210000, 0.30, 7.85e-9, 235),
    "s355": _m("Steel S355", 210000, 0.30, 7.85e-9, 355),
    "ss304": _m("Stainless 304", 193000, 0.29, 8.00e-9, 215),
    "al6061": _m("Aluminium 6061-T6", 68900, 0.33, 2.70e-9, 276),
    "al7075": _m("Aluminium 7075-T6", 71700, 0.33, 2.81e-9, 503),
    "ti64": _m("Titanium Ti-6Al-4V", 113800, 0.34, 4.43e-9, 880),
    "brass": _m("Brass C360", 97000, 0.31, 8.50e-9, 124),
}
