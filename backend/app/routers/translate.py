from fastapi import APIRouter, Depends, HTTPException
from fastapi.concurrency import run_in_threadpool

from ..deps import AppState, get_state
from ..schemas import TokenOut, TranslateRequest, TranslateResponse

router = APIRouter(prefix="/v1", tags=["translate"])


@router.post("/translate", response_model=TranslateResponse)
async def translate(body: TranslateRequest, state: AppState = Depends(get_state)) -> TranslateResponse:
    text = body.text.strip()
    if not text:
        raise HTTPException(status_code=422, detail="text is empty")
    if len(text) > state.settings.max_text_chars:
        raise HTTPException(status_code=413, detail=f"text longer than {state.settings.max_text_chars} characters")
    # the LLM provider does blocking network I/O; keep the event loop free
    t = await run_in_threadpool(state.translator.translate, text)
    sigml = None
    if body.include_sigml:
        sigml = {}
        for tok in t.tokens:
            e = state.lexicon.get(tok.gloss) if tok.available else None
            if e:
                sigml[tok.gloss] = e.sigml
    return TranslateResponse(
        gloss=t.gloss,
        tokens=[TokenOut(gloss=x.gloss, kind=x.kind, source=x.source, available=x.available) for x in t.tokens],
        unknown_words=t.unknown_words, question_type=t.question_type, provider=t.provider, sigml=sigml,
    )
