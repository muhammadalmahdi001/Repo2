"""Builds the Egerton report PDF, laid out like the MMEN assignment report (A4, Times, sizes in points)."""
import base64, datetime, json, os, re, tempfile
from xml.sax.saxutils import escape
from reportlab.lib.colors import black
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import BaseDocTemplate, Frame, Image, NextPageTemplate, PageBreak, PageTemplate, Paragraph, Spacer, Table
from reportlab.platypus.tableofcontents import TableOfContents
from pypdf import PdfWriter

HERE = os.path.dirname(os.path.abspath(__file__))
LAST = os.path.join(tempfile.gettempdir(), "cadbook-last.txt")  # folder of the latest FreeCAD drawing
W, H = 595, 842


def fonts():
    sets = [(os.path.join(os.environ.get("WINDIR", "C:\\Windows"), "Fonts"), "times.ttf", "timesbd.ttf"),
            ("/usr/share/fonts/truetype/liberation", "LiberationSerif-Regular.ttf", "LiberationSerif-Bold.ttf")]
    for folder, plain, bold in sets:
        if os.path.exists(os.path.join(folder, plain)):
            pdfmetrics.registerFont(TTFont("Body", os.path.join(folder, plain)))
            pdfmetrics.registerFont(TTFont("BodyB", os.path.join(folder, bold)))
            pdfmetrics.registerFontFamily("Body", normal="Body", bold="BodyB")
            return "Body", "BodyB"
    return "Times-Roman", "Times-Bold"


