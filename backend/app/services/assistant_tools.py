"""The voice assistant's tools: data tools run here against Supabase, page tools become browser actions."""

import datetime as dt
import json
import re
from dataclasses import dataclass
from datetime import datetime, timezone
from typing import Any

import httpx
from fastapi import HTTPException
from pydantic import ValidationError

from app.core import languages
from app.core.config import get_settings
from app.core.exceptions import ToolError
from app.core.google_calendar import google_calendar
from app.repositories.appointment_repository import AppointmentRepository
from app.repositories.clinic_repository import DoctorRepository, PatientRepository
from app.repositories.patient_repository import LIST_COLUMNS, PATIENT_COLUMNS, Db
from app.schemas.appointments import BookingIn
from app.services import appointment_service, assistant_calls
from app.services.samvad_tools import DEPARTMENTS, STATUSES as APPOINTMENT_STATUSES, SamvadTools

CONDITIONS = ["diabetes", "hypertension", "asthma", "heart", "thyroid", "kidney"]
STATUSES = ["needs_action", "in_progress", "waiting", "completed"]
PRIORITIES = ["high", "medium", "low", "none"]
PAGES = ["patients", "consultations", "samvad-assistant", "interpreter", "profile", "patient", "conversations"]
PATIENT_TABS = ["details", "history", "calls"]
_DATE = {"type": "string", "description": "YYYY-MM-DD"}
_TIME = {"type": "string", "description": "HH:MM, 24-hour"}


@dataclass
class ToolContext:
    """Who is asking, for tools that act beyond the patients table."""

    user_id: str
    token: str
    # The confirmation the browser sent back with this question: the call the doctor was asked about last turn.
    pending_call: str | None = None


def _tool(name: str, description: str, properties: dict, required: list[str] | None = None) -> dict:
    return {
        "name": name,
        "description": description,
        "input_schema": {
            "type": "object",
            "properties": properties,
            "required": required or [],
            "additionalProperties": False,
        },
    }


