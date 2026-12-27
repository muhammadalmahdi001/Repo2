"""Write result surfaces for ParaView (legacy VTK) and spreadsheets (CSV)."""
import csv


def write_vtk(path, skin, title="CADbook result"):
    points, triangles = skin["points"], skin["triangles"]
    lines = ["# vtk DataFile Version 3.0", title, "ASCII", "DATASET POLYDATA"]
    lines.append(f"POINTS {len(points)} double")
    lines += [" ".join(f"{v:.9g}" for v in p) for p in points]
    lines.append(f"POLYGONS {len(triangles)} {4 * len(triangles)}")
    lines += ["3 " + " ".join(map(str, t)) for t in triangles]
    lines.append(f"POINT_DATA {len(points)}")
    lines.append("VECTORS displacement double")
    lines += [" ".join(f"{v:.9g}" for v in u) for u in skin["disp"]]
    lines += ["SCALARS von_mises double 1", "LOOKUP_TABLE default"]
    lines += [f"{s:.9g}" for s in skin["stress"]]
    with open(path, "w") as f:
        f.write("\n".join(lines) + "\n")


def write_csv(path, skin):
    with open(path, "w", newline="") as f:
        out = csv.writer(f)
        out.writerow(["x_mm", "y_mm", "z_mm", "ux_mm", "uy_mm", "uz_mm", "von_mises_MPa"])
        for point, disp, stress in zip(skin["points"], skin["disp"], skin["stress"]):
            out.writerow([*point, *disp, stress])
