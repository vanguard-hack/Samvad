from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response

from ..deps import AppState, get_state
from ..schemas import BatchRequest, BatchResponse, LexiconPage, SignOut, SignSummary
from ..services.lexicon import SignEntry

router = APIRouter(prefix="/v1", tags=["lexicon"])


def _out(e: SignEntry) -> SignOut:
    return SignOut(name=e.name, gloss=e.gloss, two_handed=e.two_handed, has_motion=e.has_motion, sigml=e.sigml)


@router.get("/lexicon", response_model=LexiconPage)
def list_signs(
    prefix: str = Query("", max_length=40),
    limit: int = Query(100, ge=1, le=1000),
    state: AppState = Depends(get_state),
) -> LexiconPage:
    items = state.lexicon.search(prefix, limit)
    return LexiconPage(version=state.lexicon.version, total=len(state.lexicon),
                       items=[SignSummary(name=e.name, gloss=e.gloss, two_handed=e.two_handed) for e in items])


@router.get("/signs/{gloss}", response_model=SignOut)
def get_sign(gloss: str, request: Request, response: Response, state: AppState = Depends(get_state)) -> SignOut | Response:
    if len(gloss) > 60:
        raise HTTPException(status_code=422, detail="gloss too long")
    entry = state.lexicon.get(gloss)
    if entry is None:
        raise HTTPException(status_code=404, detail=f"No sign for {gloss!r}")
    etag = f'"{entry.etag}"'
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag})
    response.headers["ETag"] = etag
    response.headers["Cache-Control"] = "public, max-age=86400"
    return _out(entry)


@router.post("/signs/batch", response_model=BatchResponse)
def get_signs(body: BatchRequest, state: AppState = Depends(get_state)) -> BatchResponse:
    found, missing = [], []
    for g in body.glosses:
        e = state.lexicon.get(g)
        (found.append(_out(e)) if e else missing.append(g))
    return BatchResponse(signs=found, missing=missing)
