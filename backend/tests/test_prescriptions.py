"""Prescriptions: writing, saving, translating, approving, reopening and the PDF.

Supabase and the Samvad agent are faked; the fake enforces versions and the lock like the
database functions do (those are rehearsed against the real schema separately).
"""

import asyncio
import re
import uuid
from types import SimpleNamespace

import httpx
import pytest
from fastapi import HTTPException
from fastapi.testclient import TestClient

from app.api.dependencies import current_session
from app.api.endpoints.appointments import appointment_repository, calendar_factory
from app.api.endpoints.prescriptions import prescription_store, prescription_translator
from app.core import config
from app.main import app
from app.repositories.prescription_repository import PrescriptionRepository
from app.schemas.prescriptions import PrescriptionView
from app.services import prescription_pdf, prescription_wording, report_format
from app.services.pdf_layout import JOINERS, DocumentPdf, _font_of
from app.services.prescription_service import PrescriptionStore, numbers, same_numbers
from app.services.prompts import UseCase

client = TestClient(app)
USER = "doctor-uuid-1"
URL = "/api/appointments/APT-2030/prescription"
MEDICINE = {
    "name": "Metformin", "dosage": "500 mg", "frequency": "twiceDaily", "durationValue": 30, "durationUnit": "days",
    "route": "oral", "instructions": "Take 1 tablet after food", "notes": None,
}
BODY = {"medicines": [MEDICINE], "doctorNotes": "Walk 30 minutes daily", "followUpDate": "2027-01-19", "followUpInstructions": "Bring the sugar diary"}


def appointment(code, **changes):
    return {
        "id": str(uuid.uuid5(uuid.NAMESPACE_URL, code)), "appointment_id": code, "patient_id": "p1", "patient_number": "SMV-1001",
        "patient_name": "Lakshmi", "patient_age": 58, "patient_sex": "F", "doctor_code": "DOC-03", "doctor_name": "Dr. Farah Siddiqui",
        "department": "endocrinology", "appointment_date": "2026-12-15", "start_time": "09:00:00", "end_time": "09:30:00",
        "language": "kn", "visit": 1, "status": "active", "notes": None, **changes,
    }


# ---- fakes ----

class FakePrescriptions:
    def __init__(self):
        self.rows: dict[str, dict] = {}

    async def get(self, appointment_uuid):
        return self.rows.get(appointment_uuid)

    async def save(self, appointment_uuid, version, doc):
        row = self.rows.get(appointment_uuid)
        if row and row["status"] == "approved":
            raise HTTPException(409, "This prescription is approved. Reopen it to make changes")
        if row and row["version"] != version:
            raise HTTPException(409, "This prescription was changed elsewhere. Reload it before saving")
        medicines = [{**m, "id": str(uuid.uuid4()), "position": n, "prescription_medicine_translations": []} for n, m in enumerate(doc["medicines"], 1)]
        self.rows[appointment_uuid] = {
            "id": row["id"] if row else str(uuid.uuid4()), "status": "draft", "version": row["version"] + 1 if row else 1,
            **{k: doc[k] for k in ("doctor_notes", "follow_up_date", "follow_up_instructions")},
            "approved_initials": None, "approved_at": None, "updated_at": "2026-12-15T05:00:00Z",
            "prescription_medicines": medicines, "prescription_translations": [],
        }

    async def save_translation(self, appointment_uuid, version, language, doc):
        row = self.rows[appointment_uuid]
        assert row["version"] == version and row["status"] == "draft"
        row["prescription_translations"] = [{"language": language, **{k: doc[k] for k in ("doctor_notes", "follow_up_instructions")}}]
        for m in row["prescription_medicines"]:
            m["prescription_medicine_translations"] = [{"language": language, **t} for t in doc["medicines"] if t["medicine_id"] == m["id"]]

    async def set_status(self, prescription_id, version, values):
        row = next(r for r in self.rows.values() if r["id"] == prescription_id)
        if row["version"] != version:
            raise HTTPException(409, "This prescription was changed elsewhere. Reload it and try again")
        row.update(values, version=version + 1, approved_at="2026-12-15T06:00:00Z" if values["status"] == "approved" else None)


