"""Translation service: English text -> ISL gloss -> playable sign tokens.

Words without a dictionary sign are fingerspelled (one token per letter); numbers use number
signs when the dictionary has them, otherwise digit by digit.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Literal, Protocol

from .gloss_rules import QuestionType, SentenceGloss, text_to_gloss
from .lexicon import LexiconRepository

log = logging.getLogger(__name__)

TokenKind = Literal["sign", "letter", "number"]


class GlossProvider(Protocol):
    def gloss(self, text: str) -> SentenceGloss: ...


class RuleGlossProvider:
    def gloss(self, text: str) -> SentenceGloss:
        return text_to_gloss(text)


@dataclass(frozen=True)
class Token:
    gloss: str  # lexicon name to fetch
    kind: TokenKind
    source: str  # gloss word it came from
    available: bool


@dataclass(frozen=True)
class Translation:
    gloss: list[str]
    tokens: list[Token]
    unknown_words: list[str]
    question_type: QuestionType
    provider: Literal["rules", "llm"]


class TranslationService:
    def __init__(self, lexicon: LexiconRepository, provider: GlossProvider | None = None):
        self._lexicon = lexicon
        self._provider = provider
        self._rules = RuleGlossProvider()

    def translate(self, text: str) -> Translation:
        used: Literal["rules", "llm"] = "rules"
        result: SentenceGloss | None = None
        if self._provider is not None:
            try:
                result = self._provider.gloss(text)
                used = "llm"
            except Exception as exc:  # any provider failure -> deterministic rules
                log.warning("gloss provider failed, using rules: %s", exc)
        if result is None:
            result = self._rules.gloss(text)
        tokens, unknown = self.to_tokens(result.gloss)
        return Translation(result.gloss, tokens, unknown, result.question_type, used)

    def to_tokens(self, gloss: list[str]) -> tuple[list[Token], list[str]]:
        lex = self._lexicon
        tokens: list[Token] = []
        unknown: list[str] = []
        for word in gloss:
            entry = lex.get(word)
            if entry:
                kind: TokenKind = "number" if word.isdigit() else "sign"
                tokens.append(Token(entry.name, kind, word, True))
                continue
            if word.isdigit():
                for d in word:
                    e = lex.get(d)
                    tokens.append(Token(e.name if e else d, "number", word, e is not None))
                continue
            unknown.append(word)
            for ch in word.upper():
                if ch.isalpha():
                    e = lex.get(ch)
                    tokens.append(Token(e.name if e else ch, "letter", word, e is not None))
        return tokens, unknown
