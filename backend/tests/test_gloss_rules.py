import pytest

from app.services.gloss_rules import english_to_gloss, lemma, text_to_gloss

# Same cases as packages/sigml-core (keeps the TS and Python engines in step)
CASES = [
    ("I am going to school", "I SCHOOL GO", None),
    ("What is your name?", "YOUR NAME WHAT", "wh"),
    ("Where do you live?", "YOU LIVE WHERE", "wh"),
    ("I ate rice yesterday", "YESTERDAY I RICE EAT", None),
    ("The doctor is not here", "DOCTOR HERE NOT", None),
    ("Do you want water?", "YOU WATER WANT", "yesno"),
    ("My mother is a teacher", "MY MOTHER TEACHER", None),
    ("Please call the doctor tomorrow", "TOMORROW DOCTOR CALL PLEASE", None),
    ("I have 2 cats!", "I 2 CAT HAVE", None),
    ("Hello, how are you?", "HELLO YOU HOW", "wh"),
    ("I don't understand", "I UNDERSTAND NOT", None),
]


@pytest.mark.parametrize("english,gloss,qt", CASES)
def test_isl_order(english: str, gloss: str, qt: str | None) -> None:
    r = english_to_gloss(english)
    assert " ".join(r.gloss) == gloss
    assert r.question_type == qt


def test_lemma_keeps_short_s_words() -> None:
    assert lemma("this") == "this"
    assert lemma("cats") == "cat"
    assert lemma("going") == "go"


def test_multiple_sentences_keep_first_question_type() -> None:
    r = text_to_gloss("Hello. What is your name?")
    assert r.gloss == ["HELLO", "YOUR", "NAME", "WHAT"]
    assert r.question_type == "wh"


def test_empty_and_punctuation_only() -> None:
    assert text_to_gloss("?!").gloss == []
