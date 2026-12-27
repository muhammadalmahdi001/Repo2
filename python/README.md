# Local Python solver (Windows laptop)

Gmsh meshes a STEP solid (10-node tetrahedra) and CalculiX solves it. Units: mm, N, MPa.

Start it from the repository folder in Command Prompt:

    set CCX=C:\full\path\to\ccx_dynamic.exe
    start-windows.bat

Then open http://127.0.0.1:3000/solver (static, mesh check, natural frequencies, linear buckling)
or http://127.0.0.1:3000/thermal (steady heat).

## Test

    python -m unittest discover -s python

The tests are skipped if CalculiX is not found. They compare a 200 x 10 x 10 mm steel bar with theory:

| Case | Theory | Allowed error |
| --- | --- | --- |
| Cantilever tip force | bending plus shear | 2% |
| Self-weight | q L^4 / 8 E I | 3% |
| End pressure | p L / E | 3% |
| First natural frequency | cantilever beam | 2% |
| Buckling | Euler, fixed-free column | 3% |
| Heat input | P L / k A | 1% |

## Buckling limits

The factor multiplies every applied load, self-weight included. It assumes a perfect part and elastic
material, so real parts buckle earlier. Stocky parts yield before they buckle: check static stress too.

## Strength and fatigue check

Open http://127.0.0.1:3000/strength, or run it from Command Prompt:

    python python\strength.py part.step job.json --vtk result.vtk

The job file format is at the top of `python/strength.py`. Supports can hold single directions
(rollers and symmetry planes). The result lists principal, von Mises and Tresca stresses, the support
reactions with their imbalance against the applied load, and, for steels, Goodman, Soderberg and
Gerber factors. A torque can be put on a face, and probe points report the stress and movement at
the nearest surface mesh point.

Limits: the reaction check is approximate on curved faces. Fatigue is a screening estimate for smooth
parts under constant-amplitude loading; stress concentrations from sharp corners depend on the mesh.
