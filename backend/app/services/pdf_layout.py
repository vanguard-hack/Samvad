"""The layout of Samvad's printed documents (reports and prescriptions).

Everything is a bordered row of columns (`DocumentPdf.row`), wrapped first and printed as many
lines at a time as fit. Empty, one-line and many-page fields therefore keep the same structure:
short fields share a row, long ones take the full width, and a row that runs over a page
repeats its titles.

Fonts: Noto Sans for Latin and Indian scripts and Inter for symbols, from app/assets/fonts
(scripts/build_report_fonts.py). Each line is split into runs, one font each, and shaped with
uharfbuzz so Indian-script letters join correctly. Characters no font has are spelled out or
shown as "?" (`printable`): never a box, and never silently dropped, so "½" cannot become "12".
"""

from __future__ import annotations

import datetime as dt
import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, replace
from functools import lru_cache
from pathlib import Path
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fontTools.ttLib import TTFont
from fpdf import FPDF

from app.core.config import get_settings
from app.schemas.reports import PatientAppointment

Color = tuple[int, int, int]

FONTS = Path(__file__).resolve().parents[1] / "assets" / "fonts"
# In order of preference; a font is loaded only when a report needs it.
SCRIPTS = (
    "NotoSans-Latin", "NotoSans-Devanagari", "NotoSans-Kannada", "NotoSans-Tamil", "NotoSans-Bengali", "NotoSans-Gujarati",
    "NotoSans-Gurmukhi", "NotoSans-Malayalam", "NotoSans-Oriya", "NotoSans-Telugu", "Inter-Symbols", "Inter-LatinExt", "Inter-Greek",
)
LATIN = SCRIPTS[0]
LATIN_FONTS = {LATIN, "Inter-Symbols", "Inter-LatinExt", "Inter-Greek"}  # the rest need taller lines
CLINIC = "Samvad Clinic"
NOT_RECORDED = "Not recorded"
DEPARTMENTS = {
    "generalMedicine": "General Medicine",
    "cardiology": "Cardiology",
    "endocrinology": "Endocrinology",
    "orthopaedics": "Orthopaedics",
    "pulmonology": "Pulmonology",
}
SEX = {"F": "Female", "M": "Male", "O": "Other"}

WHITE: Color = (255, 255, 255)
INK: Color = (28, 33, 41)
NATIVE_INK: Color = (45, 55, 72)
MUTED: Color = (92, 100, 112)
RULE: Color = (208, 214, 222)
SOFT: Color = (246, 248, 251)
ACCENT: Color = (20, 83, 136)
ACCENT_SOFT: Color = (231, 239, 247)
ALERT: Color = (166, 61, 20)
ALERT_SOFT: Color = (254, 246, 240)

COLUMN_MAX = 62  # mm: a card taller than this in a column is printed at full width instead
KEEP_WHOLE = 90  # mm: rows up to this tall are moved to the next page rather than split
SECTION_H = 9.6  # mm: a section bar with its space
SIGN_ROOM = 13.0  # mm: room to sign
SEAL_ROOM = 24.0  # mm: room for a stamp
MIN_PART = 16  # mm: the least worth printing of a split row at the bottom of a page


# ---- text ----

# Clinical symbols no bundled font has, written out.
SYMBOLS = {
    "≥": ">=", "≤": "<=", "≠": "not =", "≈": "~", "→": "->", "⇒": "=>", "−": "-", "⁄": "/", "∆": "Δ", "Ω": "Ω",
    "✓": "[yes]", "✔": "[yes]", "☑": "[x]", "✗": "[no]", "✘": "[no]", "☐": "[ ]", "★": "*",
    "●": "•", "▪": "•", "◦": "•", "‣": "•", "∙": "•", "\u00ad": "", "\u2028": "\n", "\u2029": "\n",
    "\u00a0": " ", "\u202f": " ", "\u2009": " ", "\u2007": " ", "\u2011": "-", "\u2010": "-", "\u2012": "-", "\u2015": "—",
}
JOINERS = {"\u200c", "\u200d"}  # needed to shape Indian scripts; never printed on their own
BULLET = re.compile(r"^\s*([-*•–]|\d{1,2}[.)])\s+(?=\S)")
LONE_BULLET = re.compile(r"^[-*•–\s]+$")


