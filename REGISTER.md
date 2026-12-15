# CADbook feature register

| Code | Feature | Status |
| --- | --- | --- |
| GEO-001 | Box geometry and structured tet mesh | Built; orientation and volume tested |
| GEO-002 | ASCII STL export | Built, facet count tested |
| FEA-001 | Linear tet element | Built, axial test passes |
| FEA-002 | PCG solver | Built, tests pass |
| FEA-003 | Von Mises and displacement results (linear element) | Displacement tested, stress not verified |
| FEA-004 | Quadratic tet element | Matches beam theory and CalculiX |
| FEA-005 | CalculiX adapter | Built, cross-check passes (needs ccx) |
| MSH-001 | Gmsh box mesh adapter | Built, test passes (needs gmsh) |
| API-001 | Analyze and STL endpoints | Built, run over HTTP |
| UI-001 | Inputs, rotating node view, STL download | Built, not yet run; uses linear element only |
| GEO-003 | Mesh toolkit: surface, loads, mass, quality, refinement, export | Built, tests pass |
| CAD-001 | Own B-Rep kernel | Not implemented |
| CAD-002 | Seven parametric parts and STEP export through Gmsh | Built, bracket test passes |
| API-002 | Job queue, versioned projects, exports, reports | Built, tests pass |
| AI-001 | Natural-language requirements to specification | Not implemented |

## Next
UI-001: parts, projects and jobs from API-002, then face selection for loads and supports.
The batch 1 size target (10k backend, 5k frontend lines) is still open.
