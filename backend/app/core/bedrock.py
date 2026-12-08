"""Claude on Amazon Bedrock: one shared client for the voice assistant and intake parsing.

Credentials come from the standard AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY
variables (read by boto3); model and region from core/config.py.
"""

from anthropic import AsyncAnthropicBedrock, DefaultAsyncHttpxClient
from fastapi import HTTPException, status

from app.core.config import get_settings
from app.core.metrics import SdkTimedTransport

_client: AsyncAnthropicBedrock | None = None
# Clients for other regions (INTERPRETER_AWS_REGION), one each.
_regional: dict[str, AsyncAnthropicBedrock] = {}


def _new_client(region: str) -> AsyncAnthropicBedrock:
    return AsyncAnthropicBedrock(
        aws_region=region,
        timeout=60,
        max_retries=2,
        # Every call (and retry) is recorded as a performance event: model, time, tokens.
        http_client=DefaultAsyncHttpxClient(transport=SdkTimedTransport("bedrock")),
    )


def bedrock(region: str | None = None) -> AsyncAnthropicBedrock:
    """The client for AWS_REGION, or for `region` (an inference profile only works from its own regions)."""
    global _client
    s = get_settings()
    if not s.bedrock_model or not s.aws_region:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Assistant is not configured")
    if region and region != s.aws_region:
        if region not in _regional:
            _regional[region] = _new_client(region)
        return _regional[region]
    if _client is None:
        _client = _new_client(s.aws_region)
    return _client