TOOLS: list[dict] = [
    _tool(
        "search_patients",
        "Find the doctor's patients by name, patient ID (e.g. SMV-1003 or 1003), reason or clinic, and/or filter by queue status, priority or clinic. Returns a short list.",
        {
            "query": {"type": "string", "description": "Name, ID, reason or clinic text. Omit to list."},
            "status": {"type": "string", "enum": STATUSES},
            "priority": {"type": "string", "enum": PRIORITIES},
            "clinic": {"type": "string"},
            "limit": {"type": "integer", "minimum": 1, "maximum": 25},
        },
    ),
    _tool(
        "get_patient",
        "Get the full record of one patient (details, language, health, queue info, the patient's own spoken answers).",
        {"patient_id": {"type": "string", "description": "The patient's uuid from search_patients."}},
        ["patient_id"],
    ),
    _tool(
        "update_patient",
        (
            "Save changes to a patient's record: name, age, sex, phone, language, whether they can read, whether a "
            "companion comes with them, allergies, conditions, medicines, symptoms (reason), clinic, queue status, due time. "
            "Only include fields the doctor asked to change. conditions replaces the whole list: read the record first and "
            "send every condition that should remain. Priority (risk) cannot be changed here: the doctor sets it in the queue."
        ),
        {
            "patient_id": {"type": "string"},
            "full_name": {"type": "string", "maxLength": 80},
            "age": {"type": "integer", "minimum": 0, "maximum": 130},
            "sex": {"type": "string", "enum": ["F", "M", "O"]},
            "phone": {"type": "string", "description": "10-digit Indian mobile number; empty string removes it"},
            "language": {"type": "string", "enum": sorted(languages.STT_REST)},
            "can_read": {"type": "boolean"},
            "companion": {"type": "boolean"},
            "allergies": {"type": "string", "maxLength": 500, "description": "Empty string clears it"},
            "conditions": {"type": "array", "items": {"type": "string", "enum": CONDITIONS}},
            "medicines": {"type": "string", "maxLength": 500, "description": "Empty string clears it"},
            "status": {"type": "string", "enum": STATUSES},
            "reason": {"type": "string", "maxLength": 200, "description": "Symptoms / reason for the visit"},
            "clinic": {"type": "string", "maxLength": 80},
            "due_at": {"type": "string", "description": "ISO 8601 date-time with timezone, e.g. 2026-11-28T15:30:00+05:30. Empty string clears it."},
        },
        ["patient_id"],
    ),
    _tool(
        "create_patient",
        "Save a new patient from details the doctor dictates. Requires that the patient gave recording consent.",
        {
            "full_name": {"type": "string", "maxLength": 80},
            "age": {"type": "integer", "minimum": 0, "maximum": 130},
            "sex": {"type": "string", "enum": ["F", "M", "O"]},
            "language": {"type": "string", "enum": sorted(languages.STT_REST)},
            "phone": {"type": "string", "description": "10-digit Indian mobile number, optional"},
            "allergies": {"type": "string"},
            "conditions": {"type": "array", "items": {"type": "string", "enum": CONDITIONS}},
            "medicines": {"type": "string"},
            "reason": {"type": "string", "maxLength": 200},
            "clinic": {"type": "string", "maxLength": 80},
            "consent_given": {"type": "boolean", "description": "True only if the patient agreed to recording and storage."},
        },
        ["full_name", "age", "sex", "language", "consent_given"],
    ),
    _tool(
        "find_appointments",
        "Consultation appointments between two dates (at most 62 days apart), optionally for one patient or doctor or with some statuses. Use it for anything outside <calendar>.",
        {
            "from": _DATE,
            "to": _DATE,
            "patient": {"type": "string", "description": "Patient id (SMV-####) or part of the name"},
            "doctor": {"type": "string", "description": "Doctor id (DOC-##) or part of the name"},
            "status": {"type": "array", "items": {"type": "string", "enum": APPOINTMENT_STATUSES}},
        },
        ["from", "to"],
    ),
    _tool(
        "doctor_availability",
        "Which doctors are free on a day or range of days (at most 14), with their free and busy times; give start and end to check one slot. Use before booking.",
        {
            "from": _DATE,
            "to": _DATE,
            "doctor": {"type": "string", "description": "Doctor id (DOC-##) or part of the name"},
            "department": {"type": "string", "enum": DEPARTMENTS},
            "start": _TIME,
            "end": _TIME,
        },
        ["from"],
    ),
    _tool(
        "book_appointment",
        (
            "Book a consultation for a patient with a doctor: the slot is checked for both, a Google Meet link is added "
            "and the invite is emailed to the doctor. Get doctor_id from doctor_availability. Only when the doctor asked to book."
        ),
        {
            "patient_id": {"type": "string", "description": "The patient's uuid from search_patients"},
            "doctor_id": {"type": "string", "description": "DOC-##"},
            "date": _DATE,
            "start": _TIME,
            "end": {**_TIME, "description": "HH:MM; default 30 minutes after start"},
            "notes": {"type": "string", "maxLength": 300},
        },
        ["patient_id", "doctor_id", "date", "start"],
    ),
    _tool(
        "find_conversations",
        (
            "The doctor's past conversations: voice-assistant sessions, Samvad Assistant chats and patients' voice "
            "registrations. Search by words said in them and/or a date range. Returns the newest first."
        ),
        {
            "query": {"type": "string", "description": "Words said in the conversation, or in its title"},
            "from": _DATE,
            "to": _DATE,
            "kind": {"type": "string", "enum": ["assistant", "agent", "intake"], "description": "assistant = voice assistant, agent = Samvad Assistant chat, intake = voice registration"},
        },
    ),
    _tool(
        "open_conversation",
        "Open one past conversation on the doctor's screen (session_id from find_conversations).",
        {"session_id": {"type": "string"}},
        ["session_id"],
    ),
    _tool(
        "prepare_call",
        (
            "Get a phone call to a patient ready: Samvad's phone agent either offers them appointment times with a doctor "
            "(booking) or reads back their latest signed prescription (prescription_readback). Nothing is dialled: say who "
            "will be called and why, then ask the doctor to say yes. Only when the doctor asked for a call."
        ),
        {
            "patient_id": {"type": "string", "description": "The patient's uuid from search_patients"},
            "purpose": {"type": "string", "enum": assistant_calls.PURPOSES},
            "doctor_id": {"type": "string", "description": "Booking only: DOC-## of the doctor whose times to offer"},
        },
        ["patient_id", "purpose"],
    ),
    _tool(
        "place_call",
        "Dial the call prepared on the previous turn. Only when the doctor's words in THIS turn clearly say yes to that call.",
        {},
    ),
    _tool(
        "navigate_to",
        "Open a page in the app on the doctor's screen.",
        {
            "page": {"type": "string", "enum": PAGES, "description": "patient = one patient's record (needs patient_id)"},
            "patient_id": {"type": "string"},
            "tab": {"type": "string", "enum": PATIENT_TABS, "description": "Patient record only: details, history (visits and reports) or calls"},
        },
        ["page"],
    ),
    _tool(
        "show_queue",
        "Open the patients queue on screen with a tab, filters or search applied.",
        {
            "status": {"type": "string", "enum": STATUSES},
            "priority": {"type": "string", "enum": [*PRIORITIES, "all"]},
            "clinic": {"type": "string", "description": "Clinic name, or 'all'"},
            "search": {"type": "string"},
        },
    ),
    _tool(
        "show_appointment",
        "Open the Consultations calendar on the doctor's screen at one appointment and show its details. Use an appointment_id from the <calendar> in the context.",
        {"appointment_id": {"type": "string", "description": "The appointment's ID, e.g. APT-2001"}},
        ["appointment_id"],
    ),
    _tool(
        "start_patient_registration",
        "Open the New patient form and start voice questions for the patient in their language. Samvad asks the patient and saves when done. Ends this assistant conversation.",
        {"language": {"type": "string", "enum": sorted(languages.TTS), "description": "Patient's language (voice-supported only)"}},
        ["language"],
    ),
]
# The last tool definition carries a cache breakpoint: tools + system are stable.
TOOLS[-1] = {**TOOLS[-1], "cache_control": {"type": "ephemeral"}}

