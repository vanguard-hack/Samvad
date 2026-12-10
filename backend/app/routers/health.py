from fastapi import APIRouter, Depends

from ..deps import AppState, get_state
from ..schemas import Health

router = APIRouter(tags=["health"])


@router.get("/healthz", response_model=Health)
def health(state: AppState = Depends(get_state)) -> Health:
    lex = state.lexicon
    return Health(status="ok", signs=len(lex), lexicon_version=lex.version, rejected_files=len(lex.report.rejected))
