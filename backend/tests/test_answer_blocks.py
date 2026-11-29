"""Whatever shape the model's answer arrives in, the page gets valid, readable blocks."""

import json
import random
import uuid

import pytest

from app.schemas.samvad_agent import AnswerBlock
from app.services import samvad_agent_service
from app.services.answer_blocks import ALIASES, BLOCKS_SCHEMA, MAX_BLOCKS, MAX_TOTAL, TYPES, parse_answer, plain
from app.services.samvad_tools import humanize_tool_names

SESSION = uuid.uuid4()
keep = lambda text: text  # noqa: E731


def parse(answer=None, fallback=""):
    return parse_answer(answer, fallback, keep)


def test_every_block_type_the_prompt_offers_is_accepted_as_asked():
    item = {"label": "Age", "text": "58", "meta": "today"}
    sent = [
        {"type": "text", "text": "You have **3** consultations."},
        {"type": "heading", "text": "Today"},
        {"type": "list", "items": [{"text": "One"}], "ordered": True},
        {"type": "facts", "title": "Lakshmi", "items": [item]},
        {"type": "stats", "items": [item]},
        {"type": "table", "columns": ["Doctor", "Free"], "rows": [["Dr. Rao", "10:30 AM"]]},
        {"type": "timeline", "items": [item]},
        {"type": "tasks", "items": [item]},
        {"type": "quote", "text": "It burns", "label": "Patient"},
        {"type": "note", "text": "Notes are not connected", "tone": "warning"},
    ]
    blocks = parse({"blocks": sent})
    assert [b.type for b in blocks] == [s["type"] for s in sent]
    assert {b.type for b in blocks} == TYPES == set(BLOCKS_SCHEMA["items"]["properties"]["type"]["enum"])
    assert set(ALIASES.values()) <= TYPES
    assert blocks[0].text == "You have **3** consultations." and blocks[2].ordered
    assert blocks[3].items[0].model_dump() == item and blocks[9].tone == "warning" and blocks[8].label == "Patient"


@pytest.mark.parametrize("wrap", [
    lambda b: {"blocks": b},
    lambda b: {"blocks": json.dumps(b)},
    lambda b: {"blocks": "```json\n" + json.dumps(b, indent=1) + "\n```"},
    lambda b: {"blocks": {"blocks": b}},
    lambda b: {"blocks": json.dumps(b)[:-1] + ",]"},
    lambda b: {"paragraphs": b},
])
def test_the_same_blocks_in_other_wrappings(wrap):
    blocks = parse(wrap([{"type": "text", "text": "Hello"}, {"type": "list", "items": ["a", "b"]}]))
    assert [b.type for b in blocks] == ["text", "list"] and [i.text for i in blocks[1].items] == ["a", "b"]


def test_json_in_plain_text_is_read_and_never_shown_raw():
    body = json.dumps({"blocks": [{"type": "text", "text": "One"}, {"type": "note", "text": "Two"}]})
    assert [b.text for b in parse(fallback=f"Here it is:\n```json\n{body}\n```")] == ["Here it is:", "One", "Two"]
    for cut in range(20, len(body)):  # cut off anywhere
        assert not any("{" in b.text or '"type"' in b.text for b in parse(fallback=body[:cut]))
    assert parse(fallback=body[:-3])[0].text == "One"


@pytest.mark.parametrize(("raw", "kind"), [
    ({"type": "Bullet List", "items": ["a"]}, "list"),
    ({"type": "key-value", "items": {"Age": 58, "Sex": "F"}}, "facts"),
    ({"type": "checklist", "items": [{"task": "Call lab", "owner": "Dr. Rao", "due": "Monday"}]}, "tasks"),
    ({"type": "warning", "text": "Careful"}, "note"),
    ({"type": "mystery", "text": "Still shown"}, "text"),
    ({"text": "No type"}, "text"),
    ({"items": [{"label": "Age", "value": 58}]}, "facts"),
    ({"rows": [{"Doctor": "Dr. Rao", "Count": 3}]}, "table"),
    ("just a string", "text"),
    (42, "text"),
])
def test_other_names_missing_types_and_bare_values(raw, kind):
    (block,) = parse({"blocks": [raw]})
    assert block.type == kind and plain(block)


def test_aliases_keep_their_details():
    (tasks, note, facts) = parse({"blocks": [
        {"type": "todo", "items": [{"task": "Call lab", "owner": "Dr. Rao", "due": "Monday"}]},
        {"type": "warning", "text": "Careful"},
        {"type": "kv", "items": [["Age", 58], {"Sex": "F"}]},
    ]})
    assert tasks.items[0].model_dump() == {"label": "Dr. Rao", "text": "Call lab", "meta": "Monday"}
    assert note.tone == "warning"
    assert [(i.label, i.text) for i in facts.items] == [("Age", "58"), ("Sex", "F")]