class FakeAgent:
    """Translates by prefixing each section with "[hi]"."""

    def __init__(self):
        self.calls, self.prompts = [], []
        self.change = lambda text: text

    async def draft(self, use_case, prompt):
        self.calls.append(use_case)
        self.prompts.append(prompt)
        sections = report_format.blocks(prompt.split('source="english_prescription">')[1].split("</data>")[0])
        return self.change("\n".join(f"<<<{k}>>>\n[hi] {v}" for k, v in sections.items()) + "\n<<<END>>>"), False


@pytest.fixture
def rx():
    patient = {"id": str(uuid.uuid4()), "full_name": "Lakshmi Narayan", "age": 58, "sex": "F", "language": "hi", "allergies": "Penicillin"}
    doctor = {"qualifications": "MBBS, MD", "registration_number": "KMC 123"}
    appointments = [appointment("APT-2030"), appointment("APT-2050", status="cancelled")]

    async def by_codes(codes):
        return [a for a in appointments if a["appointment_id"] in codes]

    async def get_patient(_):
        return dict(patient)

    async def credentials(code):
        return doctor

    agent, prescriptions = FakeAgent(), FakePrescriptions()
    store = PrescriptionStore(
        prescriptions=prescriptions, appointments=SimpleNamespace(by_codes=by_codes),
        patients=SimpleNamespace(get=get_patient), doctors=SimpleNamespace(credentials=credentials),
    )
    app.dependency_overrides[current_session] = lambda: (USER, "token")
    app.dependency_overrides[prescription_store] = lambda: store
    app.dependency_overrides[prescription_translator] = lambda: agent
    yield SimpleNamespace(agent=agent, db=prescriptions, patient=patient, doctor=doctor)
    app.dependency_overrides.clear()


def put(**changes):
    return client.put(URL, json={**BODY, **changes})


def approve(version, **changes):
    return client.post(f"{URL}/approve", json={"version": version, "initials": "FS", "reviewed": True, **changes})


# ---- security and validation ----

def test_every_route_needs_sign_in():
    for method, path in (("get", ""), ("put", ""), ("post", "/generate"), ("post", "/approve"), ("post", "/reopen"), ("get", "/pdf")):
        assert getattr(client, method)(URL + path).status_code == 401, path
    assert client.get("/api/appointments/APT-2030").status_code == 401


def test_unknown_appointments_and_bad_ids(rx):
    assert client.get("/api/appointments/APT-9999/prescription").status_code == 404
    assert client.get("/api/appointments/nope/prescription").status_code == 422
    assert client.get("/api/appointments/APT-2030%27;drop/prescription").status_code in (404, 422)


@pytest.mark.parametrize("change", [
    {"name": "  "}, {"dosage": ""}, {"frequency": "often"}, {"frequency": "other"}, {"frequencyOther": "Mondays"}, {"route": "x"},
    {"route": "other"}, {"durationValue": None}, {"durationValue": 0}, {"durationValue": 366}, {"durationUnit": "untilReview"},
    {"name": "x" * 121}, {"instructions": "x" * 501}, {"notes": "x" * 501}, {"dosage": None},
])
def test_invalid_medicines_are_422(rx, change):
    assert put(medicines=[{**MEDICINE, **change}]).status_code == 422 and not rx.db.rows


def test_document_limits(rx):
    assert put(medicines=[MEDICINE] * 31).status_code == 422
    assert put(doctorNotes="x" * 2001).status_code == 422
    r = put(followUpDate="2026-12-14")
    assert r.status_code == 422 and "on or after" in r.json()["detail"]


def test_text_is_cleaned_and_blank_means_not_given(rx):
    r = put(doctorNotes="  a\x00\x07\r\nb ", followUpInstructions="   ", medicines=[{**MEDICINE, "name": " Met\n formin ", "notes": " "}])
    p = r.json()["prescription"]
    assert p["doctorNotes"] == "a\nb" and p["followUpInstructions"] is None
    assert p["medicines"][0]["name"] == "Met formin" and p["medicines"][0]["notes"] is None


def test_cancelled_appointments_cannot_have_a_prescription(rx):
    r = client.put("/api/appointments/APT-2050/prescription", json=BODY)
    assert r.status_code == 409 and "cancelled" in r.json()["detail"]
    assert client.get("/api/appointments/APT-2050/prescription").json()["prescription"] is None


# ---- writing ----

