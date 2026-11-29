"""The Samvad Assistant's answer as display blocks, whatever shape the model sent it in.

The answer tool asks for `blocks` (see BLOCKS_SCHEMA). Models don't always comply: blocks
may arrive as a JSON string, as one object, with other type names, with fields missing,
as plain strings, or as Markdown in ordinary text. `parse_answer` accepts all of these and
always returns at least one valid, size-limited block; it never raises.

Text may contain **bold**; every other Markdown mark is removed or turned into a block.
"""

import json
import re
from collections.abc import Callable
from typing import Any

from app.schemas.samvad_agent import AnswerBlock, AnswerItem

MAX_BLOCKS = 14
MAX_ITEMS = 30
MAX_ROWS = 30
MAX_COLUMNS = 6
MAX_TEXT = 1500  # one block's text
MAX_CELL = 300  # one title, label, list item or table cell
MAX_TOTAL = 10_000  # the whole answer: it is saved with the chat (assistant_messages.details, 64 KB)

BLOCKS_SCHEMA: dict[str, Any] = {
    "type": "array",
    "description": "The answer, in display order. No Markdown except **bold**.",
    "items": {
        "type": "object",
        "properties": {
            "type": {
                "type": "string",
                "enum": ["text", "heading", "list", "facts", "stats", "table", "timeline", "tasks", "quote", "note"],
            },
            "title": {"type": "string", "description": "Optional short title"},
            "text": {"type": "string", "description": "For text, heading, quote and note"},
            "items": {
                "type": "array",
                "description": "For list, facts, stats, timeline and tasks",
                "items": {
                    "type": "object",
                    "properties": {
                        "label": {"type": "string", "description": "Field name, time, or task owner"},
                        "text": {"type": "string", "description": "The value, event, point or task"},
                        "meta": {"type": "string", "description": "Small extra detail, e.g. a due date"},
                    },
                    "required": ["text"],
                },
            },
            "columns": {"type": "array", "items": {"type": "string"}, "description": "For table"},
            "rows": {"type": "array", "items": {"type": "array", "items": {"type": "string"}}, "description": "For table"},
            "ordered": {"type": "boolean", "description": "For list: true when the order matters"},
            "label": {"type": "string", "description": "For quote: who said it"},
            "tone": {"type": "string", "enum": ["info", "success", "warning"], "description": "For note"},
        },
        "required": ["type"],
    },
}

# Other names models use for the block types.
ALIASES = {
    "paragraph": "text", "p": "text", "markdown": "text", "summary": "text", "message": "text",
    "header": "heading", "title": "heading", "h1": "heading", "h2": "heading", "h3": "heading", "section": "heading",
    "bullets": "list", "bullet_list": "list", "bulleted_list": "list", "unordered_list": "list", "ul": "list",
    "numbered_list": "list", "ordered_list": "list", "ol": "list", "steps": "list",
    "key_value": "facts", "key_values": "facts", "keyvalue": "facts", "kv": "facts", "fields": "facts",
    "details": "facts", "patient": "facts", "profile": "facts", "card": "facts",
    "metrics": "stats", "numbers": "stats", "counts": "stats", "kpis": "stats",
    "grid": "table", "schedule": "timeline", "agenda": "timeline", "events": "timeline",
    "checklist": "tasks", "todo": "tasks", "todos": "tasks", "action_items": "tasks", "actions": "tasks",
    "blockquote": "quote", "transcript": "quote", "excerpt": "quote",
    "callout": "note", "info": "note", "warning": "note", "success": "note", "alert": "note", "tip": "note",
}
TYPES = {"text", "heading", "list", "facts", "stats", "table", "timeline", "tasks", "quote", "note"}
ITEM_TYPES = {"list", "facts", "stats", "timeline", "tasks"}
ORDERED_NAMES = {"numbered_list", "ordered_list", "ol", "steps"}