UI_TOOLS = {"navigate_to", "show_queue", "show_appointment", "start_patient_registration"}
# Tools that need to know who is asking (not just the patients table).
CONTEXT_TOOLS = {"find_appointments", "doctor_availability", "book_appointment", "find_conversations", "open_conversation", "prepare_call", "place_call"}


def _code(p: dict) -> str:
    return f"SMV-{p['patient_number']}"


def _summary(p: dict) -> dict:
    return {
        "patient_id": p["id"],
        "code": _code(p),
        "name": p["full_name"],
        "age": p["age"],
        "sex": p["sex"],
        "language": p["language"],
        "clinic": p.get("clinic"),
        "reason": p.get("reason"),
        "priority": p.get("priority") or "none",
        "status": p["queue_status"],
        "due_at": p.get("due_at"),
        "last_event": p.get("last_event"),
    }


UUID = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")


def _uuid(value: Any) -> str:
    if not isinstance(value, str) or not UUID.fullmatch(value):
        raise ToolError("patient_id must be the uuid returned by search_patients")
    return value


def _choice(args: dict, key: str, allowed: list[str]) -> str | None:
    """An optional enum argument, checked here too (model output is not trusted to follow the schema)."""
    value = args.get(key)
    if value in (None, ""):
        return None
    if value not in allowed:
        raise ToolError(f"{key} must be one of: {', '.join(allowed)}")
    return value


def _like(value: Any) -> str:
    """Free text for a PostgREST ilike/or filter: no filter syntax or wildcards."""
    return re.sub(r"[,()*%\\.:]", " ", str(value or "")).strip()[:80]


