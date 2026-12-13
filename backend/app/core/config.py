"""Settings read from the environment (Railway variables, or backend/.env locally)."""

import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path


BACKEND_DIR = Path(__file__).resolve().parents[2]


def _load_dotenv() -> None:
    """Minimal .env loader for local development; real env vars always win, then .env.local, then .env."""
    for path in (BACKEND_DIR / ".env.local", BACKEND_DIR / ".env"):
        if path.is_file():
            _load_env_file(path)


def _load_env_file(path: Path) -> None:
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, value = line.partition("=")
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


@dataclass(frozen=True)
class Settings:
    sarvam_api_key: str
    supabase_url: str
    supabase_publishable_key: str
    # Comma-separated browser origins allowed to call the API directly (local dev).
    # In production the frontend and API share one origin behind Caddy.
    cors_origins: tuple[str, ...]
    # Operators (lower-case emails) allowed to manage server-wide credentials such as the
    # Wispr Flow sign-in. Empty: those routes are off for everyone (fail closed).
    admin_emails: tuple[str, ...] = ()
    # Largest request body the API reads (the 10 MB uploads plus form overhead).
    max_body_bytes: int = 12 * 1024 * 1024
    # Samvad's voice: a female bulbul:v3 speaker that covers all 11 TTS languages.
    tts_model: str = "bulbul:v3"
    tts_speaker: str = "ishita"
    stt_model: str = "saaras:v4"
    # Pay-as-you-go allows 20 concurrent streaming sockets per account; stay under it.
    max_streams: int = 15
    # Voice assistant (Claude on Amazon Bedrock). Credentials come from the standard
    # AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY variables, read by boto3.
    bedrock_model: str = ""
    aws_region: str = ""
    # The live interpreter's model and region, when it should differ from the above (a faster,
    # cheaper model for one-sentence translations, e.g. Haiku 4.5 India). Empty: the defaults above.
    # The assistants keep BEDROCK_MODEL_ID: they need features (adaptive thinking, effort) that
    # Haiku 4.5 doesn't support.
    interpreter_model: str = ""
    interpreter_aws_region: str = ""
    # Samvad agent: Claude (the Bedrock settings above) with the Wispr Flow MCP tools.
    # Wispr Flow signs in with OAuth (no API key); tokens are cached in wispr_token_file.
    wispr_mcp_url: str = "https://api.wisprflow.ai/connect/mcp"  # no trailing slash
    wispr_oauth_scope: str = "openid offline_access"
    wispr_token_file: Path = BACKEND_DIR / ".wispr_oauth.json"
    # Optional secret (the token file's JSON, or base64 of it) that seeds wispr_token_file
    # while that file has no tokens, e.g. on Railway where neither repo nor image has it.
    wispr_oauth_json: str = ""
    # Where browsers reach this API; the OAuth redirect is <this>/api/samvad-agent/oauth/callback.
    public_base_url: str = "http://localhost:8000"
    wispr_auth_timeout_s: int = 600
    wispr_open_browser: bool = False  # open the sign-in page on the server's own desktop (local dev only)
    # Appointments: Google Calendar, signed in as the clinic's Google account (OAuth), so events
    # get Google Meet links and email invites. scripts/google_oauth_login.py gets the refresh
    # token. All three are secrets (Railway variables, or backend/.env.local).
    google_oauth_client_id: str = ""
    google_oauth_client_secret: str = ""
    google_oauth_refresh_token: str = ""
    google_calendar_id: str = ""
    google_calendar_timezone: str = "Asia/Kolkata"
    # Offline mode: speech on hardware in the clinic's own network (AI4Bharat IndicConformer STT and
    # Indic-TTS, see core/local_speech.py), used when the internet (Sarvam) can't be reached.
    # Empty URL: no local service, so offline speech is off. Settings → Offline mode can point a
    # browser at another address on the local network (see local_speech.resolve_urls).
    local_stt_url: str = ""
    local_tts_url: str = ""
    # auto: Sarvam while the internet works, the local services when it doesn't.
    # cloud: never the local services. local: always them (demo the offline path while online).
    speech_mode: str = "auto"
    local_stt_decoder: str = "ctc"  # ctc (faster) or rnnt
    local_tts_voice: str = "female"  # female or male
    local_speech_timeout_s: float = 30.0
    # The internet check sends a HEAD request here; any answer means online.
    cloud_probe_url: str = "https://api.sarvam.ai"
    # A browser may only point the server at local-network addresses (private, loopback, link-local)
    # unless this is on: otherwise Settings could make the server fetch any URL.
    local_speech_allow_public: bool = False
    # Noise suppression (DeepFilterNet3 service, see core/noise_suppression.py) in front of Sarvam's
    # speech to text, online only: the offline speech path never uses it. Empty URL: off. Any
    # failure of the service sends the raw audio to Sarvam, as without it.
    noise_suppression_url: str = ""
    noise_atten_lim_db: float = 100.0  # how far noise may be turned down; 100 = as far as possible
    noise_connect_timeout_s: float = 2.0  # a live session waits this long for it, then goes raw
    noise_file_timeout_s: float = 15.0
    # SMS to patients after booking calls (services/booking_sms.py) through Fast2SMS's Quick SMS
    # route. Off unless SMS_ENABLED=true; while VYORA_TEST_NUMBERS is set, only those numbers get one.
    fast2sms_api_key: str = ""
    sms_enabled: bool = False
    # Supabase secret key (sb_secret_... or the legacy service_role JWT). Used ONLY by the voice
    # repository, for the scheduler tick and the Vyora webhook, which have no signed-in user.
    supabase_secret_key: str = ""
    # Phone calls through Vyora.ai (docs/voice-agent/PLAN.md). Every default is the safe one:
    # switched off, dry run, small caps. The API key and webhook secret are Railway secrets.
    vyora_api_key: str = ""
    vyora_base_url: str = "https://api.vyora.ai"
    vyora_webhook_secret: str = ""
    vyora_from_number_id: str = ""
    voice_enabled: bool = False
    voice_dry_run: bool = True
    voice_test_allowlist: tuple[str, ...] = ()  # E.164 numbers; while set, only these are dialled
    voice_daily_call_cap: int = 10
    voice_daily_credit_cap: int = 150
    voice_window_start: str = "09:30"  # IST; TRAI allows 9 AM-9 PM
    voice_window_end: str = "20:30"
    voice_tick_secret: str = ""
    voice_inprocess_tick: bool = False  # local development only; production uses pg_cron
    voice_reminder_max_days: int = 14  # medicine reminders stop this many days after approval (D5)
    # Booking calls (C): the hours slots are offered from, the slot length, and how far ahead to look.
    voice_booking_hours: str = "Mon-Sat 09:30-13:00,16:00-19:00"
    voice_booking_slot_minutes: int = 30
    voice_booking_days_ahead: int = 14
    clinic_name: str = ""

    @property
    def google_oauth_enabled(self) -> bool:
        return bool(self.google_oauth_client_id and self.google_oauth_client_secret and self.google_oauth_refresh_token)

    @property
    def interpreter_model_id(self) -> str:
        return self.interpreter_model or self.bedrock_model

    @property
    def interpreter_region(self) -> str:
        return self.interpreter_aws_region or self.aws_region

    @property
    def wispr_redirect_uri(self) -> str:
        return f"{self.public_base_url}/api/samvad-agent/oauth/callback"


