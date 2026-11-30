"""JSON logs on stdout, with a request id and no precise coordinates.

Every record, ours (structlog) or a library's (stdlib), leaves through one
handler, so all of them are redacted. Never log headers, query strings, or
tracebacks that include local variables.
"""

import logging
import math
import re
import sys
import time
import uuid
from typing import Any

import structlog
from starlette.datastructures import MutableHeaders
from starlette.types import ASGIApp, Message, Receive, Scope, Send
from structlog.typing import EventDict, Processor, WrappedLogger

HANDLER_NAME = "atmos"
MAX_PATH_CHARS = 200
_MAX_DEPTH = 8
_REDACTED = "[redacted]"

_COORD_KEYS = {"lat", "lon", "latitude", "longitude"}
# lat=13.08, "latitude": "13.08", lat%3D13.08
_LABELLED = re.compile(
    r"(?<![a-z])((?:lat|lon|latitude|longitude)(?:[\"']?\s*[=:]\s*[\"']?|%3d))"
    r"([-+]?\d+(?:\.\d+)?)",
    re.IGNORECASE,
)
# A bare number this precise may be half of an unlabelled coordinate pair.
# The lookbehind stops a long digit run being rescanned from every position.
_PRECISE = re.compile(r"(?<!\d)\d+\.\d{4,}")
_SAFE_REQUEST_ID = re.compile(rb"[A-Za-z0-9_-]{8,64}")


def _round(number: str) -> str:
    return f"{float(number):.1f}"


def _redact_text(text: str) -> str:
    text = _LABELLED.sub(lambda m: m[1] + _round(m[2]), text)
    return _PRECISE.sub(lambda m: _round(m[0]), text)


def _coordinate(value: Any) -> Any:
    try:
        number = float(value)
    except (TypeError, ValueError, OverflowError):
        return _REDACTED
    return round(number, 1) if math.isfinite(number) else _REDACTED


def _redact(value: Any, is_coord: bool, depth: int) -> Any:
    if depth > _MAX_DEPTH:
        return _REDACTED
    if isinstance(value, dict):
        return {
            _redact_text(str(key)): _redact(
                item, is_coord or str(key).lower() in _COORD_KEYS, depth + 1
            )
            for key, item in value.items()
        }
    if isinstance(value, (list, tuple, set, frozenset)):
        return [_redact(item, is_coord, depth + 1) for item in value]
    if value is None or isinstance(value, bool):
        return value
    if is_coord:
        return _coordinate(value)
    if isinstance(value, (int, float)):
        return value
    # Anything else would be rendered through repr, which can hold coordinates.
    return _redact_text(value if isinstance(value, str) else repr(value))


def redact_coords(event: dict[str, Any]) -> dict[str, Any]:
    """A copy with coordinates rounded to 0.1 degree, wherever they appear."""
    redacted: dict[str, Any] = _redact(event, False, 0)
    return redacted


def _redact_processor(_: WrappedLogger, __: str, event: EventDict) -> EventDict:
    return redact_coords(dict(event))


def configure_logging() -> None:
    """Safe to call again. Call after the server has set up its own logging;
    uvicorn does so before it imports the app."""
    shared: list[Processor] = [
        structlog.contextvars.merge_contextvars,
        structlog.stdlib.add_log_level,
    ]
    structlog.configure(
        processors=[*shared, structlog.stdlib.ProcessorFormatter.wrap_for_formatter],
        logger_factory=structlog.stdlib.LoggerFactory(),
        wrapper_class=structlog.stdlib.BoundLogger,
        cache_logger_on_first_use=False,
    )
    handler = logging.StreamHandler(sys.stdout)
    handler.name = HANDLER_NAME
    handler.setFormatter(
        structlog.stdlib.ProcessorFormatter(
            foreign_pre_chain=shared,
            processors=[
                structlog.stdlib.ProcessorFormatter.remove_processors_meta,
                # Plain traceback text: source lines, never local variables.
                structlog.processors.format_exc_info,
                _redact_processor,
                # After redaction, which would round the fraction of a second.
                structlog.processors.TimeStamper(fmt="iso"),
                structlog.processors.JSONRenderer(),
            ],
        )
    )
    root = logging.getLogger()
    root.handlers = [h for h in root.handlers if h.name != HANDLER_NAME] + [handler]
    root.setLevel(logging.INFO)

    # uvicorn's own handlers would write unredacted text.
    for name in ("uvicorn", "uvicorn.error"):
        logger = logging.getLogger(name)
        logger.handlers.clear()
        logger.propagate = True
    # It logs the full query string. With no handler to reach, uvicorn skips it.
    access = logging.getLogger("uvicorn.access")
    access.handlers.clear()
    access.propagate = False
    access.disabled = True
    # Both log request URLs below WARNING.
    for name in ("httpx", "httpcore"):
        logging.getLogger(name).setLevel(logging.WARNING)


class RequestLoggingMiddleware:
    """Gives each request an id, and logs one line for it: no query, no headers."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        sent = [v for k, v in scope["headers"] if k == b"x-request-id"]
        request_id = (
            sent[0].decode()
            if len(sent) == 1 and _SAFE_REQUEST_ID.fullmatch(sent[0])
            else uuid.uuid4().hex
        )
        status: int | None = None

        async def send_with_id(message: Message) -> None:
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                MutableHeaders(scope=message)["X-Request-ID"] = request_id
            await send(message)

        started = time.perf_counter()
        with structlog.contextvars.bound_contextvars(request_id=request_id):
            try:
                await self.app(scope, receive, send_with_id)
            finally:
                structlog.get_logger().info(
                    "request",
                    method=scope["method"],
                    path=_redact_text(scope["path"])[:MAX_PATH_CHARS],
                    status=status,  # None: no response was started
                    duration_ms=round((time.perf_counter() - started) * 1000, 1),
                )