def build(job):
    if not os.path.exists(LAST):
        raise ValueError("Draw something in FreeCAD first.")
    with open(LAST, encoding="utf-8") as f:
        folder = f.read().strip()
    plain, bold = fonts()
    body = ParagraphStyle("body", fontName=plain, fontSize=12, leading=18, alignment=4)
    indented = ParagraphStyle("in", parent=body, firstLineIndent=15)
    h1 = ParagraphStyle("h1", fontName=bold, fontSize=14, leading=18, spaceBefore=18, spaceAfter=18, keepWithNext=1)
    h2 = ParagraphStyle("h2", parent=h1, fontSize=12, spaceBefore=12, spaceAfter=10)
    caption = ParagraphStyle("cap", fontName=bold, fontSize=11, leading=14, alignment=1, spaceBefore=6, spaceAfter=10, keepWithNext=1)
    cell = ParagraphStyle("cell", fontName=plain, fontSize=10.5, leading=13)
    out = os.path.join(folder, "report.pdf")

    def cover(c, doc):
        def centre(y, value, size=14, font=bold):
            c.setFont(font, size)
            c.drawCentredString(319, H - y - size * 0.8, value)
        centre(91, "EGERTON UNIVERSITY", 16)
        logo = ImageReader(os.path.join(HERE, "egerton.jpg"))
        lw, lh = logo.getSize()
        c.drawImage(logo, 319 - 52, H - 225, 104, min(105, 104 * lh / lw), preserveAspectRatio=True)
        for y, value in ((243, "FACULTY OF ENGINEERING AND TECHNOLOGY"), (265, "DEPARTMENT OF MECHANICAL AND MANUFACTURING"),
                         (287, "ENGINEERING"), (349, str(job.get("course") or "MMEN 420: JIGS AND FIXTURES")), (371, "ASSIGNMENT")):
            centre(y, value)
        title = Paragraph(escape(str(job.get("title", "Design"))).upper(), ParagraphStyle("t", fontName=bold, fontSize=14, leading=22, alignment=1))
        _, th = title.wrap(400, 110)
        title.drawOn(c, 119, H - 424 - th)
        for y, value in ((549, "Name: " + str(job.get("name", ""))), (569, "Registration No.: " + str(job.get("reg", ""))),
                         (589, "Lecturer: " + str(job.get("lecturer", "")))):
            centre(y, value, 12, plain)
        centre(678, "EGERTON UNIVERSITY")
        centre(700, datetime.date.today().strftime("%B %Y").upper())

    def number(value):
        def draw(c, doc):
            c.setFont(plain, 12)
            c.drawCentredString(319, H - 808, value(doc.page))
        return draw

    class Doc(BaseDocTemplate):
        def afterFlowable(self, item):
            if getattr(item, "style", None) is h1 and getattr(item, "listed", True):
                self.notify("TOCEntry", (0, item.getPlainText(), self.page - 2))

    frame = Frame(113, 56, 411, H - 56 - 70, 0, 0, 0, 0)
    doc = Doc(out, pagesize=(W, H))
    doc.addPageTemplates([PageTemplate("cover", [frame], onPage=cover), PageTemplate("front", [frame], onPage=number(lambda n: "i")),
                          PageTemplate("body", [frame], onPage=number(lambda n: str(n - 2)))])
    toc = TableOfContents(levelStyles=[ParagraphStyle("toc", fontName=plain, fontSize=12, leading=30)], dotsMinLevel=0)
    head = Paragraph("TABLE OF CONTENTS", ParagraphStyle("th", parent=h1, alignment=1, spaceBefore=0))
    story = [NextPageTemplate("front"), PageBreak(), head, toc, NextPageTemplate("body"), PageBreak()]

    figures, tables, rows, last, previous = 0, 0, [], "", None

    def table():
        nonlocal tables
        tables += 1
        columns = max(len(r) for r in rows)
        data = [[Paragraph(f"<b>{v}</b>" if i == 0 else v, cell) for v in r + [""] * (columns - len(r))] for i, r in enumerate(rows)]
        story.append(Paragraph(f"Table {tables}: {escape(last)}", caption))
        story.append(Table(data, colWidths=[411 / columns] * columns, repeatRows=1,
                           style=[("GRID", (0, 0), (-1, -1), 0.5, black), ("VALIGN", (0, 0), (-1, -1), "TOP")], spaceAfter=10))
        rows.clear()

    def figure(file, text):
        nonlocal figures
        path = os.path.join(folder, file)
        if os.path.exists(path):
            figures += 1
            story.extend([Image(path, 360, 257), Paragraph(f"Figure {figures}: {text}", caption)])

    for line in [l.strip().replace("**", "") for l in str(job.get("text", "")).split("\n")] + [""]:
        if line.startswith("|"):
            if not re.fullmatch(r"[|\s:-]+", line):
                rows.append([escape(v.strip()) for v in line.strip("|").split("|")])
            continue
        if rows:
            table()
        if not line:
            continue
        mark = re.match(r"(#+)\s*(.*)", line)
        if mark:
            top = len(mark[1]) < 3
            last = re.sub(r"^[\d.]+\s*", "", mark[2])
            if top and last.lower().startswith("calculations"):
                figure("fig_assembled.png", "Assembled (isometric)")
                figure("fig_exploded.png", "Exploded view")
            story.append(Paragraph(escape(("REFERENCES" if last.lower() == "references" else mark[2].upper()) if top else mark[2]), h1 if top else h2))
            previous = None
        elif line.startswith("- "):
            story.append(Paragraph(escape(line[2:]), ParagraphStyle("b", parent=body, leftIndent=28, bulletIndent=14), bulletText="•"))
        else:
            story.append(Paragraph(escape(line), indented if previous == "p" else body))
            previous = "p"
    story.append(Paragraph("APPENDIX A: DRAWING SHEETS", h1))
    story.append(Paragraph("The A3 drawing sheets are attached after this page. Every sheet has the title block and zone border.", body))
    doc.multiBuild(story)

    book = PdfWriter()
    book.append(out)
    sheets = os.path.join(folder, "drawings.pdf")
    if os.path.exists(sheets):
        book.append(sheets)
    whole = os.path.join(folder, "full-report.pdf")
    book.write(whole)
    with open(whole, "rb") as f:
        return {"pdf": base64.b64encode(f.read()).decode()}