async def run_data_tool(db: Db, name: str, args: dict) -> Any:
    if name == "search_patients":
        try:
            limit = min(25, max(1, int(args.get("limit") or 10)))
        except (TypeError, ValueError):
            raise ToolError("limit must be a number from 1 to 25") from None
        params: dict[str, str] = {"select": LIST_COLUMNS, "order": "last_event_at.desc", "limit": str(limit)}
        if status_ := _choice(args, "status", STATUSES):
            params["queue_status"] = f"eq.{status_}"
        if priority := _choice(args, "priority", PRIORITIES):
            params["priority"] = "is.null" if priority == "none" else f"eq.{priority}"
        if clinic := _like(args.get("clinic")):
            params["clinic"] = f"ilike.*{clinic}*"
        q = str(args.get("query") or "").strip()
        if q:
            number = re.sub(r"\D", "", q)[:9]
            safe = _like(q)
            ors = [f"full_name.ilike.*{safe}*", f"reason.ilike.*{safe}*", f"clinic.ilike.*{safe}*"]
            if number:
                ors.append(f"patient_number.eq.{number}")
            params["or"] = f"({','.join(ors)})"
        rows = await db.request("GET", params)
        return {"count": len(rows), "patients": [_summary(p) for p in rows]}

    if name == "get_patient":
        rows = await db.request("GET", {"select": PATIENT_COLUMNS, "id": f"eq.{_uuid(args['patient_id'])}"})
        if not rows:
            raise ToolError("No such patient")
        p = rows[0]
        return {**_summary(p), **{k: p[k] for k in ("phone", "can_read", "companion", "allergies", "conditions", "medicines", "patient_words", "visits", "last_visit", "created_at")}}

    if name == "update_patient":
        if "priority" in args:
            # Samvad never sets risk (Critical Rule 4, README): only the doctor, in the queue UI.
            # Enforced here, not just in the prompt, so text in a record can't make the model do it.
            raise ToolError("Not saved: Samvad cannot change priority (risk). The doctor sets it in the queue.")
        patch = _patient_patch(args)
        if not patch:
            raise ToolError("Nothing to change")
        patch |= {"last_event": "assistant", "last_event_at": datetime.now(timezone.utc).isoformat()}
        rows = await db.request(
            "PATCH", {"id": f"eq.{_uuid(args['patient_id'])}", "select": LIST_COLUMNS}, patch, prefer="return=representation"
        )
        if not rows:
            raise ToolError("No such patient")
        return {"saved": True, "patient": _summary(rows[0])}

    if name == "create_patient":
        if not args.get("consent_given"):
            # Critical Rule 3: never store a patient who declined.
            raise ToolError("Not saved: the patient has not given recording consent, and such patients are never stored.")
        phone = re.sub(r"\D", "", args.get("phone") or "")[-10:] or None
        if phone and not re.fullmatch(r"[6-9]\d{9}", phone):
            raise ToolError("Phone must be a 10-digit Indian mobile number")
        row = {
            "full_name": args["full_name"].strip(),
            "age": args["age"],
            "sex": args["sex"],
            "language": args["language"],
            "phone": phone,
            "allergies": (args.get("allergies") or "").strip() or None,
            "conditions": args.get("conditions") or [],
            "medicines": (args.get("medicines") or "").strip() or None,
            "reason": (args.get("reason") or "").strip() or None,
            "clinic": (args.get("clinic") or "").strip() or None,
            "consent": "given",
            "last_event": "assistant",
        }
        rows = await db.request("POST", {"select": LIST_COLUMNS}, row, prefer="return=representation")
        return {"saved": True, "patient": _summary(rows[0])}

    raise ToolError(f"Unknown tool {name}")


def _patient_patch(args: dict) -> dict[str, Any]:
    """The columns to change, checked here as well as in the database (model output is not trusted)."""
    patch: dict[str, Any] = {}
    if "status" in args:
        patch["queue_status"] = _choice(args, "status", STATUSES)
    if "full_name" in args:
        name = str(args["full_name"] or "").strip()
        if not 1 <= len(name) <= 80:
            raise ToolError("full_name must be 1 to 80 characters")
        patch["full_name"] = name
    if "age" in args:
        if not isinstance(args["age"], int) or not 0 <= args["age"] <= 130:
            raise ToolError("age must be a whole number from 0 to 130")
        patch["age"] = args["age"]
    if "sex" in args:
        patch["sex"] = _choice(args, "sex", ["F", "M", "O"])
    if "language" in args:
        patch["language"] = _choice(args, "language", sorted(languages.STT_REST))
    if "phone" in args:
        phone = re.sub(r"\D", "", str(args["phone"] or ""))[-10:] or None
        if phone and not re.fullmatch(r"[6-9]\d{9}", phone):
            raise ToolError("Phone must be a 10-digit Indian mobile number")
        patch["phone"] = phone
    for key in ("can_read", "companion"):
        if key in args:
            if not isinstance(args[key], bool):
                raise ToolError(f"{key} must be true or false")
            patch[key] = args[key]
    for key, limit in (("allergies", 500), ("medicines", 500), ("reason", 200), ("clinic", 80)):
        if key in args:
            patch[key] = str(args[key] or "").strip()[:limit] or None
    if "conditions" in args:
        given = args["conditions"] or []
        if not isinstance(given, list) or any(c not in CONDITIONS for c in given):
            raise ToolError(f"conditions must be a list of: {', '.join(CONDITIONS)}")
        patch["conditions"] = list(dict.fromkeys(given))
    if "due_at" in args:
        patch["due_at"] = args["due_at"] or None
    return {k: v for k, v in patch.items() if v is not None or k not in ("queue_status", "sex", "language")}


