"""Surface loads integrated over 6-node triangles, including torque about a face's own centre."""
import math

AXES = {"x": 0, "y": 1, "z": 2}

# Seven-point rule on a triangle, exact to degree 5: (L1, L2, weight). Weights sum to 1.
_A, _B = (6 - math.sqrt(15)) / 21, (6 + math.sqrt(15)) / 21
_WA, _WB = (155 - math.sqrt(15)) / 1200, (155 + math.sqrt(15)) / 1200
RULE = [(1 / 3, 1 / 3, 9 / 40)]
for _p, _w in ((_A, _WA), (_B, _WB)):
    RULE += [(_p, _p, _w), (1 - 2 * _p, _p, _w), (_p, 1 - 2 * _p, _w)]


def shapes(l1, l2):
    """Shape functions of the 6-node triangle and their derivatives by L1 and L2."""
    l3 = 1 - l1 - l2
    n = [l1 * (2 * l1 - 1), l2 * (2 * l2 - 1), l3 * (2 * l3 - 1), 4 * l1 * l2, 4 * l2 * l3, 4 * l3 * l1]
    d1 = [4 * l1 - 1, 0, 1 - 4 * l3, 4 * l2, -4 * l2, 4 * (l3 - l1)]
    d2 = [0, 4 * l2 - 1, 1 - 4 * l3, 4 * l1, 4 * (l3 - l2), -4 * l1]
    return n, d1, d2


def points(nodes, tris):
    """Yield (triangle, shape values, position, area weight) at every quadrature point."""
    for tri in tris:
        corners = [nodes[n] for n in tri]
        for l1, l2, weight in RULE:
            n, d1, d2 = shapes(l1, l2)
            at = [sum(n[k] * corners[k][i] for k in range(6)) for i in range(3)]
            u = [sum(d1[k] * corners[k][i] for k in range(6)) for i in range(3)]
            v = [sum(d2[k] * corners[k][i] for k in range(6)) for i in range(3)]
            normal = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
            yield tri, n, at, weight * math.hypot(*normal) / 2


def centroid(nodes, tris):
    total, moment = 0.0, [0.0, 0.0, 0.0]
    for _, _, at, da in points(nodes, tris):
        total += da
        moment = [moment[i] + at[i] * da for i in range(3)]
    return [m / total for m in moment], total


def torque(nodes, tris, axis, value):
    """Nodal forces in N for a torque in N mm, with shear growing with radius as in a round shaft."""
    if axis not in AXES:
        raise ValueError("The torque axis must be x, y or z")
    if not tris:
        raise ValueError("List the faces that take the torque")
    a = AXES[axis]
    b, c = (a + 1) % 3, (a + 2) % 3
    centre, _ = centroid(nodes, tris)
    samples = list(points(nodes, tris))
    polar = sum(((at[b] - centre[b]) ** 2 + (at[c] - centre[c]) ** 2) * da for _, _, at, da in samples)
    found = {}
    for tri, n, at, da in samples:
        traction = [0.0, 0.0, 0.0]
        traction[b] = -value * (at[c] - centre[c]) / polar
        traction[c] = value * (at[b] - centre[b]) / polar
        for k, node in enumerate(tri):
            old = found.setdefault(node, [0.0, 0.0, 0.0])
            for i in range(3):
                old[i] += n[k] * traction[i] * da
    return found


def moment_about(nodes, forces, centre):
    """Resultant moment of nodal forces about a point."""
    total = [0.0, 0.0, 0.0]
    for node, f in forces.items():
        r = [nodes[node][i] - centre[i] for i in range(3)]
        cross = (r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0])
        total = [total[i] + cross[i] for i in range(3)]
    return total