def test_view_before_the_first_save_shows_who_it_is_for(rx):
    v = client.get(URL).json()
    assert v["prescription"] is None and v["language"] == "hi" and v["patientAllergies"] == "Penicillin"
    assert v["doctor"]["qualifications"] == "MBBS, MD" and v["patient"]["name"] == "Lakshmi Narayan"
    r = client.get(f"{URL}/pdf")
    assert r.status_code == 404 and r.json()["detail"].startswith("No prescription")


def test_save_edit_add_and_remove_medicines_without_ai(rx):
    p = put().json()["prescription"]
    assert p["version"] == 1 and p["status"] == "draft" and [m["name"] for m in p["medicines"]] == ["Metformin"]
    second = {**MEDICINE, "name": "Amlodipine", "frequency": "other", "frequencyOther": "Mon and Thu", "durationValue": None, "durationUnit": "longTerm"}
    p = put(version=1, medicines=[second, MEDICINE]).json()["prescription"]
    assert p["version"] == 2 and [m["name"] for m in p["medicines"]] == ["Amlodipine", "Metformin"]
    p = put(version=2, medicines=[second]).json()["prescription"]
    assert [m["name"] for m in p["medicines"]] == ["Amlodipine"]
    assert rx.agent.calls == []  # saving never calls the AI

    r = put(version=2)
    assert r.status_code == 409 and "changed elsewhere" in r.json()["detail"]
    assert put().status_code == 409  # a second tab that thinks there is none yet


# ---- generate ----

def test_generate_translates_only_the_doctors_free_text(rx):
    put(medicines=[MEDICINE, {**MEDICINE, "name": "Amlodipine", "instructions": None, "route": "other", "routeOther": "Dental gel"}])
    v = client.post(f"{URL}/generate", json={"version": 1}).json()
    assert rx.agent.calls == [UseCase.TRANSLATION]
    prompt = rx.agent.prompts[0]
    assert "<target_language>Hindi (hi)</target_language>" in prompt
    for never in ("Metformin", "Amlodipine", "500 mg", "twiceDaily", "Lakshmi", "SMV-"):
        assert never not in prompt  # names, doses and codes are not sent
    p = v["prescription"]
    assert p["translation"]["doctorNotes"] == "[hi] Walk 30 minutes daily"
    assert p["medicines"][0]["translation"]["instructions"] == "[hi] Take 1 tablet after food"
    assert p["medicines"][1]["translation"] == {"frequencyOther": None, "routeOther": "[hi] Dental gel", "instructions": None, "notes": None}
    assert p["medicines"][0]["instructions"] == "Take 1 tablet after food" and p["version"] == 1

    client.post(f"{URL}/generate", json={"version": 1})
    assert len(rx.agent.calls) == 1  # already translated
    assert put(version=1).json()["prescription"]["translation"] is None  # a save removes it


def test_generate_for_english_or_coded_only_needs_no_ai(rx):
    put(doctorNotes=None, followUpInstructions=None, medicines=[{**MEDICINE, "instructions": None}])
    v = client.post(f"{URL}/generate", json={"version": 1}).json()
    assert v["prescription"]["translation"]["languageName"] == "Hindi" and rx.agent.calls == []
    rx.patient["language"] = "te"  # not one of the prescription languages
    rx.db.rows.clear()
    put()
    v = client.post(f"{URL}/generate", json={"version": 1}).json()
    assert v["language"] == "en" and v["prescription"]["translation"] is None and rx.agent.calls == []


@pytest.mark.parametrize(("change", "message"), [
    (lambda t: t.replace("Take 1 tablet", "Take 2 tablets"), "changed a number"),
    (lambda t: t.replace("30 minutes", "minutes"), "changed a number"),
    (lambda t: t.replace("Take 1 tablet", "Take 1 tablet 3 times"), "changed a number"),
    (lambda t: re.sub(r"<<<MEDICINE_1_INSTRUCTIONS>>>\n[^\n]+\n", "", t), "incomplete"),
    (lambda t: "I cannot help with that", "incomplete"),
])
def test_unsafe_translations_are_refused_and_nothing_is_stored(rx, change, message):
    put()
    rx.agent.change = change
    r = client.post(f"{URL}/generate", json={"version": 1})
    assert r.status_code == 502 and message in r.json()["detail"]
    assert client.get(URL).json()["prescription"]["translation"] is None
    rx.agent.change = lambda t: t.replace("Take 1 tablet", "१ गोली")  # the same number in another script
    assert client.post(f"{URL}/generate", json={"version": 1}).status_code == 200