_FENCE = re.compile(r"^```[\w-]*\s*\n?|\n?```\s*$")
_HEADING = re.compile(r"^#{1,6}\s+(.+?)\s*#*$")
_BULLET = re.compile(r"^\s*[-*•‣]\s+(.+)$")
_TASK = re.compile(r"^\[([ xX])\]\s*(.+)$")
_NUMBERED = re.compile(r"^\s*\d{1,3}[.)]\s+(.+)$")
_QUOTE = re.compile(r"^>\s?(.*)$")
_TABLE_ROW = re.compile(r"^\s*\|.*\|\s*$")
_TABLE_RULE = re.compile(r"^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$")
_RULE = re.compile(r"^\s*([-*_])(\s*\1){2,}\s*$")

# Text that is (partly) our own block JSON, and the readable strings inside it.
_BLOCK_JSON = re.compile(r'[{,]\s*"(?:type|blocks|paragraphs|items)"\s*:')
_JSON_TEXT = re.compile(r'"(?:text|title)"\s*:\s*"((?:[^"\\]|\\.)+)')

Scrub = Callable[[str], str]


def parse_answer(answer: Any, fallback: str, scrub: Scrub) -> list[AnswerBlock]:
    """The answer's blocks: from `blocks`, else the older `paragraphs`, else the model's plain text."""
    answer = answer if isinstance(answer, dict) else {}
    for raw in (answer.get("blocks"), answer.get("paragraphs"), answer.get("text"), fallback):
        blocks = _limit(_blocks(raw, scrub))
        if blocks:
            return blocks
    return []


def plain(block: AnswerBlock) -> str:
    """A block as plain text: for the conversation memory and the saved message."""
    lines = [block.title or ""]
    if block.type == "table":
        lines += [" | ".join(row) for row in ([block.columns] if block.columns else []) + block.rows]
    elif block.items:
        lines += [_item_line(i, n if block.ordered else None) for n, i in enumerate(block.items, 1)]
    else:
        lines.append(f"{block.label}: {block.text}" if block.label else block.text)
    return "\n".join(line for line in lines if line).replace("**", "")


def _item_line(item: AnswerItem, number: int | None) -> str:
    text = f"{item.label}: {item.text}" if item.label else item.text
    if item.meta:
        text += f" ({item.meta})"
    return f"{number}. {text}" if number else f"- {text}"


# ---- reading whatever the model sent ----

def _blocks(raw: Any, scrub: Scrub, depth: int = 0) -> list[AnswerBlock]:
    if raw is None or depth > 3:
        return []
    if isinstance(raw, str):
        value = _json(raw)
        if value is not None:
            return _blocks(value, scrub, depth + 1)
        return _salvage(raw, scrub, depth) if _BLOCK_JSON.search(raw) else _markdown(raw, scrub)
    if isinstance(raw, dict):
        for key in ("blocks", "paragraphs"):
            if key in raw:
                return _blocks(raw[key], scrub, depth + 1)
        return _block(raw, scrub)
    if isinstance(raw, list):
        out: list[AnswerBlock] = []
        for entry in raw:
            out += _blocks(entry, scrub, depth + 1)
        return out
    return _markdown(str(raw), scrub)


def _json(text: str) -> Any:
    """The JSON object or list in a string (code fences allowed), or None for ordinary text."""
    body = _FENCE.sub("", text.strip()).strip()
    if not (body.startswith("{") and body.endswith("}")) and not (body.startswith("[") and body.endswith("]")):
        return None
    for candidate in (body, re.sub(r",(\s*[}\]])", r"\1", body)):  # a trailing comma is the usual slip
        try:
            value = json.loads(candidate, strict=False)  # raw line breaks inside strings are fine
        except (ValueError, RecursionError):
            continue
        return value if isinstance(value, (dict, list)) else None
    return None


