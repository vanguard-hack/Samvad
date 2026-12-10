"""Lexicon repository: the gestural-SiGML sign dictionary, loaded once and served from memory.

Lookups go through an in-memory index only, so user input never touches the file system
(no path traversal). Each entry is validated at load time; broken files are reported, not served.
"""
from __future__ import annotations

import hashlib
import logging
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass, field
from pathlib import Path

log = logging.getLogger(__name__)

_NORMALISE = re.compile(r"[^a-z0-9]+")


def normalise(gloss: str) -> str:
    """Canonical key: lower case, letters/digits only ("Thank-You" -> "thankyou")."""
    return _NORMALISE.sub("", gloss.lower())


@dataclass(frozen=True)
class SignEntry:
    key: str
    name: str  # file stem, as published
    gloss: str  # gloss attribute inside the file
    sigml: str
    two_handed: bool
    has_motion: bool
    etag: str


@dataclass
class LoadReport:
    loaded: int = 0
    rejected: dict[str, str] = field(default_factory=dict)


_MOTIONS = {"directedmotion", "circularmotion", "wristmotion", "fingerplay", "tgt_motion", "rpt_motion",
            "par_motion", "seq_motion", "split_motion"}


def _inspect(sigml: str) -> tuple[str, bool, bool]:
    root = ET.fromstring(sigml)
    signs = list(root.iter("hamgestural_sign"))
    if not signs:
        if any(True for _ in root.iter("hns_sign")):
            raise ValueError("H-SiGML: convert to gestural SiGML first")
        raise ValueError("no hamgestural_sign element")
    gloss = signs[0].get("gloss", "")
    two = False
    motion = False
    for s in signs:
        man = s.find("sign_manual")
        if man is None:
            continue
        two = two or man.get("both_hands") == "true" or man.find("split_handconfig") is not None \
            or man.find("handconstellation") is not None
        motion = motion or any(e.tag in _MOTIONS for e in man.iter())
    return gloss, two, motion


class LexiconRepository:
    def __init__(self, entries: dict[str, SignEntry], report: LoadReport):
        self._entries = entries
        self.report = report
        digest = hashlib.sha256("".join(sorted(e.etag for e in entries.values())).encode()).hexdigest()[:16]
        self.version = digest

    @classmethod
    def load(cls, directory: Path) -> "LexiconRepository":
        if not directory.is_dir():
            raise FileNotFoundError(f"Lexicon directory not found: {directory}")
        entries: dict[str, SignEntry] = {}
        report = LoadReport()
        for path in sorted(directory.glob("*.sigml")):
            try:
                text = path.read_text(encoding="utf-8")
                gloss, two, motion = _inspect(text)
            except (ET.ParseError, ValueError, UnicodeDecodeError) as exc:
                report.rejected[path.name] = str(exc)
                continue
            key = normalise(path.stem)
            if not key:
                report.rejected[path.name] = "empty name"
                continue
            if key in entries and entries[key].name != path.stem:
                # e.g. "Is.sigml" vs "is.sigml": keep the lower-case spelling
                if path.stem != path.stem.lower():
                    continue
            entries[key] = SignEntry(key=key, name=path.stem, gloss=gloss or path.stem, sigml=text, two_handed=two,
                                     has_motion=motion, etag=hashlib.sha256(text.encode()).hexdigest()[:20])
        report.loaded = len(entries)
        if report.rejected:
            log.warning("lexicon: %d files rejected", len(report.rejected))
        log.info("lexicon: %d signs loaded from %s", report.loaded, directory)
        return cls(entries, report)

    def __len__(self) -> int:
        return len(self._entries)

    def __contains__(self, gloss: str) -> bool:
        return normalise(gloss) in self._entries

    def get(self, gloss: str) -> SignEntry | None:
        return self._entries.get(normalise(gloss))

    def words(self) -> list[str]:
        return sorted(e.name for e in self._entries.values())

    def search(self, prefix: str = "", limit: int = 50) -> list[SignEntry]:
        p = normalise(prefix)
        found = [e for k, e in self._entries.items() if k.startswith(p)]
        return sorted(found, key=lambda e: e.key)[:limit]