def test_generate_needs_a_saved_current_draft_with_medicines(rx):
    assert client.post(f"{URL}/generate", json={"version": 1}).status_code == 404
    put(medicines=[])
    assert client.post(f"{URL}/generate", json={"version": 1}).status_code == 422
    assert client.post(f"{URL}/generate", json={"version": 9}).status_code == 409
    assert client.post(f"{URL}/generate", json={}).status_code == 422


def test_numbers_compare_across_scripts_and_order():
    assert numbers("1 tablet, 2.5 ml") == numbers("२.५ ml, १ गोली") and numbers("10") != numbers("1 0")
    assert numbers("½ tablet") != numbers("2 tablets") and numbers("no digits") == []


@pytest.mark.parametrize(("english", "native", "same"), [
    ("Twice a week", "हफ़्ते में 2 बार", True), ("Twice a week", "हफ़्ते में दो बार", True), ("Twice a week", "हफ़्ते में 3 बार", False),
    ("Take two tablets with 200 ml", "200 ml के साथ 2 गोलियाँ", True), ("Take two tablets with 200 ml", "2 गोलियाँ", False),
    ("Take 2 tablets", "दो गोलियाँ", False), ("Take 2 tablets", "2 गोलियाँ 2 बार", False), ("Take 1/2 tablet", "1/2 गोली", True),
    ("Take 1/2 tablet", "2 गोली", False), ("0.5 mg", "5 mg", False), ("1.5 mg", "15 mg", False), ("Someone", "1", False),
])
def test_same_numbers(english, native, same):
    assert same_numbers(english, native) is same


# ---- approve and reopen ----

def test_approval_needs_review_initials_medicines_and_the_translation(rx):
    put()
    r = approve(1)
    assert r.status_code == 409 and "Generate the Hindi prescription" in r.json()["detail"]
    client.post(f"{URL}/generate", json={"version": 1})
    assert approve(1, reviewed=False).status_code == 422
    assert approve(1, initials=" ").status_code == 422 and approve(1, initials="ABCDEFGHI").status_code == 422
    assert approve(7).status_code == 409
    p = approve(1).json()["prescription"]
    assert p["status"] == "approved" and p["approvedInitials"] == "FS" and p["approvedAt"]

    for call in (put(version=2), client.post(f"{URL}/generate", json={"version": 2}), approve(2)):
        assert call.status_code == 409 and "approved" in call.json()["detail"], call.text
    rx.db.rows.clear()
    put(medicines=[])
    assert approve(1).status_code == 422


def test_reopen_returns_to_draft_and_needs_approval_again(rx):
    put()
    assert client.post(f"{URL}/reopen", json={"version": 1}).status_code == 409
    client.post(f"{URL}/generate", json={"version": 1})
    version = approve(1).json()["prescription"]["version"]
    assert client.post(f"{URL}/reopen", json={"version": 1}).status_code == 409
    p = client.post(f"{URL}/reopen", json={"version": version}).json()["prescription"]
    assert p["status"] == "draft" and p["approvedInitials"] is None and p["approvedAt"] is None
    assert put(version=p["version"]).status_code == 200


def test_an_approved_prescription_keeps_its_language(rx):
    put()
    client.post(f"{URL}/generate", json={"version": 1})
    approve(1)
    rx.patient["language"] = "ta"
    v = client.get(URL).json()
    assert v["language"] == "hi" and v["prescription"]["translation"]["language"] == "hi"


# ---- the repository ----

def repository(handler, monkeypatch):
    monkeypatch.setattr("app.repositories.supabase_rest.get_settings", lambda: config.Settings("", "https://db.test", "pk", ()))
    monkeypatch.setattr("app.repositories.prescription_repository.get_settings", lambda: config.Settings("", "https://db.test", "pk", ()))
    return PrescriptionRepository("tok", http=httpx.AsyncClient(transport=httpx.MockTransport(handler)))


@pytest.mark.parametrize(("http", "code", "message", "status"), [
    (409, "PT409", "This prescription was changed elsewhere", 409), (422, "PT422", "Add at least one medicine", 422),
    (404, "PT404", "No prescription for this appointment yet", 404), (403, "42501", "", 403), (400, "23514", "bad", 422),
    (404, "PGRST202", "", 503), (404, "PGRST205", "", 503), (401, "PGRST301", "", 401), (500, "XX000", "secret detail", 502),
])
def test_database_errors_become_exact_statuses(monkeypatch, http, code, message, status):
    repo = repository(lambda r: httpx.Response(http, json={"code": code, "message": message}), monkeypatch)
    with pytest.raises(HTTPException) as e:
        asyncio.run(repo.save("a", 1, {}))
    assert e.value.status_code == status and (not code.startswith("PT") or e.value.detail == message)
    assert "secret" not in e.value.detail


