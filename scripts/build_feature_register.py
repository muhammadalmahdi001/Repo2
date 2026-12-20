#!/usr/bin/env python3
"""Builds CADbook_Feature_Register.xlsx from the list below.

Colours: green = built and tested, yellow = partial, red = not built.
Edit STATUS lines when a feature changes, then run:  python3 scripts/build_feature_register.py
Requires openpyxl (pip install openpyxl). Writes the file next to this repository's root.
"""
import sys
from collections import Counter
from pathlib import Path

from openpyxl import Workbook
from openpyxl.formatting.rule import FormulaRule
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

G, Y, R = "Built", "Partial", "Not built"
FILL = {G: "C6EFCE", Y: "FFEB9C", R: "FFC7CE"}
INK = {G: "006100", Y: "7F6000", R: "9C0006"}

# (code suffix, feature, status, evidence or what is missing, batch)
SECTIONS = [
    ("01", "Platform and architecture", [
        ("Runs on Windows, macOS and Linux", Y, "Runs in any modern browser (Vite app + Node server). No installable desktop package yet", "B1"),
        ("Runs on Android", Y, "Responsive layout and bottom tab bar in the browser. No Android package", "B1"),
        ("Engineering core does not depend on the UI", G, "src/ and src/spec/ are plain modules tested in Node without a browser", "B1"),
        ("Core layers separated (UI, AI, spec, CAD, calcs, mesh, FEA, drawing, projects)", Y, "Separated by folder; assemblies, CFD and import/export layers incomplete", "B1"),
        ("AI subsystem replaceable", G, "src/ai/provider.js AIManager + vendor classes; test/ai-provider.test.js", "B1"),
    ]),
    ("02", "Core design philosophy", [
        ("AI interprets; deterministic system builds the model", G, "Spec -> buildFeatureModel -> OpenCASCADE; test/spec-build.test.js", "B1"),
        ("AI is never the only way to create a design", G, "Engineering Ask page works with no AI; offline parser and structured form", "B1"),
        ("Design is parametric data, not pictures", G, "Feature list with parameters, each tied to a spec field (from)", "B1"),
        ("Materials, tolerances, loads, boundary conditions, manufacturing metadata in the model", Y, "Materials, loads, supports, requirements stored; tolerances and manufacturing data only as notes", "B1"),
        ("Manual structured specification entry", G, "src/spec/textspec.js and the form/JSON editor", "B1"),
    ]),
    ("03", "AI provider abstraction", [
        ("Abstract provider interface", G, "AIProvider base class", "B1"),
        ("OpenAI provider", G, "src/ai/providers/openai.js (tested against a fake endpoint, not live)", "B1"),
        ("Gemini provider", G, "src/ai/providers/gemini.js (tested against a fake endpoint, not live)", "B1"),
        ("Claude provider", G, "src/ai/providers/claude.js (tested against a fake endpoint, not live)", "B1"),
        ("Local LLM provider (OpenAI-compatible)", G, "src/ai/providers/local.js; address from server config only", "B1"),
        ("Provider verified with a live API call", R, "Needs a real key; run once per vendor", "B2"),
        ("User selects provider and key", Y, "Provider list and per-session key box. Model and temperature are not exposed in the UI", "B1"),
        ("Capability: interpret_text", G, "AIProvider.interpret_text", "B1"),
        ("Capability: interpret_drawing (images)", G, "Vision providers only; no upload control in the UI yet", "B1"),
        ("Capability: extract_dimensions", G, "AIProvider.extract_dimensions", "B1"),
        ("Capability: extract_requirements", G, "AIProvider.extract_requirements", "B1"),
        ("Capability: generate_engineering_spec", G, "AIProvider.generate_engineering_spec", "B1"),
        ("Capability: review_design", Y, "Provider method done; not yet shown in the UI", "B1"),
        ("Capability: suggest_modifications", Y, "Provider method done (suggestions filtered); not yet shown in the UI", "B1"),
        ("Capability: explain_simulation", Y, "Provider method done; not yet shown in the UI", "B1"),
        ("Capability: generate_documentation", Y, "Provider method done; not yet shown in the UI", "B1"),
        ("Reuse of existing AutoDraw assistant", G, "server/ai.js and /api/ai/autodraw left unchanged", "B0"),
    ]),
    ("04", "AI-down / offline mode", [
        ("Automatic switch when AI is missing, down, out of quota or slow", G, "AIManager.run returns offline outcome; interpretWithFallback; tests for 401/429/503/network/timeout", "B1"),
        ("Banner: AI unavailable - Engineering CAD mode remains fully operational", G, "OFFLINE_MESSAGE shown in Engineering Ask", "B1"),
        ("Create and edit geometry offline", G, "Kernel runs in the browser", "B0"),
        ("Holes, fillets, chamfers, patterns offline", G, "Feature types in model/features.js", "B0"),
        ("Engineering calculations offline", G, "src/calculators.js, src/spec/checks.js", "B1"),
        ("Technical drawings offline", Y, "AutoDraw sheets, SVG/PDF; not driven by the spec yet", "B0"),
        ("Meshing and local FEA offline", G, "src/meshtools.js, src/engine.js, src/quadratic.js", "B0"),
        ("Save projects offline", G, "IndexedDB store, .cadbook files", "B0"),
        ("Validate specifications offline", G, "validateSpec, missingInformation", "B1"),
    ]),
    ("05", "Engineering Ask", [
        ("Natural-language requirements", G, "src/spec/parser.js; test/spec.test.js", "B1"),
        ("Structured specification input", G, "interpret() accepts JSON", "B1"),
        ("Text from another AI", G, "JSON extracted from fenced or surrounded text", "B1"),
        ("Pasted interpretation of a drawing", G, "Same path as JSON/text", "B1"),
        ("Manual specification", G, "Form fields + JSON editor + structured text", "B1"),
        ("Bracket example from the spec parses and builds", G, "test/spec.test.js, spec-build.test.js", "B1"),
    ]),
    ("06", "External AI digest workflow", [
        ("Copy engineering interpretation prompt button", G, "EngineeringAsk.jsx copyPrompt; prompt.js", "B1"),
        ("Prompt asks for UNKNOWN instead of guesses", G, "tested in ai-provider.test.js", "B1"),
        ("Recommended output format provided and round-trips", G, "SPEC_FORMAT_EXAMPLE parses with no missing information", "B1"),
    ]),
    ("07", "Structured specification schema", [
        ("Machine-readable JSON schema (cadbook.spec/1)", G, "src/spec/schema.js", "B1"),
        ("Extensible fields", G, "Unknown top-level keys are kept; feature, load, constraint kinds are tables", "B1"),
        ("UNKNOWN values become provenance, not numbers", G, "normaliseSpec", "B1"),
        ("Validation with paths and messages", G, "validateSpec", "B1"),
        ("Provenance per field (KNOWN/INFERRED/ASSUMED/UNKNOWN)", G, "mark/put; assumptionsPanel", "B1"),
        ("Formal JSON Schema document for third parties", R, "Only the in-code schema exists", "B2"),
    ]),
    ("08", "Design interpretation engine", [
        ("Dimensions with units", G, "units.js; mm, cm, m, inch, ft", "B1"),
        ("Hole counts, diameters, spacing, pitch circles, M-thread clearance", G, "parser readHoles; ISO 273 table", "B1"),
        ("Fillet and chamfer sizes", G, "parser readEdgeFeatures", "B1"),
        ("Material names and stated yield/modulus", G, "readMaterial; generic names flagged ASSUMED", "B1"),
        ("Loads: force, torque, pressure, rotation", G, "readLoads", "B1"),
        ("Supports (fixed, pinned)", G, "readConstraints; default fixed support flagged ASSUMED", "B1"),
        ("Factor of safety, deflection, minimum mass", G, "readRequirements", "B1"),
        ("Tolerances, fits, surface finish read from text", R, "Kept only as notes when pasted JSON provides them", "B2"),
        ("Manufacturing instructions read from text", R, "Not parsed", "B2"),
        ("Geometric relationships (concentric, parallel...)", R, "Not parsed", "B2"),
        ("Ambiguity reported as Missing information", G, "missingInformation; no value is invented", "B1"),
        ("Language other than English", R, "English only", "B3"),
    ]),
    ("09", "Parametric CAD engine", [
        ("Geometry kernel (OpenCASCADE via replicad)", G, "web/src/kernel; kernel.test.js", "B0"),
        ("Sketches with a constraint solver", G, "model/sketch.js, solver2d.js; sketch.test.js, solver2d.test.js", "B0"),
        ("Extrusion", G, "model/evaluate.js", "B0"),
        ("Revolution", G, "model/features.js", "B0"),
        ("Sweep", G, "model/features.js", "B0"),
        ("Loft", G, "model/features.js", "B0"),
        ("Boolean operations", G, "boolean feature", "B0"),
        ("Fillets and chamfers", G, "fillet, chamfer features", "B0"),
        ("Shell", G, "shell feature", "B0"),
        ("Linear and circular patterns, mirror", G, "pattern features", "B0"),
        ("Holes (simple, counterbore)", G, "hole feature; counterbore tested in spec-build.test.js", "B1"),
        ("Threads", R, "Cosmetic and modelled threads not built", "B2"),
        ("Slots, ribs, bosses, cutouts", R, "No dedicated features; possible with sketch + extrude/boolean", "B2"),
        ("Draft angles", R, "Not built", "B2"),
        ("Feature parameters editable after creation", Y, "Editing a spec value rebuilds the whole model; the feature panel (ModelPanel) is not wired into the workspace", "B1"),
        ("Spec to feature list builder", G, "src/spec/build.js", "B1"),
        ("Part types buildable from a spec", Y, "plate, bracket, block, shaft, cylinder, tube, housing, flange, L-bracket; gears, bearings, vessels not yet", "B1"),
        ("Assemblies", R, "No component or mate model", "B3"),
    ]),
    ("10", "Complex engineering geometry", [
        ("Brackets, shafts, housings, flanges", G, "Parametric builders", "B1"),
        ("Gears", R, "Not built", "B3"),
        ("Bearings", R, "Not built", "B3"),
        ("Pressure vessels", R, "Closed-form check only; no vessel geometry", "B3"),
        ("Frames and structural members", R, "Beam solver exists; no frame builder", "B3"),
        ("Pumps, turbines, compressors, heat exchangers, engines", R, "Library turbofan example only", "B4"),
        ("Break complex parts into sub-components", R, "Needs assemblies", "B3"),
    ]),
    ("11", "Engineering drawing generation", [
        ("Sheet with title block, scale, material, mass", G, "src/drawing.js buildSheet", "B0"),
        ("SVG export", G, "toSvg", "B0"),
        ("PDF export", Y, "jsPDF in AutoDraw", "B0"),
        ("Drawing generated from the spec model", R, "Not connected to Engineering Ask yet", "B2"),
        ("Six orthographic views from a 3D model", R, "Not built", "B2"),
        ("Section and detail views", R, "Not built", "B2"),
        ("Exploded views", R, "Needs assemblies", "B3"),
        ("Automatic dimensions and hole callouts", Y, "AutoDraw annotates its own sheets", "B0"),
        ("DXF export", R, "Not built", "B2"),
        ("DWG export", R, "Not built", "B4"),
        ("PNG export of a drawing", R, "Viewer screenshot only", "B2"),
    ]),
    ("12", "FEA system", [
        ("Tetrahedral solid solver (linear)", G, "src/engine.js; engine.test.js", "B0"),
        ("Quadratic elements", G, "src/quadratic.js", "B0"),
        ("Static structural study from a spec", R, "Mesh the kernel solid, apply spec loads/supports, solve", "B2"),
        ("Modal analysis", Y, "Beam modal in modal.js; no solid modal", "B0"),
        ("Thermal", Y, "Closed-form wall and fin only", "B0"),
        ("Buckling", Y, "Beam buckling only", "B0"),
        ("Transient, fatigue, nonlinear", R, "Not built", "B4"),
    ]),
    ("13", "Automatic FEA setup", [
        ("Assumptions shown for setup", G, "Assumptions panel", "B1"),
        ("Default support and load direction flagged ASSUMED", G, "applyDefaults", "B1"),
        ("Rule engine turning requirements into an FEA setup", R, "Needs the static study (CB-12)", "B2"),
        ("Outputs: von Mises, displacement, reactions, FoS, critical regions", R, "Closed-form FoS only", "B2"),
    ]),
    ("14", "Mesh generation", [
        ("Tetrahedral meshing of boxes", G, "src/engine.js boxMesh", "B0"),
        ("Meshing of arbitrary kernel solids", R, "Gmsh not available in the browser; needs a JS mesher", "B2"),
        ("Hexahedral meshing", R, "Not built", "B3"),
        ("Refinement near holes, fillets, loads", R, "Uniform refine() only", "B2"),
        ("Element/node counts and quality statistics", G, "qualityReport", "B0"),
        ("Poor-quality warnings", G, "qualityReport poorBelow", "B0"),
    ]),
    ("15", "FEA validation", [
        ("Compare FEA with closed form and flag differences", G, "compareWithFea (10 % default); test/spec.test.js", "B1"),
        ("Closed-form values for plate net section, shaft, cylinder", G, "checks.js", "B1"),
        ("Validation run automatically after each FEA", R, "Needs the static study", "B2"),
        ("No bare PASS from AI", G, "Verdicts: meets screening requirement / below / not assessed", "B1"),
    ]),
    ("16", "Design optimisation", [
        ("Version history of designs", G, "src/spec/versions.js", "B1"),
        ("Compare versions (mass, FoS, changed fields)", G, "DesignHistory.compare", "B1"),
        ("Iterative modify-simulate loop to hit a factor of safety", R, "Needs FEA", "B3"),
        ("Mass minimisation", R, "Objective is read; no optimiser", "B3"),
        ("AI suggestions applied through validated paths", Y, "Suggestions filtered; no apply control", "B2"),
    ]),
    ("17", "Engineering calculation engine", [
        ("Stress, strain, bending, torsion, shear, axial", G, "calculators.js, checks.js", "B0"),
        ("Beam deflection and sections", G, "beam.js, sections.js", "B0"),
        ("Shaft design (combined loading)", G, "checks.js shaftChecks", "B1"),
        ("Pressure vessels (thin and thick wall)", G, "calculators.js; checks.js", "B0"),
        ("Buckling (Euler)", G, "modal.js beamBuckling", "B0"),
        ("Thermal calculations", G, "thermal.js", "B0"),
        ("Gear calculations", R, "Not built", "B3"),
        ("Bearing loads and life", R, "Not built", "B3"),
        ("Fatigue", R, "Fatigue limit stored; no S-N calculation", "B3"),
        ("AI chooses which calculation; engine does the maths", G, "AI never returns numbers that are used", "B1"),
    ]),
    ("18", "Material database", [
        ("Built-in materials with source notes", G, "18 materials; each has a source string", "B1"),
        ("Density, E, nu, yield, ultimate", G, "materials.js", "B1"),
        ("Thermal conductivity, expansion, fatigue limit, temperature limit", G, "materials.js", "B1"),
        ("Custom materials with validation", G, "MaterialDatabase.add", "B1"),
        ("Custom material editor in the UI", R, "API only", "B2"),
        ("Nominal-value flag shown to the user", G, "Review checklist warns on nominal data", "B1"),
    ]),
    ("19", "Design tree", [
        ("Feature tree data model", G, "model/tree.js", "B0"),
        ("Tree shown after building from a spec", G, "Model tree tab", "B1"),
        ("Select and edit individual features in the tree", Y, "ModelPanel.jsx exists but is not wired; Engineering Ask edits the spec", "B2"),
    ]),
    ("20", "3D viewer", [
        ("Rotate, pan, zoom", G, "viewer/scene.js", "B0"),
        ("Section view", G, "setSection", "B0"),
        ("Measure", G, "kernel measure + markers", "B0"),
        ("Face, edge picking", G, "pickAt; pick.test.js", "B0"),
        ("Standard views", G, "Viewer toolbar", "B0"),
        ("Hide/show bodies", G, "setVisible", "B0"),
        ("Coordinate triad", G, "buildTriad", "B0"),
        ("Hide/show individual features", R, "Not built", "B2"),
        ("Exploded assembly", R, "Needs assemblies", "B3"),
        ("FEA contour display with legend", R, "Not built", "B2"),
    ]),
    ("21", "Assembly system", [
        ("Components as separate parametric parts", R, "Not built", "B3"),
        ("Mates (concentric, coincident, distance, angle...)", R, "Not built", "B3"),
        ("Bill of materials", R, "Not built", "B3"),
        ("Assembly drawings", R, "Not built", "B3"),
    ]),
    ("22", "File formats", [
        ("STEP import and export", G, "kernel.test.js", "B0"),
        ("STL import and export", G, "meshio.test.js", "B0"),
        ("OBJ export (mesh)", G, "meshtools.toObj", "B0"),
        ("JSON specification import and export", G, "Specification JSON editor", "B1"),
        ("SVG export", G, "drawing.js", "B0"),
        ("PDF export", Y, "AutoDraw only", "B0"),
        ("IGES", R, "Not built", "B3"),
        ("DXF", R, "Not built", "B2"),
        ("CSV result tables", R, "Not built", "B2"),
        ("Project file with geometry, parameters, results, history", Y, ".cadbook stores bodies and revisions; spec and features are saved with the project state, results not yet", "B1"),
    ]),
    ("23", "Mobile experience", [
        ("Responsive layout and bottom tabs", G, "styles.css; 6 tabs", "B0"),
        ("Touch rotate and pinch zoom", Y, "Three.js orbit controls handle touch; not tuned or tested on devices", "B0"),
        ("Specification editor on a phone", G, "Engineering Ask page", "B1"),
        ("Send heavy simulations to a desktop or server", R, "Not built", "B3"),
    ]),
    ("24", "Desktop experience", [
        ("Design tree, viewport, properties", Y, "Workspace has viewport and body list; feature tree not wired", "B2"),
        ("Multi-window UI", R, "Not built", "B4"),
        ("Keyboard shortcuts", R, "Not built", "B3"),
    ]),
    ("25", "Local / cloud computation", [
        ("Local compute with limits, consent, cancel", G, "compute.test.js", "B0"),
        ("Remote and hybrid compute", R, "Not built", "B4"),
    ]),
    ("26", "AI engineering agent", [
        ("Validated tool-call layer for the agent", R, "AI returns specs and suggestions only; no tool-calling agent", "B3"),
        ("AI cannot write files or change the model directly", G, "AI output is only parsed and validated data", "B1"),
    ]),
    ("27", "Engineering safety", [
        ("Design assistance vs certified design disclaimer", G, "DISCLAIMER shown with results", "B1"),
        ("Warnings: missing material, loads, unknown dimensions", G, "reviewChecklist", "B1"),
        ("Warnings: mesh, singularities, convergence, deformation", R, "Needs FEA", "B2"),
        ("Engineering review checklist", G, "Review tab", "B1"),
    ]),
    ("28", "Assumptions panel", [
        ("KNOWN / INFERRED / ASSUMED / UNKNOWN listing", G, "assumptionsPanel; Known / assumed tab", "B1"),
        ("Evidence text for each value", G, "provenance evidence", "B1"),
    ]),
    ("29", "Prompt-to-CAD flow", [
        ("Steps 1-4 parse, spec, CAD, material", G, "Engineering Ask + build", "B1"),
        ("Steps 5-6 supports and load recorded", G, "Spec constraints/loads", "B1"),
        ("Steps 7-10 mesh, FEA, results, FoS", Y, "Closed-form FoS only", "B2"),
        ("Steps 11-12 modify and repeat if FoS low", R, "Needs optimiser", "B3"),
        ("Steps 13-15 drawing, BOM, exports", Y, "STEP export only", "B2"),
    ]),
    ("30", "External drawing example", [
        ("Cylindrical housing text becomes a model", G, "test/spec-build.test.js", "B1"),
        ("Clarification questions for missing values", Y, "Missing list shown; questions are not conversational", "B1"),
        ("Edit specification then regenerate", G, "Form and JSON editor", "B1"),
    ]),
    ("31", "Offline structured prompt mode", [
        ("PART / DIMENSIONS / MATERIAL / FEATURES / LOADS / CONSTRAINTS / ANALYSIS / DRAWING", G, "textspec.js; round trip tested", "B1"),
        ("ASSEMBLY section", R, "Rejected with a clear message", "B3"),
    ]),
    ("32", "Project version control", [
        ("A version for every real change", G, "DesignHistory.add", "B1"),
        ("Restore a version", G, "restore()", "B1"),
        ("Versions stored in the saved project", R, "In memory for the session only", "B2"),
        ("Compare mass and FoS between versions", G, "compare()", "B1"),
    ]),
    ("33", "Performance", [
        ("Deterministic engines used for geometry, maths, meshing, FEA", G, "AI used only to read text", "B1"),
        ("One AI call per interpretation, rate limited", G, "server/engineering.js Limiter", "B1"),
    ]),
    ("34", "Security", [
        ("API keys only on the server", G, "Env vars; never in /api/config", "B1"),
        ("Visitor key used for one request and not stored", G, "tested", "B1"),
        ("Local model address not settable by visitors", G, "LocalProvider config only", "B1"),
        ("OS credential store", R, "Browser app; not applicable until a desktop build", "B4"),
    ]),
    ("35", "Module architecture", [
        ("/ai providers folder", G, "src/ai/providers", "B1"),
        ("/spec folder", G, "src/spec", "B1"),
        ("/fea, /cad, /assemblies folders as named in the brief", Y, "Existing flat layout kept so no feature moved", "B1"),
    ]),
    ("36", "Database", [
        ("Local project database", G, "IndexedDB; storage.test.js", "B0"),
        ("SQLite", R, "IndexedDB used instead (browser)", "B4"),
        ("AI interpretations and assumptions stored with the project", Y, "Spec with provenance saved in project state; interpretations not logged", "B1"),
    ]),
    ("37", "User workflow", [
        ("New project to Engineering Ask to spec to build", G, "Engineering Ask page", "B1"),
        ("Modify parameters then rebuild", G, "Form edits rebuild the model", "B1"),
        ("Simulation, optimise, drawing, export in one flow", Y, "Only STEP export is connected", "B2"),
    ]),
    ("38", "Critical rule", [
        ("LLM is never the source of truth for geometry or numbers", G, "Numbers come from checks.js and the kernel", "B1"),
    ]),
    ("39", "MVP list", [
        ("1 Cross-platform UI", Y, "Browser UI", "B1"),
        ("2 Engineering Ask", G, "", "B1"),
        ("3 Structured specification", G, "", "B1"),
        ("4 Offline specification editor", G, "", "B1"),
        ("5 Parametric CAD generation", G, "", "B1"),
        ("6 3D viewer", G, "", "B0"),
        ("7 STEP export", G, "", "B0"),
        ("8 Basic engineering calculations", G, "", "B1"),
        ("9 AI provider abstraction", G, "", "B1"),
        ("10 Local project storage", G, "", "B0"),
        ("11-18 drawings, meshing, FEA, results, optimisation, assemblies, CFD, advanced sims", R, "Later batches", "B2"),
    ]),
    ("40", "Final objective", [
        ("AI-assisted, not AI-dependent", G, "Verified by tests with every AI failure mode", "B1"),
    ]),
]

