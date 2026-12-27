"""Pressure and self-weight cards for the CalculiX deck. Units: MPa, mm/s^2."""

# Corner positions of the four faces of a C3D10 element, in CalculiX order P1 to P4.
SIDES = ((0, 1, 2), (0, 3, 1), (1, 3, 2), (2, 3, 0))


def pressure_cards(tets, loaded, pressure):
    """A positive pressure pushes into the part."""
    wanted = {frozenset(t[:3]) for t in loaded}
    lines = []
    for number, tet in enumerate(tets, 1):
        for side, corners in enumerate(SIDES, 1):
            if frozenset(tet[i] for i in corners) in wanted:
                lines.append(f"{number}, P{side}, {pressure:.9g}")
    return lines


def gravity_cards():
    return ["BODY, GRAV, 9810., 0., 0., -1."]


def apply(deck_text, tets, loaded, pressure, gravity):
    lines = []
    if pressure:
        lines += pressure_cards(tets, loaded, pressure)
    if gravity:
        lines += gravity_cards()
    if not lines:
        return deck_text
    cards = "\n".join(["*DLOAD", *lines])
    return deck_text.replace("*NODE PRINT", f"{cards}\n*NODE PRINT")
