# CADbook

Computational engineering AI, built batch by batch.

Run: `npm start`, then open http://localhost:3000. Test: `npm test`. Format: `npm run format`.

## Files
- `src/engine.js`: mesh, element, solver, analysis, STL export
- `src/server.js`: HTTP API
- `public/index.html`: web interface
- `REGISTER.md`: feature status

## Rules
- No fabricated results. A feature is not done without a test.
- Prefer fewer, longer files.

FFEPlus is part of SolidWorks Simulation and cannot be bundled. CADbook uses its own iterative
PCG solver, with CalculiX planned.
