"""The Samvad agent's own tools: the schedule, patients, doctors and their free time, plus the answer format.

They run as the signed-in doctor (their Supabase token, so row-level security
applies) next to the read-only Wispr Flow MCP tools. Tool names stay internal:
the prompt tells Claude never to show them, and `humanize_tool_names` scrubs
any that slip into an answer.
"""

from __future__ import annotations

import datetime as dt
import json
import re
from dataclasses import dataclass, field
from typing import Any

from fastapi import HTTPException
from pydantic import ValidationError

from app.core.google_calendar import google_calendar
from app.core.languages import STT_REST
from app.repositories.appointment_repository import AppointmentRepository
from app.repositories.clinic_repository import DoctorRepository
from app.repositories.patient_repository import Db as PatientDb
from app.schemas.appointments import MAX_RANGE_DAYS, Appointment, FetchAppointmentsIn
from app.services import appointment_service
from app.services.answer_blocks import BLOCKS_SCHEMA

ANSWER_TOOL = "present_answer"
MAX_LISTED = 60  # appointments returned to Claude per lookup
MAX_PATIENTS = 30  # patients returned to Claude per lookup
MAX_PATIENT_ROWS = 500  # patients counted per lookup
MAX_AVAILABILITY_DAYS = 14
DAY_START, DAY_END = dt.time(9), dt.time(17)  # the clinic day, as in the prompt
# `status` is left out on purpose: it is no longer kept up to date (queue_status is).
PATIENT_COLUMNS = (
    "patient_number,full_name,age,sex,language,can_read,companion,allergies,conditions,medicines,"
    "visits,last_visit,clinic,reason,priority,queue_status,due_at,created_at"
)
CONDITIONS = ["diabetes", "hypertension", "asthma", "heart", "thyroid", "kidney"]
PRIORITIES = ["high", "medium", "low", "none"]
QUEUE_STATUSES = ["needs_action", "in_progress", "waiting", "completed"]
PATIENT_ORDERS = {
    "name": "full_name",
    "last_visit": "last_visit.desc.nullslast",
    "due": "due_at.asc.nullslast",
    "newest": "created_at.desc",
    "visits": "visits.desc",
}
LANGUAGES = list(STT_REST)
_TIME = {"type": "string", "description": "HH:MM, 24-hour"}
_DATE = {"type": "string", "description": "YYYY-MM-DD"}

STATUSES = ["scheduled", "active", "needsReview", "followUp", "closed", "cancelled"]
DEPARTMENTS = ["generalMedicine", "cardiology", "endocrinology", "orthopaedics", "pulmonology"]

