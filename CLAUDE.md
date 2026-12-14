# CADbook: instructions for Claude Code

CADbook is a standalone computational engineering AI. Read README.md and REGISTER.md first.

## Goal of batch 1
At least 10,000 lines of real backend code and 5,000 lines of real frontend code.
Do not pad: no filler, duplicated code, generated data or blank-line inflation to reach the count.
Tests and docs do not count towards it.

## How to work
- Keep going feature by feature without asking for confirmation, until the targets are met.
- Prefer fewer, longer files. Format with Prettier.
- After each file or feature: run `node --test`, commit and push.
- Update REGISTER.md as you go. Mark anything untested or blocked as such.
- Never fabricate results. Verify solvers against theory or CalculiX.

## Tools
`gmsh` and `ccx` must be installed (Ubuntu: `apt-get install gmsh calculix-ccx`).

## Order of work
1. Orient tets correctly in the box mesher; run the API and web page and test them.
2. Gmsh geometry: holes, L-brackets, cylinders, fillets; face selection for loads and supports.
3. STEP import and export through Gmsh OpenCASCADE.
4. Sparse matrix storage, job queue, limits and cancellation for larger models.
5. Modal, buckling and thermal analysis through CalculiX.
6. Material library with cited sources.
7. Frontend: 3D viewport, feature tree, properties, loads, results contours, reports.
8. Requirements-to-specification agent (needs an AI model API key; ask where to configure it).
