"""A3 sheet laid out like the Egerton MMEN drawing sheets. Coordinates are mm from the top left."""
from xml.sax.saxutils import escape

FONT = "Century Gothic"


def sheet(info):
    FONT = info.get("font") or "Century Gothic"
    out = ['<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="420mm" height="297mm" viewBox="0 0 420 297">']

    def line(x1, y1, x2, y2, w=0.25):
        out.append(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="black" stroke-width="{w}"/>')

    def rect(x, y, w, h, s=0.25):
        out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="none" stroke="black" stroke-width="{s}"/>')

    def text(x, y, value, size=2.2, bold=False, anchor="start"):
        out.append(f'<text x="{x}" y="{y}" font-family="{FONT}" font-size="{size}" text-anchor="{anchor}" '
                   f'font-weight="{"bold" if bold else "normal"}">{escape(str(value))}</text>')

    rect(5, 5, 410, 287)
    rect(10, 10, 400, 277, 0.7)
    for i in range(8):  # zones 8..1 along the top and bottom
        x = 10 + 50 * i
        text(x + 25, 9, 8 - i, anchor="middle"), text(x + 25, 291, 8 - i, anchor="middle")
        if i:
            line(x, 5, x, 10), line(x, 287, x, 292)
    for i, letter in enumerate("FEDCBA"):
        y = 10 + 277 / 6 * i
        text(7.5, y + 24, letter, anchor="middle"), text(412.5, y + 24, letter, anchor="middle")
        if i:
            line(5, y, 10, y), line(410, y, 415, y)

    # Title block
    rect(221, 233, 189, 54, 0.7)
    for x in (283, 334):
        line(x, 233, x, 287, 0.5)
    for x in (306, 322):
        line(x, 233, x, 279)
    for y in (238, 245, 252, 259, 266, 279):
        line(283, y, 334, y)
    for x, name in ((284, "NAME"), (307, "SIGNATURE"), (323, "DATE")):
        text(x, 236.8, name, 2)
    for y, name in ((241, "DRAWN"), (248, "CHK'D"), (255, "APPV'D"), (262, "MFG"), (269, "Q.A.")):
        text(284, y, name, 1.9)
    text(284, 244, info["author"], 2), text(323, 244, info["date"], 2), text(284, 251, info["checker"], 2)
    text(284, 275, "COMMENTS:", 2), text(284, 279.5, info["comments"], 2), text(284, 285, "DO NOT SCALE DRAWING", 2, True)
    for i, row in enumerate(("UNLESS OTHERWISE SPECIFIED:", "DIMENSIONS ARE IN MILLIMETRES", "SURFACE FINISH: Ra 3.2 µm",
                             "TOLERANCES (ISO 2768-m):", "  LINEAR: ±0.3 (6-30: ±0.2)", "  ANGULAR: ±0°30'")):
        text(222.5, 237 + 3.6 * i, row, 2)
    line(221, 262, 283, 262), line(221, 276, 283, 276)
    text(222.5, 266, "FINISH:  AS MACHINED", 2), text(222.5, 270, "DEBURR AND BREAK", 2), text(222.5, 273.5, "SHARP EDGES (0.3 x 45°)", 2)
    text(222.5, 280, "MATERIAL:", 2), text(222.5, 284.5, info["material"], 2)
    text(336, 238, "EGERTON UNIVERSITY", 3.6, True)
    text(336, 242, "Faculty of Engineering and Technology – Mech. & Manuf. Eng.", 1.9)
    line(334, 244, 410, 244), line(334, 265, 410, 265), line(334, 276, 410, 276)
    text(336, 248, "TITLE:", 2)
    for i, row in enumerate(info["title"][:2]):
        text(336, 254 + 5 * i, row[:38].upper(), 3.4, True)
    line(348, 265, 348, 276), line(398, 265, 398, 276), line(372, 276, 372, 287), line(392, 276, 392, 287)
    text(336, 268.5, "SIZE", 1.8), text(339, 274, "A3", 4, True), text(350, 268.5, "DWG. NO.", 1.8)
    text(350, 274, info["number"], 3.4, True), text(400, 268.5, "REV", 1.8), text(402, 274, "A", 4, True)
    text(336, 279.5, "SCALE:", 1.8), text(336, 285, info["scale"], 3, True)
    text(374, 279.5, "WEIGHT:", 1.8), text(374, 285, info["weight"], 2.6)
    text(394, 279.5, "SHEET", 1.8), text(394, 285, info["sheet"], 3, True)
    # First angle projection symbol
    out.append('<path d="M318 225 L332 223.5 L332 231.5 L318 230 Z" fill="none" stroke="black" stroke-width="0.25"/>')
    for r in (4, 2):
        out.append(f'<circle cx="345" cy="227.5" r="{r}" fill="none" stroke="black" stroke-width="0.25"/>')
    line(314, 227.5, 336, 227.5, 0.18), line(339, 227.5, 351, 227.5, 0.18), line(345, 221.5, 345, 233, 0.18)

    for x, y, value in info.get("labels", []):
        text(x, y, value, 3.2, True)
    for x, y, w, h, data in info.get("images", []):
        out.append(f'<image x="{x}" y="{y}" width="{w}" height="{h}" xlink:href="data:image/png;base64,{data}"/>')
    rows = info.get("parts")
    if rows:  # parts list
        top = 140
        for i, row in enumerate([("ITEM", "DESCRIPTION", "QTY", "MATERIAL / SPECIFICATION")] + rows):
            y = top + 5.5 * i
            rect(227, y, 183, 5.5)
            for x, cell in zip((229, 243, 327, 341), row):
                text(x, y + 3.9, cell, 2.3, i == 0)
        for x in (241, 325, 339):
            line(x, top, x, top + 5.5 * (len(rows) + 1))
    notes = info.get("notes")
    if notes:
        top = info.get("notes_top", 140) + (5.5 * (len(rows) + 1) + 3 if rows else 0)
        shown = []
        for n, note in enumerate(notes, 1):
            words, row = f"{n}. {note}".split(), ""
            for word in words:
                if len(row) + len(word) > 112:
                    shown.append(row)
                    row = "   "
                row += word + " "
            shown.append(row)
        shown = shown[:max(0, int((218 - top - 8) / 4))]
        rect(227, top, 183, 8 + 4 * len(shown))
        text(229, top + 4.5, info["notes_title"], 2.8, True)
        for i, row in enumerate(shown):
            text(229, top + 9.5 + 4 * i, row, 2.2)
    out.append("</svg>")
    return "".join(out)
