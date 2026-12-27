"""Common parts as STEP text, so studies can run without a CAD file. Units: mm."""
import os, tempfile
from contextlib import contextmanager
import gmsh


@contextmanager
def model():
    gmsh.initialize(interruptible=False)
    try:
        gmsh.option.setNumber("General.Terminal", 0)
        yield gmsh.model.occ
    finally:
        gmsh.finalize()


def to_step():
    gmsh.model.occ.synchronize()
    if len(gmsh.model.getEntities(3)) != 1:
        raise ValueError("These dimensions do not make one solid")
    with tempfile.TemporaryDirectory() as folder:
        path = os.path.join(folder, "part.step")
        gmsh.write(path)
        with open(path) as f:
            return f.read()


def positive(**values):
    for name, value in values.items():
        if not value > 0:
            raise ValueError(f"{name} must be above zero")


def bar(length=200, width=10, height=10):
    positive(length=length, width=width, height=height)
    with model() as occ:
        occ.addBox(0, 0, 0, length, width, height)
        return to_step()


def plate(length=120, width=40, thickness=4, hole=10):
    """Flat plate along X with a central through hole."""
    positive(length=length, width=width, thickness=thickness, hole=hole)
    if hole >= min(length, width):
        raise ValueError("The hole must be smaller than the plate")
    with model() as occ:
        body = occ.addBox(0, 0, 0, length, width, thickness)
        tool = occ.addCylinder(length / 2, width / 2, 0, 0, 0, thickness, hole / 2)
        occ.cut([(3, body)], [(3, tool)])
        return to_step()


def bracket(leg=80, rise=60, width=30, thickness=8):
    """L bracket: a flat leg along X and an upright along Z at x = 0."""
    positive(leg=leg, rise=rise, width=width, thickness=thickness)
    if thickness >= min(leg, rise):
        raise ValueError("The thickness must be smaller than both legs")
    with model() as occ:
        flat = occ.addBox(0, 0, 0, leg, width, thickness)
        upright = occ.addBox(0, 0, 0, thickness, width, rise)
        occ.fuse([(3, flat)], [(3, upright)])
        occ.synchronize()
        occ.removeAllDuplicates()
        return to_step()


def tube(length=200, outer=30, inner=24):
    positive(length=length, outer=outer, inner=inner)
    if inner >= outer:
        raise ValueError("The inner diameter must be smaller than the outer")
    with model() as occ:
        body = occ.addCylinder(0, 0, 0, length, 0, 0, outer / 2)
        bore = occ.addCylinder(0, 0, 0, length, 0, 0, inner / 2)
        occ.cut([(3, body)], [(3, bore)])
        return to_step()


PARTS = {"bar": bar, "plate": plate, "bracket": bracket, "tube": tube}