def _date(value: Any, name: str) -> dt.date:
    try:
        return dt.date.fromisoformat(str(value))
    except ValueError:
        raise ToolError(f"{name} must be a date, YYYY-MM-DD") from None


def _clock(value: Any, name: str) -> dt.time:
    try:
        return dt.time.fromisoformat(str(value))
    except ValueError:
        raise ToolError(f"{name} must be a time, HH:MM") from None


async def _rest(token: str, table: str, params: dict[str, str]) -> list[dict]:
    """Rows the doctor can read (their own token, so row-level security applies)."""
    s = get_settings()
    async with httpx.AsyncClient(timeout=15) as c:
        r = await c.get(
            f"{s.supabase_url}/rest/v1/{table}", params=params,
            headers={"apikey": s.supabase_publishable_key, "Authorization": f"Bearer {token}"},
        )
    if r.status_code >= 400:
        raise ToolError(f"Database error ({r.status_code})")
    return r.json()


async def _book(ctx: ToolContext, args: dict) -> dict:
    from app.core.security import user_email  # the doctor's address, for the calendar invite

    day, start = _date(args.get("date"), "date"), _clock(args.get("start"), "start")
    end = _clock(args["end"], "end") if args.get("end") else (dt.datetime.combine(day, start) + dt.timedelta(minutes=30)).time()
    try:
        body = BookingIn.model_validate({
            "patient_id": _uuid(args.get("patient_id")), "doctor_id": str(args.get("doctor_id", "")).strip().upper(),
            "date": day, "start": start, "end": end, "notes": (args.get("notes") or "").strip() or None,
        })
    except ValidationError as exc:
        raise ToolError(f"Can't book that: {exc.errors()[0]['msg']}") from None
    try:
        booked = await appointment_service.book_appointment(
            body, user_id=ctx.user_id, user_email=await user_email(ctx.token), calendar=google_calendar(),
            repo=AppointmentRepository(ctx.token), patients=PatientRepository(ctx.token), doctors=DoctorRepository(ctx.token),
        )
    except HTTPException as exc:
        raise ToolError(f"Not booked: {exc.detail}") from None
    return {
        "saved": True,
        "appointment_id": booked.id,
        "when": f"{booked.date:%A %d %B} {booked.start:%H:%M}-{booked.end:%H:%M}",
        "patient": booked.patient.name,
        "doctor": booked.doctor.name,
        "action": {"type": "show_appointment", "appointment_id": booked.id},
    }


async def _find_conversations(ctx: ToolContext, args: dict) -> dict:
    params = {"select": "id,kind,title,started_at,patient_id", "order": "started_at.desc", "limit": "8"}
    if kind := _choice(args, "kind", ["assistant", "agent", "intake"]):
        params["kind"] = f"eq.{kind}"
    ranges = []
    if args.get("from"):
        ranges.append(f"started_at.gte.{_date(args['from'], 'from')}T00:00:00+05:30")
    if args.get("to"):
        ranges.append(f"started_at.lte.{_date(args['to'], 'to')}T23:59:59+05:30")
    if ranges:
        params["and"] = f"({','.join(ranges)})"
    if q := _like(args.get("query")):
        # Sessions whose title, or any message, has the words.
        hits = await _rest(ctx.token, "assistant_messages", {"select": "session_id", "text": f"ilike.*{q}*", "limit": "200"})
        ids = list(dict.fromkeys(h["session_id"] for h in hits))[:100]
        params["or"] = f"(title.ilike.*{q}*{''.join(',id.eq.' + i for i in ids)})"
    rows = await _rest(ctx.token, "assistant_sessions", params)
    return {"count": len(rows), "conversations": [
        {"session_id": r["id"], "kind": r.get("kind") or "assistant", "title": r.get("title"), "started": r["started_at"]} for r in rows
    ]}


