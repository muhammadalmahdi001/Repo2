# REGISTER

Status of every feature. A feature is "done" only when it works and has a test. Nothing here is a placeholder.

## Architecture decision (2026-12-16)

Solvers cannot run on a Render free instance (512 MB) and Python solvers (CadQuery, CalculiX) cannot run on phones. So heavy work runs in the visitor's browser:

| Piece | Runs in the browser as | Replaces |
| --- | --- | --- |
| CAD kernel | OpenCASCADE compiled to WebAssembly (replicad) | CadQuery (same kernel) |
| Sketch constraints | JavaScript solver, `web/src/model/solver2d.js` | CadQuery has none |
| Meshing | JavaScript (reused `src/meshtools.js`); Gmsh is not available in the browser | Gmsh |
| FEA | JavaScript solvers (reused `src/engine.js`, `quadratic.js`, `modal.js`, `thermal.js`) | CalculiX |
| Storage | IndexedDB + `.cadbook` files | server disk |

The old server-side code (`gmsh.js`, `calculix.js`, `parts.js`, `faces.js`, `app.js`) was removed. The `cadbook-solvers` Docker service on Render is no longer needed.

## Phase 0: platform  - DONE

| Item | Test | Result |
| --- | --- | --- |
| Light server: static files, Brotli, security headers, login, access code, rate limit | `test/server.test.js`, `test/csp.test.js` | pass |
| Passwords hashed (scrypt), signed expiring sessions | `server.test.js` | pass |
| Device probe and limits by memory/phone | `test/device.test.js` | pass |
| Run-on-this-device consent (stored, versioned, revocable) | `device.test.js`; shown in browser runs | pass |
| One job at a time, time limit, memory limit, cancel, consent required | `test/compute.test.js` (fake worker) | pass |
| Projects, revisions, restore, blob dedupe, garbage collection, outputs | `test/storage.test.js` (fake IndexedDB) | pass |
| `.cadbook` project file pack/unpack, corruption detection | `storage.test.js` | pass |

Known limit: the kernel client enforces the memory limit from the WebAssembly heap size reported after each call. A single call that allocates past the limit in one step can still exhaust memory before it is reported; the browser then ends the worker and the workspace reloads the bodies.

## Phase 1: import/export, viewer, measure, section  - DONE and verified in a browser

| Feature | Test | Result |
| --- | --- | --- |
| STEP import/export, exact round trip | `test/kernel.test.js` | pass |
| STL import (binary + ASCII, welding), export, closed/outward checks | `kernel.test.js`, `meshio.test.js` | pass |
| Volume, area, centre of mass vs closed-form (box, cylinder, sphere) | `kernel.test.js` | pass to 1e-9 |
| Face/edge info, cylinder and circle radius; distance and angle between faces/edges | `kernel.test.js` | pass |
| Section cut as a real solid (half volume exact) | `kernel.test.js`, browser run (50,000 mm3 / 9,000 mm2) | pass |
| 3D viewer, picking, highlights, two-point measure, stencil-capped section view, export, revisions, reload | headless Chromium run | pass |

Bugs the browser run found and fixed: OpenCASCADE needs `unsafe-eval` (now allowed for worker scripts only); the section cap was culled when seen from the cut side.

## Phase 2: modelling  - DONE and verified in a browser

| Feature | How it is tested | Result |
| --- | --- | --- |
| 2D constraint solver: coincident, horizontal, vertical, parallel, perpendicular, equal, fixed, point-on-line/circle, midpoint, symmetric, tangent (line/circle and circle/circle), distance, horizontal/vertical distance, length, radius, diameter, angle | `test/solver2d.test.js`: rectangle, 3-4-5 triangle, circle tangent to both axes lands at (5,5), tangent circles, 30 degree angle, symmetry, arcs | pass to 1e-6 |
| Degrees of freedom, conflict and redundancy detection, drag solving | `solver2d.test.js` | pass |
| Solver robustness: continuation fallback for sketches far from their dimensions | 60-point chain near target, 30-point chain at twice target | pass |
| Sketch geometry: loops, nested holes/islands, open-profile errors with location, branch errors, construction geometry, plane frames | `test/sketch.test.js` | pass |
| Extrude (blind, both sides, reverse, through all; add, cut, new, intersect) | `test/model.test.js` vs exact volumes | pass |
| Revolve (full, partial, about a sketch line) | Pappus' theorem | pass to 1e-9 |
| Sweep (straight, arc, polyline path) | closed-form pipe volumes | pass |
| Loft (ruled and smooth, 2 and 3 profiles) | frustum volume | pass |
| Hole (simple, blind, counterbore, countersink, off-centre) | analytic volumes | pass |
| Fillet, chamfer, shell | exact removed volumes | pass |
| Linear and circular pattern, mirror (feature and whole body), booleans | analytic volumes | pass |
| Parametric rebuild: changing a box size moves the hole's face and fillet edges and they follow | `model.test.js` | pass |
| Clear errors, stop at first failure, skipped features, warnings for no-op cuts, suppress, rollback | `model.test.js` | pass |
| Feature tree: add, edit, delete with dependency check, reorder, validation | `test/tree.test.js` | pass |
| Undo/redo with merged typing edits and bounded history | `tree.test.js` | pass |
| Sketch editor logic: which constraints/dimensions apply, hit testing, grid, zoom, fit | `test/sketcher.test.js` | pass |
| Kernel `buildModel`, edge midpoints | `test/kernel-model.test.js` | pass |
| Whole flow in a real browser: draw rectangle, fix and dimension it ("Fully constrained"), extrude to 10,000 mm3, pick a face in 3D for a hole (exactly pi*r^2*h removed), undo, redo, edit the extrude distance so the face moves and the hole follows (19,434.5 mm3), save, reload | `e2e/phase2.mjs` (headless Chromium) | pass, no console errors |

