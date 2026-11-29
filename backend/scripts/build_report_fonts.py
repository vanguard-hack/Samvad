#!/usr/bin/env python3
"""Build the PDF report fonts in app/assets/fonts from the frontend's font packages.

The consultation report PDF prints English, Hindi, Kannada and Tamil, and names in other
Indian scripts. fpdf2 needs
static TrueType fonts, while the frontend ships variable WOFF2 subsets
(@fontsource-variable/noto-sans-*). This script instances them at regular (400)
and bold (700) weight and saves them as TTF. Run it again only to update the
fonts; the generated files are committed.

    pip install fonttools brotli
    python scripts/build_report_fonts.py

Noto Sans and Inter are licensed under the SIL Open Font License 1.1 (OFL.txt, OFL-Inter.txt).
"""

import shutil
from pathlib import Path

from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

BACKEND = Path(__file__).resolve().parents[1]
SOURCE = BACKEND.parent / "frontend" / "node_modules" / "@fontsource-variable"
OUT = BACKEND / "app" / "assets" / "fonts"

# Output name -> (package, subset file).
FONTS = {
    "NotoSans-Latin": ("noto-sans-devanagari", "noto-sans-devanagari-latin-wght-normal.woff2"),
    "NotoSans-Devanagari": ("noto-sans-devanagari", "noto-sans-devanagari-devanagari-wght-normal.woff2"),
    "NotoSans-Kannada": ("noto-sans-kannada", "noto-sans-kannada-kannada-wght-normal.woff2"),
    "NotoSans-Tamil": ("noto-sans-tamil", "noto-sans-tamil-tamil-wght-normal.woff2"),
    "NotoSans-Bengali": ("noto-sans-bengali", "noto-sans-bengali-bengali-wght-normal.woff2"),
    "NotoSans-Gujarati": ("noto-sans-gujarati", "noto-sans-gujarati-gujarati-wght-normal.woff2"),
    "NotoSans-Gurmukhi": ("noto-sans-gurmukhi", "noto-sans-gurmukhi-gurmukhi-wght-normal.woff2"),
    "NotoSans-Malayalam": ("noto-sans-malayalam", "noto-sans-malayalam-malayalam-wght-normal.woff2"),
    "NotoSans-Oriya": ("noto-sans-oriya", "noto-sans-oriya-oriya-wght-normal.woff2"),
    "NotoSans-Telugu": ("noto-sans-telugu", "noto-sans-telugu-telugu-wght-normal.woff2"),
    # Clinical symbols (½, µ, ±, ²), accented and Greek letters the Noto subsets leave out.
    "Inter-Symbols": ("inter", "inter-latin-wght-normal.woff2"),
    "Inter-LatinExt": ("inter", "inter-latin-ext-wght-normal.woff2"),
    "Inter-Greek": ("inter", "inter-greek-wght-normal.woff2"),
}
WEIGHTS = {"Regular": 400, "Bold": 700}


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (package, file) in FONTS.items():
        for style, weight in WEIGHTS.items():
            font = TTFont(SOURCE / package / "files" / file)
            static = instantiateVariableFont(font, {"wght": weight, "wdth": 100} if "wdth" in [a.axisTag for a in font["fvar"].axes] else {"wght": weight})
            static.flavor = None  # WOFF2 -> plain TrueType
            target = OUT / f"{name}-{style}.ttf"
            static.save(target)
            print(f"{target.relative_to(BACKEND)}  {target.stat().st_size // 1024} KB")
    shutil.copy(SOURCE / "noto-sans-devanagari" / "LICENSE", OUT / "OFL.txt")
    shutil.copy(SOURCE / "inter" / "LICENSE", OUT / "OFL-Inter.txt")


if __name__ == "__main__":
    main()
