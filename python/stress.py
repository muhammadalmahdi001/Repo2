"""Stress measures from a CalculiX tensor (sxx, syy, szz, sxy, sxz, syz). Units: MPa."""
import math


def von_mises(t):
    x, y, z, xy, xz, yz = t
    normal = (x - y) ** 2 + (y - z) ** 2 + (z - x) ** 2
    return math.sqrt(0.5 * normal + 3 * (xy**2 + xz**2 + yz**2))


def principal(t):
    """The three principal stresses, largest first (closed form for a symmetric 3 x 3)."""
    x, y, z, xy, xz, yz = t
    mean = (x + y + z) / 3
    shear = xy**2 + xz**2 + yz**2
    spread = (x - mean) ** 2 + (y - mean) ** 2 + (z - mean) ** 2 + 2 * shear
    if spread == 0:
        return (mean, mean, mean)
    r = math.sqrt(spread / 6)
    a, b, c = (x - mean) / r, (y - mean) / r, (z - mean) / r
    d, e, f = xy / r, xz / r, yz / r
    det = a * (b * c - f * f) - d * (d * c - f * e) + e * (d * f - b * e)
    angle = math.acos(max(-1.0, min(1.0, det / 2))) / 3
    first = mean + 2 * r * math.cos(angle)
    third = mean + 2 * r * math.cos(angle + 2 * math.pi / 3)
    return (first, 3 * mean - first - third, third)


def tresca(t):
    first, _, third = principal(t)
    return first - third


def signed_von_mises(t):
    """Von Mises carrying the sign of the mean stress, so compression is told from tension."""
    return math.copysign(von_mises(t), t[0] + t[1] + t[2])


# Natural coordinates of the 4 integration points of a C3D10: point i lies nearest corner i.
NEAR, FAR = (5 + 3 * math.sqrt(5)) / 20, (5 - math.sqrt(5)) / 20


def at_corners(samples):
    """Extrapolate the 4 integration point tensors of a C3D10 linearly to its 4 corners."""
    if len(samples) != 4:
        raise ValueError("Expected 4 integration points per element")
    total = [sum(t[i] for t in samples) for i in range(6)]
    return [[(sample[i] - FAR * total[i]) / (NEAR - FAR) for i in range(6)] for sample in samples]


def nodal(tets, tensors):
    """Node number -> tensor, averaged over the elements meeting at each corner node."""
    found, count = {}, {}
    for number, tet in enumerate(tets, 1):
        for node, tensor in zip(tet[:4], at_corners(tensors[number])):
            old = found.setdefault(node, [0.0] * 6)
            for i in range(6):
                old[i] += tensor[i]
            count[node] = count.get(node, 0) + 1
    return {node: [v / count[node] for v in t] for node, t in found.items()}
