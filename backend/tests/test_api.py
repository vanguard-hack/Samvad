"""HTTP contract tests (need fastapi + httpx: `pip install -r requirements-dev.txt`)."""
import pytest

pytest.importorskip("fastapi")
pytest.importorskip("httpx")

from fastapi.testclient import TestClient  # noqa: E402

from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402

from .conftest import LEXICON  # noqa: E402


@pytest.fixture(scope="module")
def client():
    with TestClient(create_app(Settings(lexicon_dir=LEXICON, cors_origins=["http://test"]))) as c:
        yield c


def test_health(client) -> None:
    r = client.get("/healthz")
    assert r.status_code == 200 and r.json()["signs"] >= 800


def test_translate(client) -> None:
    r = client.post("/v1/translate", json={"text": "What is your name?", "include_sigml": True})
    body = r.json()
    assert r.status_code == 200
    assert body["gloss"] == ["YOUR", "NAME", "WHAT"] and body["question_type"] == "wh"
    assert "hamgestural_sign" in body["sigml"]["name"]


def test_translate_validation(client) -> None:
    assert client.post("/v1/translate", json={"text": ""}).status_code == 422
    assert client.post("/v1/translate", json={"text": "x" * 10_000}).status_code == 413
    assert client.post("/v1/translate", json={"text": "hi", "evil": 1}).status_code == 422


def test_sign_and_etag(client) -> None:
    r = client.get("/v1/signs/water")
    assert r.status_code == 200 and r.headers["etag"]
    assert client.get("/v1/signs/water", headers={"If-None-Match": r.headers["etag"]}).status_code == 304
    assert client.get("/v1/signs/nonexistentword").status_code == 404


def test_batch(client) -> None:
    r = client.post("/v1/signs/batch", json={"glosses": ["water", "zzzz"]})
    assert r.json()["missing"] == ["zzzz"] and r.json()["signs"][0]["name"] == "water"


def test_cors(client) -> None:
    r = client.options("/v1/translate", headers={"Origin": "http://test", "Access-Control-Request-Method": "POST"})
    assert r.headers.get("access-control-allow-origin") == "http://test"