def _salvage(text: str, scrub: Scrub, depth: int) -> list[AnswerBlock]:
    """Block JSON mixed with prose, or cut off half-way: keep every complete block, never show raw JSON."""
    decoder = json.JSONDecoder(strict=False)
    start = text.find("{")
    out = _markdown(text[: max(start, 0)].rstrip(" \n[:"), scrub)
    at = start
    while at != -1:
        try:
            value, end = decoder.raw_decode(text, at)
        except (ValueError, RecursionError):
            at = text.find("{", at + 1)
            continue
        out += _blocks(value, scrub, depth + 1)
        at = text.find("{", end)
    if not out:
        out = [AnswerBlock(type="text", text=t) for s in _JSON_TEXT.findall(text) if (t := _text(s.replace("\\n", " "), scrub, MAX_TEXT))]
    return out


def _block(raw: dict[str, Any], scrub: Scrub) -> list[AnswerBlock]:
    name = re.sub(r"[\s-]+", "_", str(raw.get("type") or "").strip().lower())
    kind = name if name in TYPES else ALIASES.get(name) or _infer(raw)
    title = _text(raw.get("title"), scrub, MAX_CELL)
    text = next((raw[k] for k in ("text", "content", "value", "body") if isinstance(raw.get(k), (str, int, float))), "")

    if kind == "table":
        table = _table(raw, title, scrub)
        if table:
            return [table]
        kind = "list"  # a table without usable rows: show whatever else it holds
    if kind in ITEM_TYPES:
        source = next((raw[k] for k in ("items", "fields", "facts", "rows", "data", "content", "text") if raw.get(k)), None)
        items = _items(source, scrub)
        if items:
            return [AnswerBlock(type=kind, title=title, items=items, ordered=kind == "list" and (_true(raw.get("ordered")) or name in ORDERED_NAMES))]
        return _markdown(str(text or title), scrub)
    if kind == "heading":
        text = _text(text or title, scrub, MAX_CELL).replace("**", "")
        return [AnswerBlock(type="heading", text=text)] if text else []
    if kind in ("quote", "note"):
        body = _text(text, scrub, MAX_TEXT)
        if not body:
            return _blocks(raw.get("items"), scrub, 2)
        tone = str(raw.get("tone") or name).lower()
        if kind == "quote":
            return [AnswerBlock(type="quote", title=title, text=body, label=_text(raw.get("label") or raw.get("speaker"), scrub, MAX_CELL))]
        return [AnswerBlock(type="note", title=title, text=body, tone=tone if tone in ("success", "warning") else "info")]
    # Text, or a type we don't know: it may still hold Markdown structure.
    out = _markdown(str(text), scrub)
    if not out and raw.get("items"):
        return [AnswerBlock(type="list", title=title, items=items)] if (items := _items(raw["items"], scrub)) else []
    return ([AnswerBlock(type="heading", text=title.replace("**", ""))] if title and out else []) + out


def _infer(raw: dict[str, Any]) -> str:
    if raw.get("rows") and isinstance(raw["rows"], list):
        return "table"
    items = raw.get("items")
    if isinstance(items, dict) or (isinstance(items, list) and items and all(isinstance(i, dict) and i.get("label") for i in items)):
        return "facts"
    if items:
        return "list"
    return "text"


def _items(raw: Any, scrub: Scrub) -> list[AnswerItem]:
    if isinstance(raw, str):
        value = _json(raw)
        raw = value if value is not None else [m.group(1) if (m := _BULLET.match(x) or _NUMBERED.match(x)) else x for x in raw.splitlines()]
    if isinstance(raw, dict):  # {"Age": 58, "Sex": "F"}
        raw = [{"label": k, "text": v} for k, v in raw.items()]
    if not isinstance(raw, list):
        return []
    out: list[AnswerItem] = []
    for entry in raw[: MAX_ITEMS * 2]:
        label = meta = ""
        if isinstance(entry, dict):
            label = _first(entry, "label", "key", "name", "time", "owner", "title")
            meta = _first(entry, "meta", "due", "detail", "note")
            value = _first(entry, "text", "value", "content", "description", "task", "event")
            if not value and len(entry) == 1:  # {"Age": 58}
                label, value = next(iter(entry.items()))
            if not value:
                label, value = "", label
        elif isinstance(entry, (list, tuple)) and len(entry) >= 2:  # ["Age", "58"]
            label, value = entry[0], ", ".join(_flat(x) for x in entry[1:])
        else:
            value = entry
        text = _text(value, scrub, MAX_CELL)
        if text:
            out.append(AnswerItem(label=_text(label, scrub, MAX_CELL).replace("**", ""), text=text, meta=_text(meta, scrub, MAX_CELL)))
    return out[:MAX_ITEMS]


