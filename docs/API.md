# Backend API (FastAPI)

The interactive docs are served at `/docs`. All bodies are JSON. The configuration comes from
environment variables (`backend/app/config.py`).

| Method | Path | Purpose |
|---|---|---|
| GET | `/healthz` | Liveness, sign count, lexicon version, rejected files |
| POST | `/v1/translate` | English → ISL gloss → playable tokens |
| GET | `/v1/signs/{gloss}` | One sign's gestural SiGML. Sends an `ETag` and answers `If-None-Match` with 304 |
| POST | `/v1/signs/batch` | Up to 200 signs in one call |
| GET | `/v1/lexicon?prefix=&limit=` | Browse or search the dictionary |

## `POST /v1/translate`

```json
{ "text": "Please call the doctor tomorrow", "include_sigml": false }
```

```json
{
  "gloss": ["TOMORROW", "DOCTOR", "CALL", "PLEASE"],
  "tokens": [
    { "gloss": "tomorrow", "kind": "sign", "source": "TOMORROW", "available": true },
    { "gloss": "doctor", "kind": "sign", "source": "DOCTOR", "available": true },
    { "gloss": "call", "kind": "sign", "source": "CALL", "available": true },
    { "gloss": "please", "kind": "sign", "source": "PLEASE", "available": true }
  ],
  "unknown_words": [],
  "question_type": null,
  "provider": "rules",
  "sigml": null
}
```

- Words without a sign become `letter` tokens (fingerspelling). `available: false` marks a letter or
  number that has no sign either.
- `include_sigml: true` embeds every token's SiGML, so the client needs no further requests.
- Errors: 422 (validation, unknown fields), 413 (text longer than `ISL_MAX_TEXT_CHARS`).

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `ISL_LEXICON_DIR` | `data/lexicon` | Gestural SiGML folder |
| `ISL_CORS_ORIGINS` | `http://localhost:5173` | Comma-separated allowed origins |
| `ISL_MAX_TEXT_CHARS` | `500` | Input limit |
| `ISL_GLOSS_PROVIDER` | `rules` | `rules` or `llm` |
| `ISL_LLM_BASE_URL`, `ISL_LLM_MODEL`, `ISL_LLM_API_KEY` | — | Any OpenAI-compatible chat-completions endpoint |
| `ISL_LLM_TIMEOUT_S` | `8` | LLM request timeout |

## Security

- **No file-system access from user input.** The lexicon is loaded at startup and lookups go through an
  in-memory index of normalised names, so path traversal is impossible.
- **Strict request models** (`extra="forbid"`), plus size limits on text and batch requests.
- **LLM output is untrusted.** It is validated against a JSON contract (word pattern, length, question
  type). Any failure falls back to the rule engine, so the API never depends on the LLM.
- **CORS** is an explicit allowlist. The container runs as a non-root user and has a health check.