How references work, and their limit: faces and edges are stored as a position (and normal) and re-found by nearest match when the model rebuilds. That survives normal parameter edits (tested above). It is not true topological naming: if an edit moves a face or edge further than a third of the model size, or two picks collapse onto one edge, the feature reports that its reference was lost rather than guessing.

Not in this phase: dragging features in the 3D view, draft angles, variable-radius fillets, helical sweeps, equation-driven dimensions, a sketch-on-sketch projection tool. Sketches on a face are limited to flat faces. The sketch editor and feature forms were exercised in a desktop browser only, not on a phone.

Bugs the browser run found and fixed: the first "fit" used a placeholder size so the origin was off-centre; the solver's damping amplified numerical noise and made long chains crawl (replaced with Levenberg damping plus continuation); face/edge reference tolerances were too tight for the common edit of making a part taller; moving a feature ahead of its dependency was not blocked.

## Reused existing code (tests still pass)

`src/engine.js`, `quadratic.js`, `modal.js`, `thermal.js`, `beam.js`, `sections.js`, `calculators.js`, `machine.js`, `meshtools.js`, `orient.js`, `ai.js` and their tests (the cantilever test checks the quadratic tetrahedron solver against Timoshenko beam theory). They are pure JavaScript and will run in browser workers for Phase 5.

## Running the browser tests

```bash
npm install --no-save puppeteer-core @sparticuz/chromium   # not in package.json: keeps Render builds small
npm run build && AUTH_SECRET=x PORT=3111 node server/index.js &
node e2e/phase2.mjs
```

## Not started

| Phase | Scope |
| --- | --- |
| 3 | Assemblies, mates, bill of materials |
| 4 | 2D/3D drawings, views, dimensions, tolerances, title block, PDF and DXF export |
| 5 | Simulation: loads and supports on faces, cited material library, static/modal/buckling/thermal, mesh refinement check, contours, PDF report. Needs a tetrahedral mesher that works in the browser and verification against textbook cases |
| 6 | AI assistant (Gemini/DeepSeek) with structured feature lists; keys must stay on the server, so it needs a small proxy route with per-user rate limits |

Not implemented, and not pretended: Gmsh, CalculiX and CadQuery themselves; they cannot run in a browser.

## AutoDraw AI, drawing sheets and new screens (branch `autodraw-ai`)

Built and tested:
- AutoDraw writes a CAD program (JavaScript for replicad/OpenCASCADE) for any object; there is no fixed part list. The program runs in the visitor's browser in its own worker (`web/src/kernel/autodraw.worker.js`), never on the server. Examples in `src/cadexamples.js` (plate, flange, shaft with keyway, 24-blade rotor, bolted housing, simplified turbofan) are worked examples only. Every example and every reference snippet in the AI prompt is executed against real OpenCASCADE in `test/autokernel.test.js`; closed-form volumes match.
- Drawing sheet (`src/drawing.js`): three views from real hidden-line projection of the solid, overall dimensions, detected holes/bosses table, parts list with estimated mass, title block. Replicad's camera names are inverted for our purposes (`'bottom'` is the true top view, `'left'` the true right-side view); tests lock the orientation on an asymmetric part.
- Gemini proxy `POST /api/ai/autodraw` (`server/ai.js`): key only in `GEMINI_API_KEY` on the server, model list in `GEMINI_MODELS`/`GEMINI_MODEL` with fallback on 429/5xx, per-user and global rate limits, server-side syntax check with one repair retry, uploaded-document text passed as untrusted data. 8 route tests with a stand-in Gemini.
- Document upload: PDF (pdf.js) and DOCX (mammoth) are read in the browser (`web/src/lib/docs.js`); only text goes to the server. Parsers build and load, but upload of real PDF/DOCX files has NOT been exercised in a browser yet.
- Screens: Login, Home, AutoDraw (chat, upload, 3D, drawing, parts, program editor), Projects, Simulate (beam statics, natural frequencies, buckling, closed-form checks), Library, Settings. Headless Chromium run: register, consent, stand-in AI reply, real OpenCASCADE build, drawing and 3D shown, Simulate results match textbook values (cantilever tip deflection 1.4881 mm, stress 18.75 MPa).