def build(path):
    wb = Workbook()
    ws = wb.active
    ws.title = "Features"
    head = ["Code", "Section", "Feature", "Status", "Evidence / what is missing", "Batch"]
    ws.append(head)
    thin = Side(style="thin", color="BBBBBB")
    rows = []
    for sec, name, items in SECTIONS:
        for i, (feature, status, note, batch) in enumerate(items, 1):
            rows.append((f"CB-{sec}-{i:03d}", f"{sec} {name}", feature, status, note, batch))
    codes = [r[0] for r in rows]
    if len(set(codes)) != len(codes):
        sys.exit("duplicate feature codes")
    for r in rows:
        ws.append(list(r))
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="333333")
        c.alignment = Alignment(vertical="center")
    for row in ws.iter_rows(min_row=2):
        status = row[3].value
        for c in row:
            c.border = Border(top=thin, bottom=thin, left=thin, right=thin)
            c.alignment = Alignment(wrap_text=True, vertical="top")
        row[3].fill = PatternFill("solid", fgColor=FILL[status])
        row[3].font = Font(bold=True, color=INK[status])
        row[0].fill = PatternFill("solid", fgColor=FILL[status])
    for col, w in zip("ABCDEF", (12, 34, 58, 12, 74, 8)):
        ws.column_dimensions[col].width = w
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = f"A1:F{len(rows) + 1}"
    last = len(rows) + 1
    # Colours follow the Status cell if someone edits it later.
    for status in (G, Y, R):
        ws.conditional_formatting.add(f"D2:D{last}", FormulaRule(formula=[f'$D2="{status}"'], fill=PatternFill("solid", bgColor=FILL[status]), font=Font(bold=True, color=INK[status])))

    s = wb.create_sheet("Summary", 0)
    s.append(["Section", "Built", "Partial", "Not built", "Total"])
    per = {}
    for code, sec, feature, status, note, batch in rows:
        per.setdefault(sec, Counter())[status] += 1
    for sec, cnt in per.items():
        s.append([sec, cnt[G], cnt[Y], cnt[R], sum(cnt.values())])
    n = len(per) + 1
    s.append(["All features", f"=SUM(B2:B{n})", f"=SUM(C2:C{n})", f"=SUM(D2:D{n})", f"=SUM(E2:E{n})"])
    for c in s[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = PatternFill("solid", fgColor="333333")
    for c in s[n + 1]:
        c.font = Font(bold=True)
    for r in range(2, n + 2):
        s.cell(r, 2).fill = PatternFill("solid", fgColor=FILL[G])
        s.cell(r, 3).fill = PatternFill("solid", fgColor=FILL[Y])
        s.cell(r, 4).fill = PatternFill("solid", fgColor=FILL[R])
    s.column_dimensions["A"].width = 44
    for col in "BCDE":
        s.column_dimensions[col].width = 11
    s.freeze_panes = "A2"
    legend = n + 4
    s.cell(legend, 1, "Green = built and tested. Yellow = partial. Red = not built.").font = Font(italic=True)
    s.cell(legend + 1, 1, "Batch: B0 existed before the spec brief, B1 = this batch, B2-B4 = planned.").font = Font(italic=True)
    s.cell(legend + 2, 1, "Built means it works in the repository and has a test or is used by a tested path.").font = Font(italic=True)
    wb.save(path)
    return rows

if __name__ == "__main__":
    root = Path(__file__).resolve().parent.parent
    out = root / "CADbook_Feature_Register.xlsx"
    rows = build(out)
    c = Counter(r[3] for r in rows)
    print(f"{out.name}: {len(rows)} features  built={c[G]}  partial={c[Y]}  not built={c[R]}")