def test_repository_calls_the_database_as_the_doctor(monkeypatch):
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json=[])

    repo = repository(handler, monkeypatch)
    asyncio.run(repo.save("apt", None, {"medicines": []}))
    assert str(seen[0].url) == "https://db.test/rest/v1/rpc/save_prescription" and seen[0].headers["authorization"] == "Bearer tok"
    with pytest.raises(HTTPException) as e:  # no row matched this version
        asyncio.run(repo.set_status("id", 3, {"status": "approved"}))
    assert e.value.status_code == 409 and seen[1].url.params["version"] == "eq.3"

    def down(request):
        raise httpx.ConnectError("no")

    with pytest.raises(HTTPException) as e:
        asyncio.run(repository(down, monkeypatch).save("a", 1, {}))
    assert e.value.status_code == 503


# ---- one appointment in full ----

def test_appointment_details_come_with_the_meeting_link_when_the_calendar_answers(rx):
    row = {**appointment("APT-2030"), "calendar_event_id": "evt", "calendar_link": "https://cal/evt", "notes": "Bring reports"}

    async def get(code):
        return row if code == "APT-2030" else None

    def no_calendar():
        raise HTTPException(503, "Google Calendar is not configured")

    app.dependency_overrides[appointment_repository] = lambda: SimpleNamespace(get=get)
    app.dependency_overrides[calendar_factory] = lambda: no_calendar
    r = client.get("/api/appointments/APT-2030")
    assert r.status_code == 200 and r.json()["notes"] == "Bring reports" and r.json()["meetingLink"] is None
    assert client.get("/api/appointments/APT-9999").status_code == 404 and client.get("/api/appointments/x").status_code == 422


# ---- wording and PDF ----

def test_every_code_has_wording_in_every_language():
    from typing import get_args

    from app.schemas.prescriptions import DurationUnit, Frequency, Route
    languages = {"en", "hi", "kn", "ta", "bn", "mr", "te", "ml"}
    assert set(prescription_wording.FREQUENCY) | {"other"} == set(get_args(Frequency))
    assert set(prescription_wording.ROUTE) | {"other"} == set(get_args(Route))
    assert set(prescription_wording._UNITS) | set(prescription_wording._OPEN) == set(get_args(DurationUnit))
    for table in (prescription_wording.FREQUENCY, prescription_wording.ROUTE, prescription_wording._UNITS, prescription_wording._OPEN):
        for code, words in table.items():
            assert set(words) == languages and all(words.values()), code
            if table is not prescription_wording._UNITS:
                assert len({tuple(numbers(w)) for w in words.values()} | {tuple(numbers(words["en"]))}) <= 2, code
    for code in ("twiceDaily", "threeTimesDaily", "fourTimesDaily", "every4Hours", "every6Hours", "every8Hours", "every12Hours"):
        assert len({tuple(numbers(w)) for w in prescription_wording.FREQUENCY[code].values()}) == 1, code
    assert len({tuple(x["languages"]) if "languages" in x else tuple(x) for x in prescription_wording.LABELS.values()}) == 1


def view(language="hi", count=2, long=False, **changes):
    text = "लंबा निर्देश, खाने के बाद 1 गोली। " * (12 if long else 1) if language != "en" else ""
    medicines = [
        {**MEDICINE, "id": str(uuid.uuid4()), "name": "Metformin hydrochloride extended release" * (3 if long else 1), "instructions": "Take 1 after food. " * (25 if long else 1),
         "notes": "Stop if rash" if n % 2 else None, "translation": {"instructions": text, "notes": "चकत्ते हों तो रोकें" if n % 2 else None} if language != "en" else None}
        for n in range(count)
    ]
    a = appointment("APT-2030")
    return PrescriptionView.model_validate({
        "appointment": {"id": "APT-2030", "date": a["appointment_date"], "start": "09:00", "end": "09:30", "language": "kn", "visit": 1, "status": "active",
                        "doctor": {"id": "DOC-03", "name": a["doctor_name"], "department": "endocrinology"}},
        "patient": {"code": "SMV-1001", "name": "Lakshmi Narayan", "age": 58, "sex": "F"}, "language": language,
        "doctor": {"id": "DOC-03", "name": a["doctor_name"], "department": "endocrinology", "qualifications": "MBBS, MD (Medicine)", "registration_number": "KMC 123"},
        "prescription": {
            "id": str(uuid.uuid4()), "status": "approved", "version": 2, "medicines": medicines, "doctor_notes": "Walk 30 minutes daily. " * (80 if long else 1),
            "follow_up_date": "2027-01-19", "follow_up_instructions": "Bring the sugar diary", "approved_initials": "FS", "approved_at": "2026-12-15T06:00:00Z",
            "updated_at": "2026-12-15T06:00:00Z",
            "translation": {"language": language, "language_name": "x", "doctor_notes": text * 20 if long else text, "follow_up_instructions": text} if language != "en" else None,
            **changes,
        },
    })


