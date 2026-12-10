import json

import pytest

from app.services.gloss_rules import SentenceGloss
from app.services.llm import parse_llm_output
from app.services.translator import TranslationService


def test_dictionary_words_become_signs(lexicon) -> None:
    t = TranslationService(lexicon).translate("What is your name?")
    assert t.gloss == ["YOUR", "NAME", "WHAT"]
    assert all(tok.kind == "sign" and tok.available for tok in t.tokens)
    assert t.provider == "rules"


def test_unknown_words_are_fingerspelled(lexicon) -> None:
    t = TranslationService(lexicon).translate("I ate rice yesterday")
    assert "RICE" in t.unknown_words
    letters = [tok.gloss.upper() for tok in t.tokens if tok.source == "RICE"]
    assert letters == ["R", "I", "C", "E"]
    assert all(tok.kind == "letter" for tok in t.tokens if tok.source == "RICE")


def test_letter_without_sign_is_marked_unavailable(lexicon) -> None:
    # the dictionary's "P" file is broken and excluded, so P cannot be fingerspelled
    t = TranslationService(lexicon).translate("pop")
    p = [tok for tok in t.tokens if tok.gloss.upper() == "P"]
    assert p and not any(tok.available for tok in p)


def test_numbers(lexicon) -> None:
    t = TranslationService(lexicon).translate("I have 2 cats")
    assert any(tok.kind == "number" and tok.gloss == "2" for tok in t.tokens)


class FailingProvider:
    def gloss(self, text: str) -> SentenceGloss:
        raise TimeoutError("llm down")


class FixedProvider:
    def gloss(self, text: str) -> SentenceGloss:
        return SentenceGloss(["YOUR", "NAME", "WHAT"], "wh")


def test_provider_failure_falls_back_to_rules(lexicon) -> None:
    t = TranslationService(lexicon, FailingProvider()).translate("What is your name?")
    assert t.provider == "rules" and t.gloss == ["YOUR", "NAME", "WHAT"]


def test_provider_used_when_healthy(lexicon) -> None:
    assert TranslationService(lexicon, FixedProvider()).translate("anything").provider == "llm"


def test_llm_output_validation() -> None:
    ok = parse_llm_output(json.dumps({"gloss": ["you", "name", "what"], "question_type": "wh"}))
    assert ok.gloss == ["YOU", "NAME", "WHAT"]
    for bad in [{"gloss": []}, {"gloss": ["<script>"]}, {"gloss": ["A"], "question_type": "maybe"}, {"gloss": "YOU"}]:
        with pytest.raises(ValueError):
            parse_llm_output(json.dumps(bad))