Known limits and untested:
- Not a complete sandbox for AI code: it runs in a Web Worker with network/DOM names shadowed and CSP `connect-src 'self'`, but a hostile program could still burn CPU or memory (the worker is killed at the time and memory limits).
- The live Gemini API has not been called (no key available in the build environment); model IDs come from Google's docs and may change. Free-tier quotas and data-use terms must be checked by the owner.
- "Open in 3D workspace" (STEP hand-off) and PNG/STEP/STL download were not clicked in the browser run. No PDF export of the sheet yet (SVG and PNG only).
- Not simulated: CFD, combustion, 3D FEA of AutoDraw solids. A jet engine can be modelled and drawn part by part, not simulated as a whole.
- Mobile layout checked only at 390 px wide in headless Chromium.
- `test/machine.test.js` and `test/quadratic.test.js` fail at baseline: they import `src/app.js` and `src/gmsh.js`, which no longer exist in this repository. Not touched.


## Batch 1: Engineering Ask, specification, offline mode, AI providers  - DONE (see caveats)

Feature codes `CB-<section>-<nnn>` follow the numbered sections of the engineering brief. The full list with green / yellow / red status is `CADbook_Feature_Register.xlsx`, generated by `python3 scripts/build_feature_register.py` (edit the list in that script, then re-run). 227 features: 138 built, 30 partial, 59 not built.

| Feature | Files | Test | Result |
| --- | --- | --- | --- |
| Units (mm, N, MPa, N·mm, inch, kN, Nm ...) | `src/spec/units.js` | `test/spec.test.js` | pass |
| Material database, 18 grades with sources, custom materials | `src/spec/materials.js` | `spec.test.js` | pass |
| Specification schema, validation, missing information, KNOWN/INFERRED/ASSUMED/UNKNOWN | `src/spec/schema.js` | `spec.test.js` | pass |
| Natural-language reader (bracket, shaft, housing, flange, block, L-bracket) | `src/spec/parser.js` | `spec.test.js` | pass |
| Offline structured form (PART / DIMENSIONS / ...) with round trip | `src/spec/textspec.js` | `spec.test.js` | pass |
| One entry for text, JSON and structured input | `src/spec/interpret.js` | `spec.test.js`, `ai-provider.test.js` | pass |
| Spec to parametric features, built in OpenCASCADE | `src/spec/build.js` | `test/spec-build.test.js` (volumes match closed form to 1e-9) | pass |
| Screening checks: plate net section, shaft torsion/bending/combined, cylinder pressure, block, mass | `src/spec/checks.js` | `spec.test.js` (hand calculations) | pass |
| FEA vs closed-form comparison, review checklist | `src/spec/checks.js` | `spec.test.js` | pass |
| Design versions and comparison | `src/spec/versions.js` | `spec.test.js` | pass |
| AI provider interface, OpenAI, Gemini, Claude, local, offline fallback | `src/ai/*` | `test/ai-provider.test.js` (fake endpoints) | pass |
| Copy interpretation prompt | `src/ai/prompt.js`, `web/src/pages/EngineeringAsk.jsx` | `ai-provider.test.js` | pass |
| `/api/ai/interpret` (works with no AI; visitor key used once, never stored) | `server/engineering.js` | `ai-provider.test.js` | pass |
| Engineering Ask page | `web/src/pages/EngineeringAsk.jsx` | built with Vite; not exercised in a real browser | caveat |

Caveats: the AI vendors are tested against fake endpoints, not live ones. The page compiles and shares tested logic but has not been clicked through in a browser here. Checks are closed-form screening estimates, not a certified design check. Existing AutoDraw, workspace, solver and storage code was not changed except for the new route, the nav entry (`App.jsx`, tab bar widened to six columns inline) and the `/api/config` field `engineering`.