@lru_cache
def _font_of() -> dict[str, str]:
    """character -> the first bundled font that has it."""
    found: dict[str, str] = {}
    for name in SCRIPTS:
        for code in TTFont(FONTS / f"{name}-Regular.ttf").getBestCmap():
            found.setdefault(chr(code), name)
    return found


def printable(value: object) -> str:
    """Text the fonts can print. A character is replaced only by something with the same meaning, else "?"."""
    text = "" if value is None else unicodedata.normalize("NFC", str(value))
    text = text.replace("\r\n", "\n").replace("\r", "\n").replace("\t", " ")
    fonts = _font_of()
    out: list[str] = []
    for ch in text:
        ch = SYMBOLS.get(ch, ch)
        if ch in ("", "\n") or ch in JOINERS:
            out.append(ch)
        elif len(ch) == 1 and unicodedata.category(ch) in ("Cc", "Cf"):  # control and invisible formatting characters
            continue
        elif all(c in fonts for c in ch):
            out.append(ch)
        else:
            out.append(_same_meaning(ch, fonts))
    return re.sub(r"\?(?:[ ]?\?)+", "?", "".join(out))


def _same_meaning(ch: str, fonts: dict[str, str]) -> str:
    kind = unicodedata.decomposition(ch).split(">")[0].lstrip("<")
    plain = unicodedata.normalize("NFKD", ch)
    if kind == "fraction":  # 2⅓ -> 2 1/3
        return " " + plain.replace("⁄", "/")
    if kind == "super":  # 10⁹ -> 10^9
        return "^" + plain
    base = "".join(c for c in plain if not unicodedata.combining(c))
    # An accented letter without its accent is still the same letter; anything else is not guessed.
    if base and base.isalnum() and all(c in fonts for c in base):
        return base
    return "?"


def join(*parts: str | None, by: str = " · ") -> str:
    return by.join(p for p in parts if p)


# ---- layout pieces ----

@dataclass
class Line:
    """One printed line: already wrapped to its column."""

    text: str
    height: float
    size: float
    style: str = ""
    indent: float = 0
    marker: str = ""  # bullet or number, drawn before the text
    color: Color | None = None


@dataclass
class Cell:
    """One column of a row: an optional title and text that may run over several pages."""

    text: str | None = ""
    title: str = ""
    lead: str = ""  # a larger first line, e.g. the patient's name
    sub: str = ""  # the same in the patient's language, under the text
    size: float = 9.5
    style: str = ""
    color: Color = INK
    fill: Color = WHITE
    title_color: Color = MUTED
    accent: Color | None = None  # coloured left edge
    empty: str = NOT_RECORDED
    align: str = "L"
    seal: bool = False  # room for a stamp
    sign: bool = False  # room and a line to sign on above the text


@dataclass
class DocumentInfo:
    """What the header and footer of every page say."""

    title: str
    department: str
    appointment_id: str
    date: dt.date
    patient_code: str
    patient_name: str
    author: str
    status: tuple[str, Color, Color] | None  # label, text colour, fill; None: no state on the page
    native_title: str = ""