def _table(raw: dict[str, Any], title: str, scrub: Scrub) -> AnswerBlock | None:
    rows_in = next((raw[k] for k in ("rows", "data", "items") if raw.get(k)), None)
    if isinstance(rows_in, str):
        rows_in = _json(rows_in)
    if not isinstance(rows_in, list):
        return None
    columns_in = raw.get("columns") or raw.get("headers") or []
    if isinstance(columns_in, str):
        columns_in = _json(columns_in) or [c.strip() for c in columns_in.split("|" if "|" in columns_in else ",")]
    if not isinstance(columns_in, list):
        columns_in = []
    # A column may be {"key": "pt", "label": "Patient"}: show the label, read dict rows by the key.
    keys = [_first(c, "key", "name", "label") if isinstance(c, dict) else _flat(c) for c in columns_in]
    names = [_first(c, "label", "title", "name", "key") if isinstance(c, dict) else _flat(c) for c in columns_in]
    if not keys and rows_in and isinstance(rows_in[0], dict):
        keys = names = [str(k) for k in rows_in[0]]
    rows: list[list[str]] = []
    for r in rows_in[:MAX_ROWS]:
        if isinstance(r, dict):
            cells = [r.get(k) for k in keys] if any(k in r for k in keys) else list(r.values())
        elif isinstance(r, (list, tuple)):
            cells = list(r)
        else:
            cells = [c.strip() for c in _flat(r).strip().strip("|").split("|")]
        rows.append([_text(c, scrub, MAX_CELL) for c in cells])
    rows = [r for r in rows if any(r)]
    if not rows:
        return None
    return _table_block([_text(c, scrub, MAX_CELL).replace("**", "") for c in names], rows, title)


def _table_block(columns: list[str], rows: list[list[str]], title: str = "") -> AnswerBlock:
    """Every row as wide as the table, so the page never meets a ragged row."""
    width = min(MAX_COLUMNS, max([len(columns), *(len(r) for r in rows)]))
    fit = lambda cells: (cells + [""] * width)[:width]  # noqa: E731
    return AnswerBlock(type="table", title=title, columns=fit(columns) if any(columns) else [], rows=[fit(r) for r in rows])


# ---- Markdown in ordinary text ----