TOOLS: list[dict[str, Any]] = [
    {
        "name": "find_appointments",
        "description": (
            "The doctor's consultation appointments (synced from their calendar) between two dates, "
            f"inclusive, at most {MAX_RANGE_DAYS} days apart. Optional filters narrow the list. "
            "Returns id (APT-####), date, start, end, patient, doctor, department, language, visit, status."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "from": {"type": "string", "description": "First date, YYYY-MM-DD"},
                "to": {"type": "string", "description": "Last date, YYYY-MM-DD"},
                "patient": {"type": "string", "description": "Patient id (SMV-####) or part of the name"},
                "doctor": {"type": "string", "description": "Doctor id (DOC-##) or part of the name"},
                "department": {"type": "string", "enum": DEPARTMENTS},
                "status": {"type": "array", "items": {"type": "string", "enum": STATUSES}},
                "language": {"type": "string", "enum": LANGUAGES, "description": "Consultation language code"},
                "starts_from": {**_TIME, "description": "Starts at or after, HH:MM"},
                "starts_before": {**_TIME, "description": "Starts before, HH:MM"},
                "first_visit": {"type": "boolean", "description": "true: first visits only; false: repeat visits only"},
            },
            "required": ["from", "to"],
        },
    },
    {
        "name": "find_patients",
        "description": (
            "The clinic's registered patients, by name or id and/or filters (all filters must match; none lists "
            "everyone). Returns the total and up to "
            f"{MAX_PATIENTS} patients: id, name, age, sex, language, conditions, allergies, medicines, visits, last "
            "visit, clinic, reason, priority, queue status, due time."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Name, part of a name, or SMV-####"},
                "sex": {"type": "string", "enum": ["F", "M", "O"]},
                "age_min": {"type": "integer"},
                "age_max": {"type": "integer"},
                "language": {"type": "string", "enum": LANGUAGES, "description": "Language code"},
                "condition": {"type": "array", "items": {"type": "string", "enum": CONDITIONS}, "description": "Has all of these"},
                "medicine": {"type": "string", "description": "Part of a medicine they take"},
                "allergy": {"type": "string", "description": "Part of a recorded allergy"},
                "clinic": {"type": "string", "description": "Part of the clinic name"},
                "reason": {"type": "string", "description": "Part of the reason for visit"},
                "priority": {"type": "array", "items": {"type": "string", "enum": PRIORITIES}, "description": "none = not triaged"},
                "queue_status": {"type": "array", "items": {"type": "string", "enum": QUEUE_STATUSES}},
                "last_visit_from": _DATE,
                "last_visit_to": _DATE,
                "min_visits": {"type": "integer"},
                "order": {"type": "string", "enum": list(PATIENT_ORDERS)},
                "include_phone": {"type": "boolean", "description": "Only when the doctor asks for a phone number"},
            },
        },
    },
    {
        "name": "find_doctors",
        "description": "The clinic's active doctors: id, name, department. Optional filters narrow the list.",
        "input_schema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Name, part of a name, or DOC-##"},
                "department": {"type": "string", "enum": DEPARTMENTS},
            },
        },
    },
    {
        "name": "doctor_availability",
        "description": (
            "Which doctors are free, from every booking in the clinic. Per doctor and day: busy and free times "
            f"in the clinic day ({DAY_START:%H:%M}-{DAY_END:%H:%M} unless given), and with a slot (start + end) "
            "whether they are free then (for a single time, end = 30 minutes later). Times already past are not free. Does not say who is booked."
        ),
        "input_schema": {
            "type": "object",
            "properties": {
                "from": _DATE,
                "to": {**_DATE, "description": f"Last date, YYYY-MM-DD; default the same day, at most {MAX_AVAILABILITY_DAYS} days"},
                "doctor": {"type": "string", "description": "Doctor id (DOC-##) or part of the name"},
                "department": {"type": "string", "enum": DEPARTMENTS},
                "start": {**_TIME, "description": "Slot or window start, HH:MM"},
                "end": {**_TIME, "description": "Slot or window end, HH:MM"},
                "min_minutes": {"type": "integer", "description": "Shortest useful free time (default 15)"},
            },
            "required": ["from"],
        },
    },
    {
        "name": ANSWER_TOOL,
        "description": "Give the doctor your final answer. Call it exactly once, alone, as your last step.",
        "input_schema": {
            "type": "object",
            "properties": {
                "blocks": BLOCKS_SCHEMA,
                "appointment_ids": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Ids (APT-####) of appointments from your lookups to show as cards, in display order",
                },
                "suggestions": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Up to 3 short follow-up questions the doctor might ask next, in their language",
                },
            },
            "required": ["blocks"],
        },
    },
]
NAMES = {t["name"] for t in TOOLS}