@lru_cache
def get_settings() -> Settings:
    _load_dotenv()
    env = os.environ.get
    return Settings(
        sarvam_api_key=env("SARVAM_API_KEY", ""),
        # The frontend's build variables are reused so Railway needs no duplicates.
        supabase_url=(env("SUPABASE_URL") or env("VITE_SUPABASE_URL", "")).rstrip("/"),
        supabase_publishable_key=env("SUPABASE_PUBLISHABLE_KEY") or env("VITE_SUPABASE_PUBLISHABLE_KEY", ""),
        cors_origins=tuple(o.strip() for o in env("CORS_ORIGINS", "").split(",") if o.strip()),
        admin_emails=tuple(e.strip().lower() for e in env("ADMIN_EMAILS", "").split(",") if e.strip()),
        tts_speaker=env("SARVAM_TTS_SPEAKER", "ishita"),
        # Accept LiteLLM-style ids ("bedrock/eu.anthropic...") as well as plain Bedrock ids.
        bedrock_model=env("BEDROCK_MODEL_ID", "").removeprefix("bedrock/"),
        aws_region=env("AWS_REGION") or env("AWS_REGION_NAME") or env("AWS_DEFAULT_REGION", ""),
        interpreter_model=env("INTERPRETER_MODEL_ID", "").strip().removeprefix("bedrock/"),
        interpreter_aws_region=env("INTERPRETER_AWS_REGION", "").strip(),
        wispr_mcp_url=env("WISPR_MCP_URL", "https://api.wisprflow.ai/connect/mcp").rstrip("/"),
        wispr_oauth_scope=env("WISPR_OAUTH_SCOPE", "openid offline_access"),
        # A relative path is relative to backend/; an absolute one (a Railway volume) is used as is.
        wispr_token_file=BACKEND_DIR / env("WISPR_TOKEN_FILE", ".wispr_oauth.json"),
        wispr_oauth_json=env("WISPR_OAUTH_JSON", "").strip(),
        public_base_url=env("PUBLIC_BASE_URL", "http://localhost:8000").rstrip("/"),
        wispr_auth_timeout_s=int(env("WISPR_AUTH_TIMEOUT_S", "600")),
        wispr_open_browser=env("WISPR_OPEN_BROWSER", "false").lower() == "true",
        google_oauth_client_id=env("GOOGLE_OAUTH_CLIENT_ID", "").strip(),
        google_oauth_client_secret=env("GOOGLE_OAUTH_CLIENT_SECRET", "").strip(),
        google_oauth_refresh_token=env("GOOGLE_OAUTH_REFRESH_TOKEN", "").strip(),
        # Unset: the signed-in account's main calendar ("primary").
        google_calendar_id=env("GOOGLE_CALENDAR_ID", "").strip() or "primary",
        google_calendar_timezone=env("GOOGLE_CALENDAR_TIMEZONE", "Asia/Kolkata").strip(),
        local_stt_url=env("LOCAL_STT_URL", "").strip().rstrip("/"),
        local_tts_url=env("LOCAL_TTS_URL", "").strip().rstrip("/"),
        speech_mode=_one_of(env("SPEECH_MODE", "auto"), ("auto", "cloud", "local"), "auto"),
        local_stt_decoder=_one_of(env("LOCAL_STT_DECODER", "ctc"), ("ctc", "rnnt"), "ctc"),
        local_tts_voice=_one_of(env("LOCAL_TTS_VOICE", "female"), ("female", "male"), "female"),
        local_speech_timeout_s=float(env("LOCAL_SPEECH_TIMEOUT_S", "30")),
        cloud_probe_url=env("CLOUD_PROBE_URL", "https://api.sarvam.ai").strip().rstrip("/"),
        local_speech_allow_public=env("LOCAL_SPEECH_ALLOW_PUBLIC", "false").lower() == "true",
        noise_suppression_url=env("NOISE_SUPPRESSION_URL", "").strip().rstrip("/"),
        noise_atten_lim_db=_float(env("NOISE_ATTEN_LIM_DB", ""), 100.0, 0.0, 100.0),
        noise_connect_timeout_s=_float(env("NOISE_CONNECT_TIMEOUT_S", ""), 2.0, 0.1, 30.0),
        noise_file_timeout_s=_float(env("NOISE_FILE_TIMEOUT_S", ""), 15.0, 1.0, 120.0),
        fast2sms_api_key=env("FAST2SMS_API_KEY", "").strip(),
        sms_enabled=env("SMS_ENABLED", "false").strip().lower() == "true",
        supabase_secret_key=env("SUPABASE_SECRET_KEY", "").strip(),
        vyora_api_key=env("VYORA_API_KEY", "").strip(),
        vyora_base_url=env("VYORA_BASE_URL", "https://api.vyora.ai").strip().rstrip("/"),
        vyora_webhook_secret=env("VYORA_WEBHOOK_SECRET", "").strip(),
        vyora_from_number_id=env("VYORA_FROM_NUMBER_ID", "").strip(),
        voice_enabled=env("VOICE_ENABLED", "false").strip().lower() == "true",
        voice_dry_run=_dry_run(env("VYORA_DRY_RUN", ""), env("VOICE_DRY_RUN", "")),
        # Test numbers (E.164, comma-separated) under either name; both lists count.
        voice_test_allowlist=tuple(
            dict.fromkeys(
                n.strip()
                for n in f'{env("VYORA_TEST_NUMBERS", "")},{env("VOICE_TEST_ALLOWLIST", "")}'.split(",")
                if n.strip()
            )
        ),
        voice_daily_call_cap=_int(env("VOICE_DAILY_CALL_CAP", ""), 10),
        voice_daily_credit_cap=_int(env("VOICE_DAILY_CREDIT_CAP", ""), 150),
        voice_window_start=env("VOICE_WINDOW_START", "09:30").strip(),
        voice_window_end=env("VOICE_WINDOW_END", "20:30").strip(),
        voice_tick_secret=env("VOICE_TICK_SECRET", "").strip(),
        voice_inprocess_tick=env("VOICE_INPROCESS_TICK", "false").strip().lower() == "true",
        voice_reminder_max_days=_int(env("VOICE_REMINDER_MAX_DAYS", ""), 14),
        voice_booking_hours=env("VOICE_BOOKING_HOURS", "").strip() or "Mon-Sat 09:30-13:00,16:00-19:00",
        voice_booking_slot_minutes=_int(env("VOICE_BOOKING_SLOT_MINUTES", ""), 30),
        voice_booking_days_ahead=_int(env("VOICE_BOOKING_DAYS_AHEAD", ""), 14),
        clinic_name=env("CLINIC_NAME", "").strip(),
    )


def _dry_run(*values: str) -> bool:
    """VYORA_DRY_RUN (and its older name VOICE_DRY_RUN): dry run unless at least one is set and every
    one that is set says exactly "false". Unset, a typo or a disagreement never dials."""
    given = [v.strip().lower() for v in values if v.strip()]
    return not given or any(v != "false" for v in given)


def _int(value: str, default: int) -> int:
    """A non-negative integer setting; blank or invalid falls back to the (safe) default."""
    try:
        return max(0, int(value))
    except ValueError:
        return default


def _float(value: str, default: float, low: float, high: float) -> float:
    """A number setting in [low, high]; blank, invalid or out of range falls back to the default."""
    try:
        n = float(value)
    except ValueError:
        return default
    return n if low <= n <= high else default


def _one_of(value: str, allowed: tuple[str, ...], default: str) -> str:
    value = value.strip().lower()
    return value if value in allowed else default
