# CADbook feature register

| Code | Feature | Status |
| --- | --- | --- |
| GEO-001 | Box geometry and structured tet mesh | Built; some tets are inside-out (handled for CalculiX) |
| GEO-002 | ASCII STL export | Built, facet count tested |
| FEA-001 | Linear tet element | Built, axial test passes |
| FEA-002 | PCG solver | Built, tests pass |
| FEA-003 | Von Mises and displacement results (linear element) | Displacement tested, stress not verified |
| FEA-004 | Quadratic tet element | Matches beam theory and CalculiX |
| FEA-005 | CalculiX adapter | Built, cross-check passes (needs ccx) |
| MSH-001 | Gmsh box mesh adapter | Built, test passes (needs gmsh) |
| API-001 | Analyze and STL endpoints | Built, not yet run |
| UI-001 | Inputs, rotating node view, STL download | Built, not yet run; uses linear element only |
| CAD-001 | B-Rep kernel, STEP export | Not implemented |
| AI-001 | Natural-language requirements to specification | Not implemented |

## Next
Holes and brackets through Gmsh, then UI-001 update.
The batch 1 size target (10k backend, 5k frontend lines) is still open.