@dataclass
class SamvadTools:
    """One query's native tools, acting as the signed-in doctor."""

    user_id: str
    token: str
    found: dict[str, Appointment] = field(default_factory=dict)  # appointments seen this turn, by id

    async def call(self, name: str, args: dict[str, Any]) -> tuple[str, bool]:
        try:
            if name == "find_appointments":
                return await self._find_appointments(args), False
            if name == "find_patients":
                return await self._find_patients(args), False
            if name == "find_doctors":
                return json.dumps({"doctors": await self._doctors(args.get("query"), args.get("department"))}), False
            if name == "doctor_availability":
                return await self._doctor_availability(args), False
        except HTTPException as exc:
            return f"Lookup failed: {exc.detail}", True
        except (ValidationError, ValueError, TypeError) as exc:
            return f"Invalid request: {exc}", True
        return f"Unknown tool {name}", True

    async def _find_appointments(self, args: dict[str, Any]) -> str:
        body = FetchAppointmentsIn.model_validate({"from": args.get("from"), "to": args.get("to")})
        for key in ("starts_from", "starts_before"):  # a bad time is an error, not an empty list
            if args.get(key):
                _time(args[key])
        result = await appointment_service.fetch_appointments(
            body, user_id=self.user_id, calendar=google_calendar(), repo=AppointmentRepository(self.token)
        )
        rows = [a for a in result.appointments if _matches(a, args)]
        for a in rows:
            self.found[a.id] = a
        listed = [_appointment_summary(a) for a in rows[:MAX_LISTED]]
        return json.dumps({"count": len(rows), "appointments": listed, "truncated": len(rows) > MAX_LISTED})

    async def _find_patients(self, args: dict[str, Any]) -> str:
        params = patient_filters(args)
        columns = PATIENT_COLUMNS + (",phone" if args.get("include_phone") is True else "")
        try:
            rows = await PatientDb(self.token).request(
                "GET", params={**params, "select": columns, "limit": str(MAX_PATIENT_ROWS)}
            ) or []
        except Exception as exc:  # ToolError from the repository, or the database unreachable
            raise HTTPException(502, str(exc) or "the database could not be reached") from exc
        patients = [{"id": f"SMV-{r['patient_number']}", **{k: v for k, v in r.items() if k != "patient_number"}} for r in rows[:MAX_PATIENTS]]
        total = f"{len(rows)} or more" if len(rows) == MAX_PATIENT_ROWS else len(rows)
        return json.dumps({"count": total, "patients": patients, "truncated": len(rows) > MAX_PATIENTS}, default=str)

    async def _doctors(self, query: Any, department: Any) -> list[dict[str, Any]]:
        if department and department not in DEPARTMENTS:
            raise ValueError(f"department must be one of {', '.join(DEPARTMENTS)}")
        # Names are compared without "Dr.", so "dr rao" finds "Dr. Rao".
        wanted = re.sub(r"^dr\b\.?\s*", "", str(query or "").strip().lower())
        rows = await DoctorRepository(self.token).list_active()
        return [
            {"id": d["code"], "name": d["name"], "department": d["department"]}
            for d in rows
            if (not wanted or wanted == d["code"].lower() or wanted in d["name"].lower())
            and (not department or d["department"] == department)
        ]

    async def _doctor_availability(self, args: dict[str, Any]) -> str:
        first = dt.date.fromisoformat(str(args.get("from") or ""))
        last = dt.date.fromisoformat(str(args.get("to") or args["from"]))
        if not 0 <= (last - first).days < MAX_AVAILABILITY_DAYS:
            raise ValueError(f"'to' must be on or after 'from', at most {MAX_AVAILABILITY_DAYS} days")
        slot = bool(args.get("start") and args.get("end"))
        window = (_time(args.get("start") or DAY_START), _time(args.get("end") or DAY_END))
        if window[1] <= window[0]:
            raise ValueError("end must be after start")
        shortest = max(1, int(args.get("min_minutes") or 15))

        doctors = await self._doctors(args.get("doctor"), args.get("department"))
        if not doctors:
            return json.dumps({"doctors": [], "note": "No active doctor matches"})
        calendar = google_calendar()
        booked = await appointment_service.booked_between(first, last, calendar)
        now = dt.datetime.now(calendar.timezone)
        for doctor in doctors:
            doctor["days"] = []
            for n in range((last - first).days + 1):
                day = first + dt.timedelta(days=n)
                taken = [(a.start, a.end) for a in booked if a.doctor.id == doctor["id"] and a.date == day]
                busy, free = free_times(taken, window, past_until=_past_until(day, now), shortest=shortest)
                entry = {"date": day.isoformat(), "weekday": day.strftime("%A"), "busy": busy, "free": free}
                if slot:
                    whole = f"{window[0]:%H:%M}-{window[1]:%H:%M}"
                    entry["free_in_slot"] = whole in free_times(taken, window, past_until=_past_until(day, now), shortest=1)[1]
                doctor["days"].append(entry)
        return json.dumps({"window": f"{window[0]:%H:%M}-{window[1]:%H:%M}", "doctors": doctors})


def patient_filters(args: dict[str, Any]) -> dict[str, Any]:
    """PostgREST filters for find_patients; ValueError for a value that is not allowed."""
    params: dict[str, Any] = {"order": f"{PATIENT_ORDERS[_choice(args, 'order', PATIENT_ORDERS) or 'name']},id"}
    query = str(args.get("query") or "").strip()
    number = re.fullmatch(r"(?i)(?:SMV-?)?(\d{3,})", query)
    if number:
        params["patient_number"] = f"eq.{number.group(1)}"
    elif query:
        params["full_name"] = f"ilike.*{_escape_like(query)}*"
    for key, allowed in (("sex", ["F", "M", "O"]), ("language", LANGUAGES)):
        if value := _choice(args, key, allowed):
            params[key] = f"eq.{value}"
    for key, column in (("medicine", "medicines"), ("allergy", "allergies"), ("clinic", "clinic"), ("reason", "reason")):
        if text := _escape_like(str(args.get(key) or "")):
            params[column] = f"ilike.*{text}*"
    ranges = {
        "age": [f"{op}.{int(args[k])}" for op, k in (("gte", "age_min"), ("lte", "age_max")) if args.get(k) is not None],
        "last_visit": [
            f"{op}.{dt.date.fromisoformat(str(args[k]))}"
            for op, k in (("gte", "last_visit_from"), ("lte", "last_visit_to"))
            if args.get(k)
        ],
        "visits": [f"gte.{int(args['min_visits'])}"] if args.get("min_visits") is not None else [],
    }
    params.update({column: conditions for column, conditions in ranges.items() if conditions})
    if conditions := _choices(args, "condition", CONDITIONS):
        params["conditions"] = f"cs.{{{','.join(conditions)}}}"
    if statuses := _choices(args, "queue_status", QUEUE_STATUSES):
        params["queue_status"] = f"in.({','.join(statuses)})"
    if priorities := _choices(args, "priority", PRIORITIES):
        named = [x for x in priorities if x != "none"]
        if "none" not in priorities:
            params["priority"] = f"in.({','.join(named)})"
        elif named:
            params["or"] = f"(priority.is.null,priority.in.({','.join(named)}))"
        else:
            params["priority"] = "is.null"
    return params


