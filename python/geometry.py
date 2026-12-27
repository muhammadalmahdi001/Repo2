"""Gmsh work: a face preview for clicking, and the solver mesh for the chosen faces."""
import math
from contextlib import contextmanager
import gmsh


@contextmanager
def opened(step_path):
    gmsh.initialize(interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        gmsh.model.occ.importShapes(step_path)
        gmsh.model.occ.synchronize()
        if not gmsh.model.getEntities(3):
            raise ValueError("The STEP file has no solid")
        yield
    finally:
        gmsh.finalize()


def node_map():
    tags, xyz, _ = gmsh.model.mesh.getNodes()
    return {int(t): [float(v) for v in xyz[3 * i : 3 * i + 3]] for i, t in enumerate(tags)}


def triangles(surface, kind, width):
    found = []
    for element, _, ns in zip(*gmsh.model.mesh.getElements(2, surface)):
        if element == kind:
            found += [[int(n) for n in ns[i : i + width]] for i in range(0, len(ns), width)]
    return found


def preview(step_path):
    with opened(step_path):
        box = gmsh.model.getBoundingBox(-1, -1)
        diagonal = math.dist(box[:3], box[3:])
        gmsh.option.setNumber("Mesh.MeshSizeMax", diagonal / 40)
        gmsh.option.setNumber("Mesh.MeshSizeFromCurvature", 24)
        gmsh.model.mesh.generate(2)
        nodes = node_map()
        index, out = {}, {"points": [], "triangles": [], "faceOf": [], "size": round(diagonal / 25, 2)}
        for _, face in gmsh.model.getEntities(2):
            for tri in triangles(face, 2, 3):
                for n in tri:
                    if n not in index:
                        index[n] = len(index)
                        out["points"].append(nodes[n])
                out["triangles"].append([index[n] for n in tri])
                out["faceOf"].append(face)
        return out


def mesh(step_path, size, fix, load):
    with opened(step_path):
        gmsh.option.setNumber("Mesh.MeshSizeMax", size)
        gmsh.model.mesh.generate(3)
        gmsh.model.mesh.setOrder(2)
        _, conn = gmsh.model.mesh.getElementsByType(11)
        tets = [[int(n) for n in conn[i : i + 10]] for i in range(0, len(conn), 10)]
        known = {tag for _, tag in gmsh.model.getEntities(2)}

        def chosen(faces):
            if not faces or not set(faces) <= known:
                raise ValueError("Choose the fixed and loaded faces again")
            return [t for face in faces for t in triangles(face, 9, 6)]

        return node_map(), tets, chosen(fix), chosen(load)
