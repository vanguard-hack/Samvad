"""Rule-based English -> ISL gloss (same rules as packages/sigml-core/src/gloss.ts; keep in sync).

ISL ordering used (common descriptions of ISL grammar; validate with Deaf signers):
  greeting - time - subject - objects/complements - verb - negation - WH-word - PLEASE
Articles, copulas and auxiliaries are dropped; yes/no questions are flagged for a question face.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal

QuestionType = Literal["wh", "yesno"] | None

DROP = {"a", "an", "the", "am", "is", "are", "was", "were", "be", "been", "being",
        "do", "does", "did", "to", "of", "will", "shall", "would", "should"}
WH = {"what", "where", "when", "who", "whom", "whose", "why", "which", "how"}
NEG = {"not", "no", "never"}
TIME = {"yesterday", "today", "tomorrow", "now", "later", "morning", "evening", "night", "afternoon",
        "tonight", "week", "month", "year", "daily", "always", "sometimes"}
GREETINGS = {"hello", "hi", "namaste", "bye", "thanks", "sorry"}
SUBJECT_PRONOUNS = {"i", "you", "he", "she", "we", "they", "it"}
CONTRACTIONS = {
    "don't": "do not", "doesn't": "does not", "didn't": "did not", "can't": "can not", "won't": "will not",
    "isn't": "is not", "aren't": "are not", "i'm": "i am", "it's": "it is", "you're": "you are",
    "we're": "we are", "they're": "they are",
}
IRREGULAR = {
    "went": "go", "gone": "go", "going": "go", "ate": "eat", "eaten": "eat", "saw": "see", "seen": "see",
    "came": "come", "did": "do", "made": "make", "took": "take", "gave": "give", "bought": "buy",
    "children": "child", "men": "man", "women": "woman", "wanted": "want", "lives": "live",
}
VERBS = {
    "go", "come", "eat", "drink", "want", "need", "like", "love", "live", "work", "study", "read", "write",
    "call", "help", "see", "look", "give", "take", "buy", "sell", "play", "sleep", "know", "understand",
    "learn", "teach", "meet", "wait", "sit", "stand", "run", "walk", "talk", "say", "tell", "ask", "make",
    "open", "close", "pay", "start", "stop", "have",
}
KEEP_S = {"this", "his", "yes", "bus", "us", "was", "is", "has", "does", "always", "sometimes", "news",
          "class", "glass", "please"}


def lemma(w: str) -> str:
    if w in IRREGULAR:
        return IRREGULAR[w]
    if len(w) > 4 and w.endswith("ing"):
        b = w[:-3]
        return b if b in VERBS else b + "e" if b + "e" in VERBS else w
    if len(w) > 3 and w.endswith("ed"):
        b = w[:-2]
        return b if b in VERBS else b + "e" if b + "e" in VERBS else w
    if len(w) > 3 and w.endswith("s") and not w.endswith("ss") and w not in KEEP_S:
        return w[:-1]
    return w


def tokenize(text: str) -> list[str]:
    t = text.lower().replace("’", "'").replace("`", "'")
    for k, v in CONTRACTIONS.items():
        t = t.replace(k, v)
    return [w.replace("'", "") for w in re.split(r"[^a-z0-9']+", t) if w.replace("'", "")]


@dataclass(frozen=True)
class SentenceGloss:
    gloss: list[str]
    question_type: QuestionType


def english_to_gloss(sentence: str) -> SentenceGloss:
    trimmed = sentence.strip()
    words = tokenize(trimmed)
    is_q = trimmed.endswith("?")
    greet, time, wh, neg, verbs, rest = [], [], [], [], [], []
    please = False
    for i, raw in enumerate(words):
        if raw == "please":
            please = True
            continue
        if raw in GREETINGS:
            greet.append(raw)
            continue
        nxt = words[i + 1] if i + 1 < len(words) else ""
        if raw in {"have", "has", "had"} and re.search(r"(ed|en)$", nxt):
            continue  # auxiliary "have" + participle
        if raw in WH:
            wh.append(raw)
            continue
        if raw in NEG:
            neg.append("not")
            continue
        if raw in {"can", "could"}:
            verbs.append("can")
            continue
        if raw in DROP:
            continue
        if raw in TIME:
            time.append(raw)
            continue
        lw = lemma(raw)
        (verbs if lw in VERBS else rest).append(lw)
    subject: list[str] = []
    for idx, w in enumerate(rest):
        if w in SUBJECT_PRONOUNS:
            subject = [rest.pop(idx)]
            break
    gloss = [*greet, *time, *subject, *rest, *verbs, *neg, *wh, *(["please"] if please else [])]
    qt: QuestionType = "wh" if wh else ("yesno" if is_q else None)
    return SentenceGloss([g.upper() for g in gloss], qt)


def split_sentences(text: str) -> list[str]:
    return [s for s in re.split(r"(?<=[.!?])\s+", text) if s.strip()]


def text_to_gloss(text: str) -> SentenceGloss:
    gloss: list[str] = []
    qt: QuestionType = None
    for s in split_sentences(text):
        r = english_to_gloss(s)
        gloss.extend(r.gloss)
        qt = qt or r.question_type
    return SentenceGloss(gloss, qt)
