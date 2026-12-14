# CADbook feature register

| Code | Feature | Status |
| --- | --- | --- |
| GEO-001 | Box geometry and structured tet mesh | Built, tested through analysis |
| GEO-002 | ASCII STL export | Built, facet count tested |
| FEA-001 | Linear tet element | Built, axial test passes |
| FEA-002 | PCG solver | Built, tests pass |
| FEA-003 | Von Mises and displacement results | Displacement tested, stress not verified |
| FEA-004 | Quadratic tet element | Built, cantilever within 5% of beam theory |
| MSH-001 | Gmsh box mesh adapter | Built, cantilever test passes (needs gmsh and its system libraries) |
| API-001 | Analyze and STL endpoints | Built, not yet run |
| UI-001 | Inputs, rotating node view, STL download | Built, not yet run; uses linear element only |
| FEA-005 | CalculiX adapter | Not implemented |
| CAD-001 | B-Rep kernel, STEP export | Not implemented |
| AI-001 | Natural-language requirements to specification | Not implemented |

## Next
FEA-005, then holes and brackets through Gmsh, then UI-001 update.
The batch 1 size target (10k backend, 5k frontend lines) is still open.