@pytest.mark.parametrize("raw", [
    {"columns": ["A", "B"], "rows": [["1"], ["1", "2", "3"]]},
    {"columns": [{"key": "a", "label": "A"}, {"key": "b", "label": "B"}], "rows": [{"a": 1, "b": 2}]},
    {"columns": "A, B", "rows": ["1 | 2", "| 3 | 4 |"]},
    {"rows": [["1", "2"], ["3"]]},
    {"headers": ["A"], "data": [[1, None, True]]},
])
def test_tables_are_always_rectangular(raw):
    (table,) = parse({"blocks": [{"type": "table", **raw}]})
    widths = {len(r) for r in table.rows} | ({len(table.columns)} if table.columns else set())
    assert table.type == "table" and len(widths) == 1


def test_table_labels_come_from_column_objects():
    (table,) = parse({"blocks": [{"type": "table", "columns": [{"key": "pt", "label": "Patient"}], "rows": [{"pt": "Ravi"}]}]})
    assert table.columns == ["Patient"] and table.rows == [["Ravi"]]


def test_markdown_text_becomes_blocks():
    text = """## Today
You have **two** visits, see [the calendar](https://x.test/a).

1. Ravi
2. Meena

- [ ] Call the lab
- [x] Send notes

| Doctor | Free |
|:--|--:|
| Dr. Rao | 10:30 |
| Dr. Iyer |

> It burns at night

---
* one
* `two`"""
    blocks = parse(fallback=text)
    assert [b.type for b in blocks] == ["heading", "text", "list", "tasks", "table", "quote", "list"]
    assert blocks[1].text == "You have **two** visits, see the calendar."
    assert blocks[2].ordered and [i.text for i in blocks[2].items] == ["Ravi", "Meena"]
    assert blocks[4].rows == [["Dr. Rao", "10:30"], ["Dr. Iyer", ""]]
    assert [i.text for i in blocks[6].items] == ["one", "two"]
    # The same inside a text block or the older paragraphs.
    assert [b.type for b in parse({"blocks": [{"type": "text", "text": text}]})] == [b.type for b in blocks]
    assert [b.type for b in parse({"paragraphs": ["Hi", "- a\n- b"]})] == ["text", "list"]


def test_unsafe_or_stray_marks_are_removed_but_comparisons_stay():
    blocks = parse({"blocks": ["<b>Hi</b> <script>x</script> `code` **bold", "BP < 140 and > 90, 5*3"]})
    assert blocks[0].text == "Hi x code bold" and blocks[1].text == "BP < 140 and > 90, 5*3"


def test_internal_tool_names_are_hidden_in_every_field():
    scrub = lambda text: humanize_tool_names(text, {"find_patients"})  # noqa: E731
    blocks = parse_answer({"blocks": [
        {"type": "facts", "title": "find_patients", "items": [{"label": "find_patients", "text": "find_patients", "meta": "find_patients"}]},
        {"type": "table", "columns": ["find_patients"], "rows": [["find_patients"]]},
        {"type": "quote", "text": "find_patients", "label": "find_patients"},
    ]}, "", scrub)
    assert len(blocks) == 3 and "find_patients" not in json.dumps([b.model_dump() for b in blocks])


def test_size_is_limited_so_the_answer_can_be_saved():
    blocks = parse({"blocks": [{"type": "table", "columns": ["क"] * 9, "rows": [["क" * 400] * 9] * 90}] * 40})
    assert 1 <= len(blocks) <= MAX_BLOCKS and sum(len(plain(b)) for b in blocks) <= MAX_TOTAL
    saved = json.dumps([b.model_dump(exclude_defaults=True) for b in blocks], ensure_ascii=False)
    assert len(saved.encode()) < 45_000
    assert [b.type for b in parse({"blocks": ["Hi", {"type": "heading", "text": "Empty part"}]})] == ["text"]


def test_empty_answers_fall_through_to_a_message():
    for answer in (None, {}, {"blocks": []}, {"blocks": "  "}, {"blocks": [{}, None, {"type": "table"}]}, "text", []):
        out = samvad_agent_service.build_reply(SESSION, answer, "", {}, set())
        assert [b.text for b in out.blocks] == [samvad_agent_service.NO_ANSWER]
    out = samvad_agent_service.build_reply(SESSION, {"blocks": []}, "Plain **text**", {}, set())
    assert out.blocks[0].text == "Plain **text**" and out.response == "Plain text"


def test_random_shapes_never_raise():
    rng = random.Random(7)
    leaf = [None, "", "x", "**", "- a\n- b", "|a|\n|-|\n|b|", 3, 1.5, True, "{", "[1", '{"type":', "अ"]
    keys = ["type", "text", "items", "rows", "columns", "title", "label", "tone", "blocks", "paragraphs", "ordered", "data", "meta"]

    def make(depth):
        roll = rng.random()
        if depth == 0 or roll < 0.3:
            return rng.choice(leaf + sorted(TYPES) + sorted(ALIASES))
        if roll < 0.6:
            return [make(depth - 1) for _ in range(rng.randint(0, 4))]
        return {rng.choice(keys): make(depth - 1) for _ in range(rng.randint(0, 5))}

    for _ in range(4000):
        value = make(5)
        for out in (parse({"blocks": value}), parse(fallback=json.dumps(value)[: rng.randint(0, 200)])):
            for block in out:
                AnswerBlock.model_validate(block.model_dump())
                assert plain(block)