async def _open_conversation(ctx: ToolContext, args: dict) -> dict:
    session_id = _uuid(args.get("session_id"))
    rows = await _rest(ctx.token, "assistant_sessions", {"select": "id,kind,title", "id": f"eq.{session_id}"})
    if not rows:
        raise ToolError("No such conversation")
    kind = rows[0].get("kind") or "assistant"
    return {
        "opened": True,
        "title": rows[0].get("title"),
        "action": {"type": "open_conversation", "session_id": session_id, "kind": kind},
    }


async def run_context_tool(ctx: ToolContext, name: str, args: dict) -> tuple[Any, str | None]:
    """(result, a call confirmation for the browser to send back next turn, if any)."""
    if name in ("find_appointments", "doctor_availability"):
        out, failed = await SamvadTools(ctx.user_id, ctx.token).call(name, args)
        if failed:
            raise ToolError(out)
        return json.loads(out), None
    if name == "book_appointment":
        return await _book(ctx, args), None
    if name == "find_conversations":
        return await _find_conversations(ctx, args), None
    if name == "open_conversation":
        return await _open_conversation(ctx, args), None
    calls = assistant_calls.CallContext(ctx.user_id, ctx.token)
    if name == "prepare_call":
        patient_id = _uuid(args.get("patient_id"))
        doctor = str(args.get("doctor_id") or "").strip().upper() or None
        if doctor and not re.fullmatch(r"DOC-\d{2,}", doctor):
            raise ToolError("doctor_id must look like DOC-03")
        result, confirmation = await assistant_calls.prepare_call(calls, patient_id, str(args.get("purpose")), doctor)
        if not result["can_call"] and result.get("next"):
            result["action"] = {"type": "navigate", "page": "patient", "patient_id": patient_id, "tab": "calls", "call": True}
        return result, confirmation
    if name == "place_call":
        result = await assistant_calls.place_call(calls, ctx.pending_call)
        result["action"] = {"type": "refresh"}
        return result, None
    raise ToolError(f"Unknown tool {name}")


def ui_action(name: str, args: dict) -> tuple[dict, str]:
    """A page tool becomes an action for the browser, plus the result Claude sees."""
    if name == "navigate_to":
        page = _choice(args, "page", PAGES)
        if not page:
            raise ToolError(f"page must be one of: {', '.join(PAGES)}")
        if page == "patient":
            action = {"type": "navigate", "page": page, "patient_id": _uuid(args.get("patient_id"))}
            if tab := _choice(args, "tab", PATIENT_TABS):
                action["tab"] = tab
            return action, "Opened on the doctor's screen."
        return {"type": "navigate", "page": page}, "Opened on the doctor's screen."
    if name == "show_queue":
        return {"type": "show_queue", **args}, "The queue is shown on screen with those filters."
    if name == "show_appointment":
        appointment_id = str(args.get("appointment_id", "")).strip().upper()
        if not re.fullmatch(r"APT-\d{1,6}", appointment_id):
            raise ToolError("appointment_id must be an ID from the calendar, like APT-2001")
        return (
            {"type": "show_appointment", "appointment_id": appointment_id},
            "The calendar is open at that appointment with its details shown. Tell the doctor in one sentence.",
        )
    if name == "start_patient_registration":
        return (
            {"type": "start_registration", "language": args["language"]},
            "The New patient form is open and Samvad is now asking the patient the questions; it saves when finished. Tell the doctor briefly and stop.",
        )
    raise ToolError(f"Unknown tool {name}")