def free_times(
    taken: list[tuple[dt.time, dt.time]], window: tuple[dt.time, dt.time], *, past_until: dt.time | None, shortest: int
) -> tuple[list[str], list[str]]:
    """(busy, free) "HH:MM-HH:MM" times in the window: bookings merged, and the gaps of at least `shortest` minutes."""
    start, end = window
    busy: list[list[dt.time]] = []
    for s, e in sorted((max(s, start), min(e, end)) for s, e in taken if s < end and e > start):
        if busy and s <= busy[-1][1]:
            busy[-1][1] = max(busy[-1][1], e)
        else:
            busy.append([s, e])
    free: list[tuple[dt.time, dt.time]] = []
    at = max(start, past_until) if past_until else start
    for s, e in [*busy, [end, end]]:
        if s > at and _minutes(s) - _minutes(at) >= shortest:
            free.append((at, s))
        at = max(at, e)
    show = lambda pairs: [f"{s:%H:%M}-{e:%H:%M}" for s, e in pairs]  # noqa: E731
    return show(busy), show(free)


def _past_until(day: dt.date, now: dt.datetime) -> dt.time | None:
    if day > now.date():
        return None
    return dt.time.max if day < now.date() else now.time().replace(second=0, microsecond=0)


def _minutes(t: dt.time) -> int:
    return t.hour * 60 + t.minute


def _time(value: Any) -> dt.time:
    return value if isinstance(value, dt.time) else dt.time.fromisoformat(str(value).strip()).replace(tzinfo=None)


def _choice(args: dict[str, Any], key: str, allowed: Any) -> str | None:
    values = _choices(args, key, allowed)
    return values[0] if values else None


def _choices(args: dict[str, Any], key: str, allowed: Any) -> list[str]:
    """Allowed values only (they go into a database filter); one string counts as a list of one."""
    raw = args.get(key)
    values = [str(v) for v in (raw if isinstance(raw, list) else [raw]) if v not in (None, "")]
    bad = [v for v in values if v not in allowed]
    if bad:
        raise ValueError(f"{key} must be one of {', '.join(allowed)}")
    return list(dict.fromkeys(values))


def _matches(a: Appointment, args: dict[str, Any]) -> bool:
    patient = str(args.get("patient") or "").strip().lower()
    doctor = str(args.get("doctor") or "").strip().lower()
    if patient and patient not in a.patient.id.lower() and patient not in a.patient.name.lower():
        return False
    if doctor and doctor not in a.doctor.id.lower() and doctor not in a.doctor.name.lower():
        return False
    if args.get("department") and a.doctor.department != args["department"]:
        return False
    if args.get("language") and a.language != args["language"]:
        return False
    if args.get("starts_from") and a.start < _time(args["starts_from"]):
        return False
    if args.get("starts_before") and a.start >= _time(args["starts_before"]):
        return False
    if args.get("first_visit") is not None and (a.visit == 1) != bool(args["first_visit"]):
        return False
    return not args.get("status") or a.status in _choices(args, "status", STATUSES)


def _appointment_summary(a: Appointment) -> dict[str, Any]:
    return {
        "id": a.id,
        "date": a.date.isoformat(),
        "weekday": a.date.strftime("%A"),
        "start": a.start.strftime("%H:%M"),
        "end": a.end.strftime("%H:%M"),
        "patient": {"id": a.patient.id, "name": a.patient.name, "age": a.patient.age, "sex": a.patient.sex},
        "doctor": {"id": a.doctor.id, "name": a.doctor.name},
        "department": a.doctor.department,
        "language": a.language,
        "visit": a.visit,
        "status": a.status,
        "notes": a.notes,
    }


def _escape_like(text: str) -> str:
    """PostgREST ilike pattern: drop characters with special meaning in the filter syntax."""
    return re.sub(r"[*%,()\\]", " ", text).strip()


def today_line(now: dt.datetime) -> str:
    return f"Now: {now.strftime('%A %d %B %Y, %H:%M')} ({now.tzinfo}). Today is {now.date().isoformat()}."


_SNAKE = re.compile(r"\b[a-z]+(?:_[a-z]+)+\b")


def humanize_tool_names(text: str, tool_names: set[str]) -> str:
    """Replace any internal tool name that slipped into an answer with plain words."""
    return _SNAKE.sub(lambda m: m.group(0).replace("_", " ") if m.group(0) in tool_names else m.group(0), text)
