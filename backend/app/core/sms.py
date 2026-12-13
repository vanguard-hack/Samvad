"""Text messages to patients through Fast2SMS, on its Quick SMS route (route "q": free text, no DLT
registration, paid per SMS). Indian mobile numbers only.

send() never raises: it answers whether Fast2SMS accepted the message. Used by
services/booking_sms.py; whether to send at all (SMS_ENABLED, the test allowlist, consent) is
decided there.
"""

from dataclasses import dataclass

import httpx

from app.core.config import get_settings

FAST2SMS_URL = "https://www.fast2sms.com/dev/bulkV2"
TIMEOUT_S = 10.0


@dataclass(frozen=True)
class SmsResult:
    ok: bool
    request_id: str | None = None
    error: str | None = None


def indian_mobile(phone: str) -> str | None:
    """'+919876543210' (as stored for calls) or '9876543210' -> '9876543210'; None if not one."""
    digits = "".join(c for c in phone or "" if c.isdigit())
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    return digits if len(digits) == 10 and digits[0] in "6789" else None


async def send(phone: str, text: str) -> SmsResult:
    key = get_settings().fast2sms_api_key
    if not key:
        return SmsResult(False, error="FAST2SMS_API_KEY is not set")
    number = indian_mobile(phone)
    if number is None:
        return SmsResult(False, error="Not an Indian mobile number")
    try:
        async with httpx.AsyncClient(timeout=TIMEOUT_S) as client:
            r = await client.post(
                FAST2SMS_URL,
                headers={"authorization": key},
                json={"route": "q", "message": text, "numbers": number, "flash": "0"},
            )
        data = r.json()
    except Exception as exc:  # noqa: BLE001 — unreachable, timeout, not JSON: not sent
        return SmsResult(False, error=type(exc).__name__)
    if not isinstance(data, dict) or data.get("return") is not True:
        detail = data.get("message") if isinstance(data, dict) else None
        if isinstance(detail, list):
            detail = " ".join(map(str, detail))
        return SmsResult(False, error=str(detail or f"HTTP {r.status_code}")[:300])
    return SmsResult(True, request_id=str(data.get("request_id") or "") or None)
