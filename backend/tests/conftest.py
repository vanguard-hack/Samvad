from pathlib import Path

import pytest

from app.services.lexicon import LexiconRepository

LEXICON = Path(__file__).resolve().parents[2] / "data" / "lexicon"


@pytest.fixture(scope="session")
def lexicon() -> LexiconRepository:
    return LexiconRepository.load(LEXICON)