class DocumentPdf(FPDF):
    """A4 page with a running header and footer, and one layout primitive: a bordered row of columns.

    Every block on the page is a row (`row`). Its columns are wrapped first, then printed as many
    lines at a time as fit, so any amount of text keeps its columns, borders and titles across
    pages. Automatic page breaks are off: rows decide where to break.
    """

    PAD = 2.6
    GAP = 2.6

    def __init__(self, info: DocumentInfo):
        super().__init__(format="A4")
        self.info = info
        self.set_margins(15, 12, 15)
        self.set_auto_page_break(False)
        self.c_margin = 0
        self.bottom = self.h - 18
        self.set_title(printable(join(info.title, info.appointment_id)))
        self.set_author(printable(info.author))
        self.set_creator("Samvad")
        self.set_text_shaping(True)
        self._widths: dict[tuple[str, str], float] = {}  # (style, word) -> width at 10 pt
        self._section: tuple[str, str] | None = None  # a section bar waiting for its first row

    @property
    def width(self) -> float:
        return self.w - self.l_margin - self.r_margin

    # ---- text, one font per run ----
    def font(self, style: str = "", size: float = 9.5, name: str = LATIN) -> None:
        if f"{name.lower()}{style}" not in self.fonts:
            self.add_font(name, style, FONTS / f"{name}-{'Bold' if style else 'Regular'}.ttf")
        self.set_font(name, style, size)

    def runs(self, text: str) -> list[tuple[str, str]]:
        """Text split where the font changes; marks, joiners and shared punctuation stay with their letter."""
        fonts = _font_of()
        out: list[tuple[str, str]] = []
        for ch in text:
            name = fonts.get(ch, LATIN)
            if out and (ch in JOINERS or unicodedata.category(ch)[0] == "M"):
                name = out[-1][0]
            if out and out[-1][0] == name:
                out[-1] = (name, out[-1][1] + ch)
            else:
                out.append((name, ch))
        return out

    def measure(self, text: str, style: str, size: float) -> float:
        """Printed width. Measured word by word and remembered: reports repeat most of their words."""
        total = 0.0
        for word in re.split(r"( )", text):
            if not word:
                continue
            key = (style, word)
            if key not in self._widths:
                width = 0.0
                for name, run in self.runs(word):
                    self.font(style, 10, name)
                    width += self.get_string_width(run)
                self._widths[key] = width
            total += self._widths[key]
        return total * size / 10

    def put(self, x: float, y: float, w: float, h: float, text: str, style: str = "", size: float = 9.5, align: str = "L") -> None:
        """One line of text in a box, in the current text colour."""
        if align != "L":
            spare = w - self.measure(text, style, size)
            x += spare if align == "R" else spare / 2
        # Grouped into runs, each placed where the words before it were measured to end, so wrapped
        # and printed widths agree. A space stays in the run before it when that font has one.
        run, font, start = "", LATIN, x
        for word in re.split(r"( )", text):
            for name, piece in [(font, word)] if word == " " and run and self._has_space(font) else self.runs(word):
                if run and name != font:
                    start += self._print(start, y, h, run, style, size, font)
                    run = ""
                font = name
                run += piece
        if run:
            self._print(start, y, h, run, style, size, font)

    @staticmethod
    @lru_cache
    def _has_space(name: str) -> bool:
        return ord(" ") in TTFont(FONTS / f"{name}-Regular.ttf").getBestCmap()

    def _print(self, x: float, y: float, h: float, run: str, style: str, size: float, name: str) -> float:
        """Print one run and return its width."""
        self.font(style, size, name)
        width = self.get_string_width(run)
        if run.strip():  # nothing to print for a space on its own
            self.set_xy(x, y)
            self.cell(width, h, run)
        return width

    def fit(self, text: str, width: float, style: str, size: float) -> str:
        """One line, shortened with "…" to the width."""
        text = " ".join(printable(text).split())
        if self.measure(text, style, size) <= width:
            return text
        while text and self.measure(text + "…", style, size) > width:
            text = text[:-1]
        return text.rstrip() + "…"

    # ---- every page ----
    def status_pill(self, right: float, y: float) -> float:
        """The document's state, drawn right-aligned; returns its left edge (`right` when it has none)."""
        if self.info.status is None:
            return right
        text, ink, fill = self.info.status
        w = self.measure(text, "B", 7.5) + 6
        self.set_fill_color(*fill)
        self.rect(right - w, y, w, 5.6, style="F", round_corners=True, corner_radius=2.8)
        self.set_text_color(*ink)
        self.put(right - w, y, w, 5.6, text, "B", 7.5, "C")
        return right - w

    def header(self) -> None:
        i = self.info
        right, left = self.w - self.r_margin, self.l_margin
        if self.page_no() == 1:
            self.set_fill_color(*ACCENT)
            self.rect(0, 0, self.w, 27, style="F")
            self.set_text_color(*WHITE)
            self.put(left, 7, 90, 8, CLINIC, "B", 17)
            self.put(left, 15.5, 90, 5, f"Department of {i.department}", "", 9)
            self.put(left, 6, self.width, 6, join(i.title, i.native_title, by=" / "), "B", 11, "R")
            self.put(left, 12.2, self.width, 5, join(i.appointment_id, date_text(i.date)), "", 9, "R")
            self.status_pill(right, 18.4)
            self.set_y(31)
        else:
            edge = self.status_pill(right, 9)
            self.set_text_color(*ACCENT)
            self.put(left, 9, 30, 5.6, CLINIC, "B", 9)
            self.set_text_color(*MUTED)
            # Ids first: a long name is shortened, never the patient's id.
            x = left + 32
            self.put(x, 9, edge - x - 3, 5.6, self.fit(join(i.patient_code, i.appointment_id, date_text(i.date), i.patient_name), edge - x - 3, "", 8.5), "", 8.5)
            self.set_draw_color(*ACCENT)
            self.set_line_width(0.4)
            self.line(left, 16.4, right, 16.4)
            self.set_y(20)

    def footer(self) -> None:
        y = self.h - 13
        self.set_draw_color(*RULE)
        self.set_line_width(0.2)
        self.line(self.l_margin, y, self.w - self.r_margin, y)
        self.set_text_color(*MUTED)
        ids = join(self.info.appointment_id, self.info.patient_code)
        self.put(self.l_margin, y + 1.2, 120, 4.5, f"Confidential patient record · {ids}", "", 7.5)
        # {nb} is replaced when the file is written, so its place is kept with two digits.
        label = f"Page {self.page_no()} of "
        x = self.w - self.r_margin - self.measure(label + "00", "", 7.5)
        self.put(x, y + 1.2, 40, 4.5, label + "{nb}", "", 7.5)

    # ---- wrapping ----
    def wrap(self, text: str | None, width: float, size: float, style: str = "") -> list[Line]:
        """Text wrapped to a column: paragraphs, and "- " / "1." lists with a hanging indent."""
        out: list[Line] = []
        for paragraph in printable(text).split("\n"):
            paragraph = " ".join(paragraph.split(" ")).strip()
            paragraph = re.sub(r" {2,}", " ", paragraph)
            if not paragraph or LONE_BULLET.match(paragraph):
                if not paragraph and out and out[-1].text:
                    out.append(Line("", 1.6, size))  # one small gap between paragraphs
                continue
            marker, indent = "", 0.0
            if m := BULLET.match(paragraph):
                marker = "•" if m.group(1) in "-*•–" else m.group(1)
                paragraph = paragraph[m.end() :]
                indent = max(3.6, self.measure(marker, style, size) + 1.4)
            indic = any(name not in LATIN_FONTS for name, _ in self.runs(paragraph))
            height = size * (0.56 if indic else 0.5)
            for n, piece in enumerate(self._break_lines(paragraph, width - indent, size, style)):
                out.append(Line(piece, height, size, style, indent, marker if n == 0 else ""))
        while out and not out[-1].text:
            out.pop()
        return out

    def _break_lines(self, text: str, width: float, size: float, style: str) -> list[str]:
        space = self.measure(" ", style, size)
        if any(name not in LATIN_FONTS for name, _ in self.runs(text)):
            space *= 1.2  # some Indian-script fonts have a wider space
        lines: list[str] = []
        line, used = "", 0.0
        for word in text.split(" "):
            w = self.measure(word, style, size)
            if line and used + space + w <= width:
                line, used = f"{line} {word}", used + space + w
                continue
            if line:
                lines.append(line)
            while w > width:  # a word longer than the column: cut it between letters
                head = self._head(word, width, size, style)
                lines.append(head)
                word = word[len(head) :]
                w = self.measure(word, style, size)
            line, used = word, w
        return [*lines, line] if line else lines

    def _head(self, word: str, width: float, size: float, style: str) -> str:
        """The longest start of a word that fits, never cutting inside a letter and its marks."""
        ends = [
            i for i in range(1, len(word))
            if unicodedata.category(word[i])[0] != "M" and word[i] not in JOINERS and word[i - 1] not in JOINERS
            and unicodedata.combining(word[i - 1]) != 9  # a virama joins the next letter
        ]
        low, high = 0, len(ends)
        while low < high:
            mid = (low + high) // 2
            if self.measure(word[: ends[mid]], style, size) <= width:
                low = mid + 1
            else:
                high = mid
        return word[: ends[max(0, low - 1)]] if ends else word

    # ---- the row ----
    def space(self) -> float:
        return self.bottom - self.get_y()

    def row(
        self,
        cells: list[Cell],
        widths: list[float] | None = None,
        *,
        gap: float | None = None,
        on_break: Callable[[], None] | None = None,
        joined: bool = False,
    ) -> None:
        """Print columns side by side (equal widths unless given as shares), over as many pages as needed.

        `joined` columns share one box (a table row); otherwise each is its own card. `on_break`
        runs after a page break inside or before the row (e.g. to repeat a table's header).
        """
        boxes = self._boxes(cells, widths, joined)
        titles = [self.wrap(c.title, self._inner(c, w), 8, "B") for c, (_, w) in zip(cells, boxes)]
        bodies = [self._body(c, self._inner(c, w)) for c, (_, w) in zip(cells, boxes)]
        title_h = max((sum(x.height for x in t) for t in titles), default=0)
        title_h += 1.2 if title_h else 0
        total = title_h + max(sum(x.height for x in b) for b in bodies) + 2 * self.PAD
        at = [0] * len(cells)
        continued = False

        bar = SECTION_H if self._section else 0
        if total + bar > self.space():
            # Start on a new page when that keeps a short row whole, or when only a sliver fits here.
            if total <= KEEP_WHOLE or self.space() < bar + title_h + 2 * self.PAD + MIN_PART:
                self._break(on_break)
        self._draw_section()
        while True:
            room = self.space() - title_h - 2 * self.PAD
            parts = [self._take(body, start, room) for body, start in zip(bodies, at)]
            height = max((sum(x.height for x in part) for part in parts), default=0)
            box_h = height + title_h + 2 * self.PAD
            y = self.get_y()
            self._paint(cells, boxes, titles, parts, y, box_h, title_h, continued, joined)
            at = [start + len(part) for start, part in zip(at, parts)]
            if all(a >= len(b) for a, b in zip(at, bodies)):
                self.set_y(y + box_h + (self.GAP if gap is None else gap))
                return
            self._break(on_break)
            continued = True

    def _inner(self, cell: Cell, width: float) -> float:
        return width - 2 * self.PAD - (1 if cell.accent else 0)

    def _body(self, cell: Cell, width: float) -> list[Line]:
        body = self.wrap(cell.text, width, cell.size, cell.style)
        if not body:
            body = self.wrap(cell.empty, width, cell.size, cell.style)
        lead = self.wrap(cell.lead, width, 12, "B")
        room = [Line("", SIGN_ROOM, cell.size)] if cell.sign else []
        if cell.seal:
            return [Line("", SEAL_ROOM, cell.size)]
        sub = self.wrap(cell.sub, width, cell.size)
        for line in sub:
            line.color = cell.color if cell.color == WHITE else NATIVE_INK
        gap = [Line("", 0.8, cell.size)] if sub else []
        return [*lead, *room, *body, *gap, *sub]

    def _boxes(self, cells: list[Cell], widths: list[float] | None, joined: bool) -> list[tuple[float, float]]:
        shares = widths or [1.0] * len(cells)
        between = 0 if joined else self.GAP
        usable = self.width - between * (len(cells) - 1)
        boxes, x = [], self.l_margin
        for share in shares:
            w = usable * share / sum(shares)
            boxes.append((x, w))
            x += w + between
        return boxes

    def _break(self, on_break: Callable[[], None] | None) -> None:
        self.add_page()
        if on_break:
            on_break()

    @staticmethod
    def _take(body: list[Line], start: int, room: float) -> list[Line]:
        """The lines from `start` that fit (at least one, so a row always moves forward)."""
        part: list[Line] = []
        used = 0.0
        for line in body[start:]:
            if part and used + line.height > room:
                break
            part.append(line)
            used += line.height
        left = len(body) - start - len(part)
        if left == 1 and len(part) > 3:  # never a single line alone on the next page
            part.pop()
        return part

    def _paint(
        self,
        cells: list[Cell],
        boxes: list[tuple[float, float]],
        titles: list[list[Line]],
        parts: list[list[Line]],
        y: float,
        h: float,
        title_h: float,
        continued: bool,
        joined: bool,
    ) -> None:
        self.set_draw_color(*RULE)
        self.set_line_width(0.2)
        for cell, (x, w), title, part in zip(cells, boxes, titles, parts):
            self.set_fill_color(*cell.fill)
            self.rect(x, y, w, h, style="DF", round_corners=not joined, corner_radius=1.2)
            if cell.accent:
                self.set_fill_color(*cell.accent)
                self.rect(x, y, 1, h, style="F")
            left = x + self.PAD + (1 if cell.accent else 0)
            inner = self._inner(cell, w)
            at = y + self.PAD
            self.set_text_color(*cell.title_color)
            for n, line in enumerate(title):
                self.put(left, at, inner, line.height, line.text, "B", 8)
                if continued and n == len(title) - 1:
                    used = self.measure(line.text, "B", 8)
                    if used + self.measure(" (continued)", "", 7) <= inner:
                        self.put(left + used, at, inner - used, line.height, " (continued)", "", 7)
                at += line.height
            at = y + self.PAD + title_h
            blank = not self.wrap(cell.text, inner, cell.size, cell.style)
            for line in part:
                self.set_text_color(*(line.color or (MUTED if blank and not line.style else cell.color)))
                if line.height == SIGN_ROOM:
                    self.set_draw_color(*MUTED)
                    self.line(left, at + SIGN_ROOM - 1.5, left + min(inner, 60), at + SIGN_ROOM - 1.5)
                    self.set_draw_color(*RULE)
                if line.marker:
                    self.put(left, at, line.indent, line.height, line.marker, line.style, line.size)
                if line.text:
                    self.put(left + line.indent, at, inner - line.indent, line.height, line.text, line.style, line.size, cell.align)
                at += line.height

    def height_of(self, cell: Cell, width: float) -> float:
        """How tall a card would be, to choose between columns and full width."""
        inner = self._inner(cell, width)
        title = sum(x.height for x in self.wrap(cell.title, inner, 8, "B")) + 1.2
        return title + sum(x.height for x in self._body(cell, inner)) + 2 * self.PAD

    # ---- blocks made of rows ----
    def section(self, title: str, native: str | None = None) -> None:
        """A section bar; drawn with the first row under it, so it is never left alone on a page."""
        self._section = (title, native or "")

    def _draw_section(self) -> None:
        if not self._section:
            return
        title, native = self._section
        self._section = None
        y = self.get_y() + 1
        self.set_fill_color(*ACCENT_SOFT)
        self.rect(self.l_margin, y, self.width, 6.6, style="F", round_corners=True, corner_radius=1.2)
        self.set_fill_color(*ACCENT)
        self.rect(self.l_margin, y, 1.4, 6.6, style="F")
        self.set_text_color(*ACCENT)
        self.put(self.l_margin + 4, y, self.width - 8, 6.6, self.fit(join(title, native, by="  /  "), self.width - 8, "B", 10), "B", 10)
        self.set_y(y + 6.6 + 2)

    def cards(self, cells: list[Cell], widths: list[float] | None = None) -> None:
        """Side by side while every card stays short; otherwise stacked at full width.

        A long field therefore gets a readable line length instead of a tall thin column."""
        boxes = self._boxes(cells, widths, joined=False)
        if all(self.height_of(c, w) <= COLUMN_MAX for c, (_, w) in zip(cells, boxes)):
            self.row(cells, widths)
        else:
            for cell in cells:
                self.row([cell])

    def bilingual(self, english: Cell, native: Cell) -> None:
        """The same field in two languages, line lengths and page breaks kept side by side."""
        self.row([english, native])

    def table(self, columns: list[str | Cell], shares: list[float], rows: list[list[str | Cell]]) -> None:
        """A table whose header repeats on every page it runs onto."""

        def head() -> None:
            cells = [c if isinstance(c, Cell) else Cell(c) for c in columns]
            self.row([replace(c, size=8, style="B", color=WHITE, fill=ACCENT) for c in cells], shares, gap=0, joined=True)

        if self.space() < SECTION_H + 24:  # the bar, the header and a first row stay together
            self.add_page()
        head()
        for n, values in enumerate(rows):
            fill = SOFT if n % 2 else WHITE
            cells = [v if isinstance(v, Cell) else Cell(v) for v in values]
            self.row([replace(c, size=8.5, fill=fill, empty="-") for c in cells], shares, gap=0, joined=True, on_break=head)
        self.set_y(self.get_y() + self.GAP)


# ---- shared wording ----

def department_name(a: PatientAppointment) -> str:
    return DEPARTMENTS.get(a.doctor.department, a.doctor.department)


def date_text(day: dt.date) -> str:
    return f"{day:%d %b %Y}"


def clinic_timezone() -> dt.tzinfo:
    """The clinic's time zone, so printed times match the appointment times."""
    try:
        return ZoneInfo(get_settings().google_calendar_timezone)
    except (ZoneInfoNotFoundError, ValueError):
        return dt.UTC
