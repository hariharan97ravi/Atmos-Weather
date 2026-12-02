"""Optional error reporting to Sentry, off unless SENTRY_DSN is set.

The SDK is told to collect no user data, cookies, headers, query strings,
bodies or local variables, and every event and breadcrumb is scrubbed before it
leaves anyway: request data, URLs, query strings, headers and cookies are
dropped, coordinates are rounded wherever they appear, and the origin secret is
blanked. No tracing.
"""

from typing import Any

import sentry_sdk

from app.config import Settings
from app.observability.logging import redact_coords

_REDACTED = "[redacted]"
# Dropped at any depth: each can carry a query string, a header or a client IP.
_DROP_KEYS = frozenset(
    {
        "request",
        "user",
        "vars",
        "url",
        "query_string",
        "http.query",
        "http.fragment",
        "headers",
        "cookies",
        "env",
    }
)


def _drop(value: Any, secret: str | None) -> Any:
    if isinstance(value, dict):
        return {
            key: _drop(item, secret)
            for key, item in value.items()
            if key not in _DROP_KEYS
        }
    if isinstance(value, list):
        return [_drop(item, secret) for item in value]
    if isinstance(value, str) and secret:
        return value.replace(secret, _REDACTED)
    return value


def _scrub(data: dict[str, Any], secret: str | None) -> dict[str, Any]:
    scrubbed: dict[str, Any] = _drop(redact_coords(data), secret)
    # Set by the SDK, never from input. Redaction would round "00.123456"
    # seconds to "0.1", which is no longer a valid time.
    if "timestamp" in data:
        scrubbed["timestamp"] = data["timestamp"]
    return scrubbed


def _crumbs(event: dict[str, Any]) -> list[dict[str, Any]]:
    crumbs = event.get("breadcrumbs")
    values = crumbs.get("values") if isinstance(crumbs, dict) else None
    return values if isinstance(values, list) else []


def init_sentry(settings: Settings) -> None:
    if settings.sentry_dsn is None:
        return
    secret = settings.origin_secret

    def before_send(event: Any, hint: Any) -> Any:
        # Already serialized by the SDK, so every value is JSON-safe.
        scrubbed = _scrub(event, secret)
        for crumb, original in zip(_crumbs(scrubbed), _crumbs(event), strict=False):
            if "timestamp" in original:
                crumb["timestamp"] = original["timestamp"]
        return scrubbed

    def before_breadcrumb(crumb: Any, hint: Any) -> Any:
        return _scrub(crumb, secret)

    sentry_sdk.init(
        dsn=settings.sentry_dsn,
        environment=settings.app_env,
        # Replaces send_default_pii=False, which this SDK deprecates; with this
        # set it would be ignored anyway. Everything optional is off.
        data_collection={
            "user_info": False,
            "cookies": {"mode": "off"},
            "http_headers": {"request": {"mode": "off"}},
            "http_bodies": [],
            "url_query_params": {"mode": "off"},
            "graphql": {"document": False, "variables": False},
            "gen_ai": {"inputs": False, "outputs": False},
            "database_query_data": False,
            "queues": False,
            "stack_frame_variables": False,
        },
        include_local_variables=False,
        max_request_body_size="never",
        traces_sample_rate=0,
        # Adds no trace headers to Open-Meteo calls.
        trace_propagation_targets=[],
        before_send=before_send,
        before_breadcrumb=before_breadcrumb,
    )
