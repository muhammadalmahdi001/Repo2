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
| BEAM-001 | Section properties and beam analyser (/beam) | Solver tested against theory for two cases; page not clicked through; support type (pin or fixed) now selectable |
| UI-003 | Face selection for supports and loads (/faces) | Solver path run on parts with gmsh and ccx; page not clicked through |
| CALC-001 | 15 closed-form calculators with API and page (/calculators) | Built; sample values and API functions tested, page not clicked through |
| UI-002 | Studio page (/studio): parts, projects, revisions, analysis, report, export | Built; serving tested, not yet clicked through in a browser |
| MODAL-001 | Beam natural frequencies and Euler buckling loads: solver, API and page (/modal) | Solver tested against closed-form results; API tested over HTTP; page not clicked through |
| THERM-001 | Steady heat flow: layered flat and pipe walls with films, and straight fins (src/thermal.js, /thermal) | Tested against closed-form results; wall page and API built, fin API only; page not clicked through |
| MACH-001 | Machine elements: spur gear geometry, bearing L10 life, press fit, bolted joint, Goodman fatigue, parallel key (src/machine.js, /machine) | Tested against hand calculations and over HTTP; page not clicked through; formulas are textbook models, not code-compliant design checks |

New routes and pages go in src/extra-routes.js (extraRoutes, extraPages) so that app.js stays small.

## Checkpoint (continue batch 1 from here)

Non-blank lines: backend (src) 2610 of 10,000; frontend (public) 1325 of 5,000. Batch 1 is NOT complete.
Tests: see node --test; needs gmsh and ccx. Pages not yet clicked through in a browser.

1. Click through /studio, /faces, /beam, /modal, /thermal and /machine in a browser and fix what breaks.
2. STEP import; sparse storage, limits, running-job cancellation.
3. Thermal stress coupling; cited material library.
4. 3D viewport, feature tree, results contours.