def _markdown(text: str, scrub: Scrub) -> list[AnswerBlock]:
    out: list[AnswerBlock] = []
    para: list[str] = []

    def flush() -> None:
        body = _text("\n".join(para), scrub, MAX_TEXT, keep_lines=True)
        para.clear()
        if body:
            out.append(AnswerBlock(type="text", text=body))

    lines = [line for line in str(text or "").replace("\r", "").split("\n") if not line.strip().startswith("```")]
    i = 0
    while i < len(lines):
        line = lines[i]
        if not line.strip() or _RULE.match(line):
            flush()
            i += 1
            continue
        if m := _HEADING.match(line.strip()):
            flush()
            title = _text(m.group(1), scrub, MAX_CELL).replace("**", "")
            if title:
                out.append(AnswerBlock(type="heading", text=title))
            i += 1
            continue
        if _TABLE_ROW.match(line) and i + 1 < len(lines) and _TABLE_RULE.match(lines[i + 1]):
            flush()
            columns = _cells(line, scrub)
            i += 2
            rows = []
            while i < len(lines) and _TABLE_ROW.match(lines[i]):
                rows.append(_cells(lines[i], scrub))
                i += 1
            if rows:
                out.append(_table_block([c.replace("**", "") for c in columns], rows[:MAX_ROWS]))
            continue
        for pattern, ordered in ((_BULLET, False), (_NUMBERED, True)):
            if not pattern.match(line):
                continue
            flush()
            found: list[str] = []
            while i < len(lines) and (m := pattern.match(lines[i])):
                found.append(m.group(1))
                i += 1
            tasks = [_TASK.match(x) for x in found]
            is_tasks = all(tasks)
            items = _items([t.group(2) for t in tasks] if is_tasks else found, scrub)
            if items:
                out.append(AnswerBlock(type="tasks" if is_tasks else "list", items=items, ordered=ordered and not is_tasks))
            break
        else:
            if _QUOTE.match(line):
                flush()
                quoted = []
                while i < len(lines) and (m := _QUOTE.match(lines[i])):
                    quoted.append(m.group(1))
                    i += 1
                body = _text("\n".join(quoted), scrub, MAX_TEXT, keep_lines=True)
                if body:
                    out.append(AnswerBlock(type="quote", text=body))
                continue
            para.append(line)
            i += 1
    flush()
    return out


def _cells(line: str, scrub: Scrub) -> list[str]:
    return [_text(c, scrub, MAX_CELL) for c in line.strip().strip("|").split("|")]


# ---- small helpers ----

def _text(value: Any, scrub: Scrub, limit: int, *, keep_lines: bool = False) -> str:
    """Display text: **bold** kept when balanced, other marks removed, links reduced to their label."""
    text = _flat(value)
    text = re.sub(r"!?\[([^\]]*)\]\([^)\s]*\)", r"\1", text)
    text = re.sub(r"__(.+?)__", r"**\1**", text)
    text = re.sub(r"`+|^#{1,6}\s+", "", text, flags=re.MULTILINE)
    text = re.sub(r"<[^<>\n]{1,200}>", "", text) if re.search(r"</?[a-zA-Z]", text) else text
    if not keep_lines:
        text = re.sub(r"[ \t]+", " ", text)
    text = scrub(text).strip()
    if len(text) > limit:
        text = text[: limit - 1].rstrip() + "…"
    return text if text.count("**") % 2 == 0 else text.replace("**", "")


def _flat(value: Any) -> str:
    if value is None:
        return ""
    if isinstance(value, bool):
        return "Yes" if value else "No"
    if isinstance(value, (list, tuple)):
        return ", ".join(x for x in (_flat(v) for v in value) if x)
    if isinstance(value, dict):
        return ", ".join(f"{k}: {_flat(v)}" for k, v in value.items())
    return str(value)


def _first(entry: dict[str, Any], *keys: str) -> Any:
    return next((entry[k] for k in keys if entry.get(k) not in (None, "", [], {})), "")


def _true(value: Any) -> bool:
    return value is True or str(value).strip().lower() in ("true", "yes", "1")


def _size(block: AnswerBlock) -> int:
    return len(plain(block))


def _limit(blocks: list[AnswerBlock]) -> list[AnswerBlock]:
    """At most MAX_BLOCKS blocks and MAX_TOTAL characters, cut at block and row boundaries."""
    out: list[AnswerBlock] = []
    left = MAX_TOTAL
    for block in blocks[:MAX_BLOCKS]:
        while _size(block) > left and len(block.rows) > 1:
            block = block.model_copy(update={"rows": block.rows[:-1]})
        while _size(block) > left and len(block.items) > 1:
            block = block.model_copy(update={"items": block.items[:-1]})
        if _size(block) > left:
            break
        left -= _size(block)
        out.append(block)
    while out and out[-1].type == "heading" and len(out) > 1:  # a heading with nothing under it
        out.pop()
    return out