@pytest.mark.parametrize("language", ["en", "hi", "kn", "ta"])
@pytest.mark.parametrize(("count", "long"), [(1, False), (30, False), (30, True), (0, False)])
def test_pdf_keeps_its_structure(monkeypatch, language, count, long):
    printed, boxes = [], []
    real_print, real_paint = DocumentPdf._print, DocumentPdf._paint

    def spy_print(self, x, y, h, run, *rest):
        width = real_print(self, x, y, h, run, *rest)
        printed.append((self.page_no(), x, y, width, h, run))
        return width

    def spy_paint(self, cells, spots, titles, parts, y, h, *rest):
        boxes.extend((self.page_no(), x, y, w, h) for x, w in spots)
        return real_paint(self, cells, spots, titles, parts, y, h, *rest)

    monkeypatch.setattr(DocumentPdf, "_print", spy_print)
    monkeypatch.setattr(DocumentPdf, "_paint", spy_paint)
    assert prescription_pdf.render(view(language, count, long)).startswith(b"%PDF-")

    for _, x, y, w, h, run in printed:
        assert "{nb}" in run or (x >= 14.9 and x + w <= 195.6), run
    for _, x, y, w, h in boxes:
        assert x >= 14.9 and x + w <= 195.1 and y + h <= 279.01
    text = "".join("".join(t[5].split()) for t in printed)
    # Every medicine row is there, and the table header is repeated on each page of the table.
    assert text.count("500mg") == count
    if count == 30:
        assert len({page for page, *_, run in printed if run == "Dosage"}) >= 2
    for expected in ("MBBS,MD(Medicine)", "Reg.no.KMC123", "LakshmiNarayan", "Officialseal", "Initials:FS", "19Jan2027"):
        assert expected in text, expected
    if language != "en" and count:
        assert "".join(prescription_wording.FREQUENCY["twiceDaily"][language].split()) in text
    fonts = _font_of()
    assert not {c for *_, run in printed for c in run if c not in fonts and c not in JOINERS}


def test_pdf_marks_a_draft_and_missing_qualifications(rx, monkeypatch):
    printed = []
    real = DocumentPdf._print
    monkeypatch.setattr(DocumentPdf, "_print", lambda self, x, y, h, run, *rest: (printed.append(run), real(self, x, y, h, run, *rest))[1])
    rx.doctor.clear()
    put()
    r = client.get(f"{URL}/pdf")
    assert r.status_code == 200 and "APT-2030-prescription.pdf" in r.headers["content-disposition"] and r.headers["cache-control"] == "no-store"
    assert "DRAFT - NOT VALID" in printed and "Qualifications: not on record" in printed
    assert not any(any("ऀ" <= c <= "ॿ" for c in run) for run in printed)  # not translated yet: English only


def test_another_doctors_prescription_is_read_only(rx, monkeypatch):
    """Other doctors read it from the patient's history; writing is refused with the reason."""
    store = app.dependency_overrides[prescription_store]()
    monkeypatch.setattr(store, "user_id", "someone-else")
    assert client.get(URL).status_code == 200
    for method, path, body in (("put", "", BODY), ("post", "/generate", {"version": 1}), ("post", "/approve", {"version": 1, "initials": "FS", "reviewed": True}), ("post", "/reopen", {"version": 1})):
        r = getattr(client, method)(URL + path, json=body)
        assert r.status_code == 403 and "Only the doctor who booked" in r.json()["detail"], (path, r.text)
