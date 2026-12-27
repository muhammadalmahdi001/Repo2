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
