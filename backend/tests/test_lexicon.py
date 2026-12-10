from app.services.lexicon import LexiconRepository, normalise


def test_loads_all_signs(lexicon: LexiconRepository) -> None:
    assert len(lexicon) >= 800
    assert not lexicon.report.rejected, lexicon.report.rejected
    assert len(lexicon.version) == 16


def test_lookup_is_normalised(lexicon: LexiconRepository) -> None:
    assert lexicon.get("WATER") is not None
    assert lexicon.get("Thank You") is not None  # thankyou.sigml
    assert normalise("Thank-You!") == "thankyou"


def test_untrusted_names_never_reach_the_file_system(lexicon: LexiconRepository) -> None:
    for bad in ["../../etc/passwd", "..%2f..%2fsecret", "/etc/hosts", "water/../../x"]:
        e = lexicon.get(bad)
        assert e is None or e.key.isalnum()


def test_metadata(lexicon: LexiconRepository) -> None:
    book = lexicon.get("book")
    assert book and book.two_handed and book.has_motion
    water = lexicon.get("water")
    assert water and not water.two_handed


def test_search_prefix(lexicon: LexiconRepository) -> None:
    names = [e.name for e in lexicon.search("tha", 10)]
    assert any(n.lower().startswith("tha") for n in names)
