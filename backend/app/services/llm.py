"""Optional LLM gloss provider (any OpenAI-compatible chat-completions endpoint).

The model only proposes the ISL word order; output is validated (JSON schema, length, characters)
and any failure falls back to the rule engine, so the API never depends on the LLM being up.
Uses only the standard library (urllib) and runs in a worker thread.
"""
from __future__ import annotations

import json
import logging
import re
import urllib.request

from ..config import Settings
from .gloss_rules import QuestionType, SentenceGloss

log = logging.getLogger(__name__)

SYSTEM_PROMPT = (
    "You convert English into Indian Sign Language (ISL) gloss. Rules: output ISL word order "
    "(time, subject, object, verb, negation, question word last); drop articles and auxiliaries; "
    "use simple uppercase English words, one sign per word; keep names as-is. "
    'Reply with JSON only: {"gloss": ["WORD", ...], "question_type": "wh" | "yesno" | null}.'
)
_WORD = re.compile(r"^[A-Z0-9][A-Z0-9'-]{0,30}$")


class LLMGlossProvider:
    def __init__(self, settings: Settings):
        if not (settings.llm_base_url and settings.llm_model):
            raise ValueError("ISL_LLM_BASE_URL and ISL_LLM_MODEL are required for the llm provider")
        self._url = settings.llm_base_url.rstrip("/") + "/chat/completions"
        self._model = settings.llm_model
        self._key = settings.llm_api_key
        self._timeout = settings.llm_timeout_s

    def gloss(self, text: str) -> SentenceGloss:
        body = json.dumps({
            "model": self._model,
            "temperature": 0,
            "response_format": {"type": "json_object"},
            "messages": [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": text}],
        }).encode()
        headers = {"Content-Type": "application/json"}
        if self._key:
            headers["Authorization"] = f"Bearer {self._key}"
        req = urllib.request.Request(self._url, data=body, headers=headers, method="POST")
        with urllib.request.urlopen(req, timeout=self._timeout) as resp:  # noqa: S310 (URL comes from config)
            payload = json.loads(resp.read().decode())
        content = payload["choices"][0]["message"]["content"]
        return parse_llm_output(content)


def parse_llm_output(content: str) -> SentenceGloss:
    """Validate the model's JSON; raises ValueError when it doesn't meet the contract."""
    data = json.loads(content)
    words = data.get("gloss")
    if not isinstance(words, list) or not words or len(words) > 60:
        raise ValueError("gloss must be a non-empty list of at most 60 words")
    out: list[str] = []
    for w in words:
        if not isinstance(w, str):
            raise ValueError("gloss words must be strings")
        w = w.strip().upper()
        if not _WORD.match(w):
            raise ValueError(f"invalid gloss word: {w!r}")
        out.append(w)
    qt = data.get("question_type")
    if qt not in ("wh", "yesno", None):
        raise ValueError("invalid question_type")
    q: QuestionType = qt
    return SentenceGloss(out, q)

