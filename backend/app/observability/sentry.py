"""Optional error reporting to Sentry, off unless SENTRY_DSN is set.

The SDK is told to collect no user data, cookies, headers, query strings,
bodies or local variables, and every event and breadcrumb is scrubbed before it
leaves anyway: request data, URLs, query strings, headers and cookies are
dropped, coordinates are rounded wherever they appear, and the origin secret is
blanked. No tracing.
"""

import re
from typing import Any

import sentry_sdk

from app.config import Settings
from app.observability.logging import redact_coords

_REDACTED = "[redacted]"
# Dropped at any depth, compared lower case with "_" read as "-": each can carry
# a query string, a header value, a credential or a client IP. The SDK's own
# EventScrubber is off once data_collection is set, so this list stands in.
_DROP_KEYS = frozenset(
    {
        "request",
        "user",
        "vars",
        "url",
        "query-string",
        "http.query",
        "http.fragment",
        "headers",
        "cookies",
        "env",
        # logentry: raw format arguments; "formatted" holds the redacted text
        "params",
        "authorization",
        "proxy-authorization",
        "cookie",
        "set-cookie",
        "x-origin-secret",
        "cf-connecting-ip",
        "x-api-key",
    }
)
# A key naming a location, matched at a word start: "platform" and
# "post_context" are not ones.
_GEO_KEY = re.compile(
    r"(?:^|[^a-z])(?:lat|lng|lon|coord|point|geo|location|pos(?:ition)?(?![a-z]))"
)


def _looks_like_pair(items: list[Any]) -> bool:
    numbers = [
        n for n in items if isinstance(n, (int, float)) and not isinstance(n, bool)
    ]
    return (
        2 <= len(items) <= 3
        and len(numbers) == len(items)
        and any(n != int(n) for n in numbers)
        and all(abs(n) <= 180 for n in numbers)
    )


def _drop(value: Any, secret: str | None) -> Any:
    if isinstance(value, dict):
        kept: dict[str, Any] = {}
        for key, item in value.items():
            name = str(key).lower()
            if name.replace("_", "-") in _DROP_KEYS:
                continue
            if _GEO_KEY.search(name):
                # Numbers are rounded, anything else under it is redacted.
                item = redact_coords({"lat": item})["lat"]
            kept[key] = _drop(item, secret)
        return kept
    if isinstance(value, list):
        if _looks_like_pair(value):
            return [round(n, 1) for n in value]
        return [_drop(item, secret) for item in value]
    if isinstance(value, str) and secret:
        return value.replace(secret, _REDACTED)
    # As in the logs: a number this precise may be half of a coordinate pair.
    if isinstance(value, float) and round(value, 3) != value:
        return round(value, 1)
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
