from app.schemas.appointments import CamelModel


class PatientDeleted(CamelModel):
    appointments: int
    calls: int
    interpreter_sessions: int = 0  # saved Interpreter sessions (their recordings count in files_*)
    files_removed: int
    files_left: int  # recordings or report files Storage didn't remove
    events_removed: int
    events_left: int  # Google Calendar events that couldn't be deleted
