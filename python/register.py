"""Build the Excel feature register from register.csv: python python\\register.py"""
import csv, os
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE = os.path.join(HERE, "register.csv")
TARGET = os.path.join(HERE, "..", "CADbook_register.xlsx")
COLOURS = {"built": "92D050", "partial": "FFFF00", "unbuilt": "FF6666"}
HEADINGS = ["Code", "Feature", "Status", "Evidence or gap"]


def read(path):
    with open(path, newline="", encoding="utf-8") as f:
        rows = list(csv.DictReader(f))
    codes = [r["code"] for r in rows]
    if len(set(codes)) != len(codes):
        raise ValueError("Feature codes must be unique")
    bad = [r["code"] for r in rows if r["status"] not in COLOURS]
    if bad:
        raise ValueError("Unknown status for " + ", ".join(bad))
    return rows


def build(source=SOURCE, target=TARGET):
    rows = read(source)
    book = Workbook()
    sheet = book.active
    sheet.title = "Register"
    sheet.append(HEADINGS)
    for row in rows:
        sheet.append([row["code"], row["feature"], row["status"], row["note"]])
        colour = COLOURS[row["status"]]
        sheet.cell(sheet.max_row, 3).fill = PatternFill("solid", fgColor=colour)
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    for letter, width in zip("ABCD", (12, 48, 12, 70)):
        sheet.column_dimensions[letter].width = width
    for line in sheet.iter_rows(min_row=2):
        for cell in line:
            cell.alignment = Alignment(wrap_text=True, vertical="top")
    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions
    totals = book.create_sheet("Summary")
    totals.append(["Status", "Features"])
    for status in COLOURS:
        totals.append([status, f'=COUNTIF(Register!C:C,"{status}")'])
        totals.cell(totals.max_row, 1).fill = PatternFill("solid", fgColor=COLOURS[status])
    book.save(target)
    return len(rows)


if __name__ == "__main__":
    print(f"{build()} features written to {os.path.normpath(TARGET)}")
