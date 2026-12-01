import json
import logging
import time
import traceback
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import pytest
import structlog
from fastapi import Request
from fastapi.testclient import TestClient
from pydantic import ValidationError
from pydantic_settings import SettingsError

from app.config import Settings
from app.dependencies import get_client_ip
from app.main import create_app
from app.observability.logging import configure_logging, redact_coords
from app.security.origin import client_ip
from app.security.size import RequestSizeLimitMiddleware

SECRET = "s3cret-origin-value"
AUTH = {"X-Origin-Secret": SECRET}
ORIGIN = "http://localhost:5173"
CSP = (
    "default-src 'none'; connect-src 'self' https://api.bigdatacloud.net; "
    "frame-ancestors 'none'"
)
# Never reaches upstream: lon is out of range.
BAD_COORDS = "/api/v1/weather?lat=13.082712&lon=200"


@contextmanager
def running(**overrides: Any) -> Iterator[TestClient]:
    with TestClient(create_app(Settings(**overrides))) as client:
        yield client


def log_lines(text: str) -> list[dict[str, Any]]:
    return [json.loads(line) for line in text.splitlines() if line]


def assert_secure(response: Any) -> None:
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert "max-age=" in response.headers["strict-transport-security"]
    assert response.headers["content-security-policy"] == CSP


def request_for(headers: list[tuple[bytes, bytes]], **scope: Any) -> Request:
    base = {"type": "http", "headers": headers, "client": ("10.0.0.1", 123)}
    return Request(base | scope)


# --- origin lock ---


@pytest.mark.parametrize(
    "headers",
    [
        [],
        [(b"x-origin-secret", b"wrong")],
        [(b"x-origin-secret", b"")],
        [(b"x-origin-secret", SECRET.encode() + b"x")],
        [(b"x-origin-secret", "sécret".encode("latin-1"))],
        [(b"x-origin-secret", b"\xff\xfe")],
        [(b"x-origin-secret", b"wrong"), (b"x-origin-secret", SECRET.encode())],
        [(b"x-origin-secret", SECRET.encode()), (b"x-origin-secret", b"wrong")],
        [(b"x-origin-secret", SECRET.encode())] * 2,
    ],
)
def test_request_without_secret_is_403_when_configured(
    headers: list[tuple[bytes, bytes]],
) -> None:
    with running(origin_secret=SECRET) as client:
        response = client.get(BAD_COORDS, headers=headers)
    assert response.status_code == 403
    assert response.json() == {"error": "forbidden"}
    assert response.headers["cache-control"] == "no-store"
    assert_secure(response)


def test_matching_secret_passes() -> None:
    with running(origin_secret=SECRET) as client:
        assert client.get(BAD_COORDS, headers=AUTH).status_code == 422


def test_non_ascii_configured_secret_matches_its_utf8_bytes() -> None:
    with running(origin_secret="clé") as client:
        good = {"X-Origin-Secret": "clé".encode()}
        assert client.get(BAD_COORDS, headers=good).status_code == 422
        assert client.get(BAD_COORDS).status_code == 403


@pytest.mark.parametrize("path", ["/ready", "/health/", "/healthz", "/HEALTH", "/"])
def test_only_exact_health_path_is_exempt(path: str) -> None:
    with running(origin_secret=SECRET) as client:
        assert client.get("/health").status_code == 200
        response = client.get(path, follow_redirects=False)
        assert response.status_code == 403


@pytest.mark.parametrize("secret", [None, ""])
def test_unset_secret_disables_the_lock(secret: str | None) -> None:
    with running(origin_secret=secret) as client:
        assert client.get(BAD_COORDS).status_code == 422


def test_secret_is_not_in_settings_repr() -> None:
    assert SECRET not in repr(Settings(origin_secret=SECRET))


# --- client ip ---


@pytest.mark.parametrize("secret", [None, SECRET])
def test_spoofed_cf_header_ignored_without_secret(secret: str | None) -> None:
    with running(origin_secret=secret, rate_limit_per_min=1) as client:
        statuses = [
            client.get(BAD_COORDS, headers={"CF-Connecting-IP": ip}).status_code
            for ip in ("1.1.1.1", "2.2.2.2")
        ]
    # Locked: refused outright. Unlocked: both count against the socket address.
    assert statuses == ([403, 403] if secret else [422, 429])


def test_verified_requests_are_limited_per_cf_ip() -> None:
    with running(origin_secret=SECRET, rate_limit_per_min=1) as client:
        statuses = [
            client.get(BAD_COORDS, headers=AUTH | {"CF-Connecting-IP": ip}).status_code
            for ip in ("1.1.1.1", "2.2.2.2", "1.1.1.1")
        ]
    assert statuses == [422, 422, 429]


def test_health_does_not_verify_without_the_secret() -> None:
    app = create_app(Settings(origin_secret=SECRET))
    seen: list[str] = []

    @app.middleware("http")
    async def spy(request: Request, call_next: Any) -> Any:
        response = await call_next(request)
        seen.append(client_ip(request))
        return response

    # The spy is outermost, and sees the scope the lock marked (or did not).
    with TestClient(app) as client:
        cf = {"CF-Connecting-IP": "1.1.1.1"}
        client.get("/health", headers=cf)
        client.get("/health", headers=cf | AUTH)
    assert seen == ["testclient", "1.1.1.1"]


@pytest.mark.parametrize(
    ("cf", "expected"),
    [
        (b"5.6.7.8", "5.6.7.8"),
        (b" 5.6.7.8 ", "5.6.7.8"),
        (b"2001:db8:1:2:3:4:5:6", "2001:db8:1:2::/64"),
        (b"2001:0DB8:0001:0002::1", "2001:db8:1:2::/64"),
        (b"2001:db8:1:2::1%eth0", "2001:db8:1:2::/64"),
        (b"::ffff:5.6.7.8", "5.6.7.8"),
        (b"not-an-ip", "10.0.0.1"),
        (b"5.6.7.8, 9.9.9.9", "10.0.0.1"),
        (b"5.6.7.8:80", "10.0.0.1"),
        (b"\xff", "10.0.0.1"),
        (b"", "10.0.0.1"),
    ],
)
def test_client_ip_parses_cf_header_when_verified(cf: bytes, expected: str) -> None:
    headers = [(b"cf-connecting-ip", cf), (b"x-forwarded-for", b"9.9.9.9")]
    request = request_for(headers, **{"atmos.origin_verified": True})
    assert client_ip(request) == expected


def test_duplicate_cf_headers_are_ignored() -> None:
    headers = [(b"cf-connecting-ip", b"1.1.1.1"), (b"cf-connecting-ip", b"2.2.2.2")]
    request = request_for(headers, **{"atmos.origin_verified": True})
    assert client_ip(request) == "10.0.0.1"


@pytest.mark.parametrize(
    ("client", "expected"),
    [
        (("2001:db8:1:2:3:4:5:6", 1), "2001:db8:1:2::/64"),
        (("::ffff:10.0.0.9", 1), "10.0.0.9"),
        (None, "unknown"),
    ],
)
async def test_socket_address_is_normalized(client: Any, expected: str) -> None:
    assert await get_client_ip(request_for([], client=client)) == expected


# --- security headers and docs ---


def test_security_headers_present() -> None:
    with running() as client:
        for url in ("/health", BAD_COORDS, "/nope"):
            assert_secure(client.get(url))
        assert_secure(client.post("/health"))


def test_security_headers_on_429_and_preflight() -> None:
    preflight = {"Origin": ORIGIN, "Access-Control-Request-Method": "GET"}
    with running(rate_limit_per_min=1, origin_secret=SECRET) as client:
        client.get(BAD_COORDS, headers=AUTH)
        assert_secure(client.get(BAD_COORDS, headers=AUTH))
        # a browser preflight never carries the secret, and must not be blocked
        response = client.options(BAD_COORDS, headers=preflight)
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert_secure(response)


def test_unhandled_error_is_generic_500_and_leaks_nothing(
    capsys: pytest.CaptureFixture[str],
) -> None:
    app = create_app(Settings())

    @app.get("/boom")
    async def boom() -> None:
        local_value = 7919 * 7907  # computed, so no source line spells it out
        raise RuntimeError(f"failed for lat=13.082712&lon=80.270718 {local_value % 2}")

    with TestClient(app) as client:
        response = client.get(
            "/boom?lat=13.082712&lon=80.270718", headers={"Origin": ORIGIN}
        )
    assert response.status_code == 500
    assert response.json() == {"error": "internal_error"}
    assert response.headers["cache-control"] == "no-store"
    # still readable by the frontend
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert response.headers["x-request-id"]
    assert_secure(response)

    out = capsys.readouterr().out
    for leak in ("13.082712", "80.270718", str(7919 * 7907)):
        assert leak not in out
    error = next(e for e in log_lines(out) if e["event"] == "unhandled_error")
    assert "RuntimeError" in error["exception"]
    assert "lat=13.1&lon=80.3" in error["exception"]
    assert error["request_id"] == response.headers["x-request-id"]


@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json"])
def test_docs_are_disabled_in_production(path: str) -> None:
    with running(app_env="production", origin_secret=SECRET) as client:
        response = client.get(path, headers=AUTH)
    assert response.status_code == 404
    assert_secure(response)


def test_docs_get_a_relaxed_csp_only_outside_production() -> None:
    with running() as client:
        docs = client.get("/docs")
        schema = client.get("/openapi.json")
    assert docs.status_code == 200
    assert "cdn.jsdelivr.net" in docs.headers["content-security-policy"]
    assert "frame-ancestors 'none'" in docs.headers["content-security-policy"]
    assert_secure(schema)


# --- CORS ---


def test_cors_rejects_unknown_origin() -> None:
    evil = {"Origin": "https://evil.example"}
    with running() as client:
        simple = client.get("/health", headers=evil)
        preflight = client.options(
            "/health", headers=evil | {"Access-Control-Request-Method": "GET"}
        )
    assert "access-control-allow-origin" not in simple.headers
    assert preflight.status_code == 400
    assert "access-control-allow-origin" not in preflight.headers
    assert_secure(preflight)


def test_cors_allows_listed_origin_for_get_only_without_credentials() -> None:
    with running() as client:
        response = client.get(BAD_COORDS, headers={"Origin": ORIGIN})
        post = client.options(
            "/health",
            headers={"Origin": ORIGIN, "Access-Control-Request-Method": "POST"},
        )
    assert response.headers["access-control-allow-origin"] == ORIGIN
    assert response.headers["access-control-expose-headers"] == "Retry-After"
    assert "access-control-allow-credentials" not in response.headers
    assert post.status_code == 400
    assert post.headers["access-control-allow-methods"] == "GET"


@pytest.mark.parametrize("origin", [None, ORIGIN, "https://evil.example"])
def test_every_response_varies_on_origin(origin: str | None) -> None:
    # A shared cache must not reuse one origin's CORS headers for another.
    with running() as client:
        response = client.get("/health", headers={"Origin": origin} if origin else {})
    assert "Origin" in response.headers["vary"].split(", ")


@pytest.mark.parametrize("origins", [["*"], [ORIGIN, "*"], ["https://*.pages.dev"]])
def test_wildcard_cors_origin_is_rejected(origins: list[str]) -> None:
    with pytest.raises(ValidationError):
        Settings(allowed_origins=origins)


# --- size caps ---


def test_oversized_query_string_is_414() -> None:
    with running() as client:
        at_cap = client.get("/health?" + "a" * 1024)
        over = client.get("/health?" + "a" * 1025, headers={"Origin": ORIGIN})
    assert at_cap.status_code == 200
    assert over.status_code == 414
    assert over.headers["cache-control"] == "no-store"
    assert over.headers["access-control-allow-origin"] == ORIGIN
    assert_secure(over)


@pytest.mark.parametrize(("size", "status"), [(1024, 200), (1025, 413)])
def test_request_body_cap(size: int, status: int) -> None:
    with running() as client:
        declared = client.request("GET", "/health", content=b"x" * size)
        # a generator is sent chunked, with no Content-Length
        chunked = client.request("GET", "/health", content=iter([b"x" * size]))
    for response in (declared, chunked):
        assert response.status_code == status
        assert_secure(response)
        if status == 413:
            assert response.headers["cache-control"] == "no-store"


async def drive(
    headers: list[tuple[bytes, bytes]], chunks: list[bytes]
) -> tuple[int, int, bytes]:
    """Returns (status, chunks read, body the app saw)."""
    pending = list(chunks)
    seen = bytearray()
    sent: list[Any] = []

    async def receive() -> Any:
        body = pending.pop(0)
        return {"type": "http.request", "body": body, "more_body": bool(pending)}

    async def send(message: Any) -> None:
        sent.append(message)

    async def app(scope: Any, receive: Any, send: Any) -> None:
        more = True
        while more:
            message = await receive()
            seen.extend(message["body"])
            more = message["more_body"]
        await send({"type": "http.response.start", "status": 200, "headers": []})
        await send({"type": "http.response.body", "body": b""})

    scope = {"type": "http", "headers": headers, "query_string": b""}
    await RequestSizeLimitMiddleware(app)(scope, receive, send)
    return sent[0]["status"], len(chunks) - len(pending), bytes(seen)


@pytest.mark.parametrize("length", [[], [(b"content-length", b"1")]])
async def test_body_cap_stops_reading_when_length_is_missing_or_lies(
    length: list[tuple[bytes, bytes]],
) -> None:
    status, read, seen = await drive(length, [b"x" * 600] * 1000)
    assert (status, read, seen) == (413, 2, b"")


async def test_declared_oversize_body_is_rejected_unread() -> None:
    status, read, _ = await drive([(b"content-length", b"999999")], [b"x"])
    assert (status, read) == (413, 0)


async def test_small_chunked_body_is_replayed_intact() -> None:
    status, _, seen = await drive([], [b"ab", b"", b"cd"])
    assert (status, seen) == (200, b"abcd")


# --- logging ---


def test_logs_never_contain_precise_coordinates(
    capsys: pytest.CaptureFixture[str],
) -> None:
    configure_logging()
    structlog.get_logger().info(
        "request", lat=13.082712, lon="80.270718", nested={"Latitude": 13.082712}
    )
    logging.getLogger("uvicorn.error").error("GET /x?lat=13.082712&lon=80.270718")
    try:
        raise ValueError("bad point (13.082712, 80.270718)")
    except ValueError:
        logging.getLogger("anything").exception("failed")
        structlog.get_logger().exception("failed")
    out = capsys.readouterr().out
    assert "13.082712" not in out and "80.270718" not in out
    lines = log_lines(out)
    assert len(lines) == 4
    assert (lines[0]["lat"], lines[0]["lon"]) == (13.1, 80.3)
    assert lines[0]["nested"] == {"Latitude": 13.1}
    assert lines[1]["event"] == "GET /x?lat=13.1&lon=80.3"
    for line in lines[2:]:
        assert "ValueError: bad point (13.1, 80.3)" in line["exception"]
    # redaction leaves timestamps alone
    assert all(len(line["timestamp"]) >= 20 for line in lines)


def test_redact_coords_handles_every_shape() -> None:
    class Point:
        def __repr__(self) -> str:
            return "Point(latitude=13.082712)"

    event = {
        "latitude": "13.082712",
        "longitude": -80.270718,
        "lat": [13.082712, "80.270718"],
        "lon": "junk",
        "deep": [{"inner": ("lat=13.08&lon=80.27",)}],
        "json": '{"lat": "13.082712", "longitude": -80.27}',
        "quoted": "lat%3D13.082712",
        "bytes": b"lat=13.082712",
        "obj": Point(),
        13.082712: "float key",
        "status": 200,
        "duration_ms": 1.2345,
        "ok": True,
        "none": None,
        "ip": "10.0.0.1",
    }
    result = redact_coords(event)
    assert result == {
        "latitude": 13.1,
        "longitude": -80.3,
        "lat": [13.1, 80.3],
        "lon": "[redacted]",
        "deep": [{"inner": ["lat=13.1&lon=80.3"]}],
        "json": '{"lat": "13.1", "longitude": -80.3}',
        "quoted": "lat%3D13.1",
        "bytes": "b'lat=13.1'",
        "obj": "Point(latitude=13.1)",
        "13.1": "float key",
        "status": 200,
        "duration_ms": 1.2345,
        "ok": True,
        "none": None,
        "ip": "10.0.0.1",
    }
    assert event["latitude"] == "13.082712"  # the caller's dict is untouched


def test_redact_coords_never_raises() -> None:
    loop: dict[str, Any] = {}
    loop["self"] = loop
    redact_coords(loop)
    assert redact_coords({"lat": 10**400}) == {"lat": "[redacted]"}


def test_access_log_records_only_safe_fields(
    capsys: pytest.CaptureFixture[str], caplog: pytest.LogCaptureFixture
) -> None:
    # the test client logs the URLs it sends; the app itself does not use httpx2
    caplog.set_level(logging.WARNING, logger="httpx2")
    with running(origin_secret=SECRET) as client:
        response = client.get(
            BAD_COORDS + "&marker=in-query",
            headers=AUTH | {"User-Agent": "in-header"},
        )
        client.get("/at/13.082712,80.270718")
    out = capsys.readouterr().out
    for leak in ("13.082712", "80.270718", "in-query", "in-header", SECRET):
        assert leak not in out
    entry = next(e for e in log_lines(out) if e["event"] == "request")
    assert set(entry) == {
        "event",
        "level",
        "timestamp",
        "request_id",
        "method",
        "path",
        "status",
        "duration_ms",
    }
    assert (entry["method"], entry["path"], entry["status"]) == (
        "GET",
        "/api/v1/weather",
        422,
    )
    assert entry["request_id"] == response.headers["x-request-id"]


def test_safe_incoming_request_id_is_kept() -> None:
    with running() as client:
        response = client.get("/health", headers={"X-Request-ID": "abc-123_DEF"})
    assert response.headers["x-request-id"] == "abc-123_DEF"


@pytest.mark.parametrize(
    "bad", ["short", "a" * 65, "has space1", "13.082712345", 'inject"{}abc', ""]
)
def test_unsafe_incoming_request_id_is_replaced(bad: str) -> None:
    with running() as client:
        first = client.get("/health", headers={"X-Request-ID": bad})
        second = client.get("/health", headers={"X-Request-ID": bad})
    ids = {first.headers["x-request-id"], second.headers["x-request-id"]}
    assert len(ids) == 2 and bad not in ids


def test_noisy_loggers_are_silenced() -> None:
    access = logging.getLogger("uvicorn.access")
    access.addHandler(logging.StreamHandler())  # as uvicorn's own config does
    configure_logging()
    configure_logging()
    assert not access.hasHandlers()  # what uvicorn checks before logging a URL
    for name in ("httpx", "httpcore"):
        assert logging.getLogger(name).getEffectiveLevel() >= logging.WARNING
    ours = [h for h in logging.getLogger().handlers if h.name == "atmos"]
    assert len(ours) == 1


@pytest.mark.parametrize("env", ["Production", "PRODUCTION", " production\n"])
def test_app_env_ignores_case_and_surrounding_whitespace(env: str) -> None:
    with running(app_env=env, origin_secret=SECRET) as client:
        assert client.get("/docs", headers=AUTH).status_code == 404


@pytest.mark.parametrize("env", ["production", " Production "])
@pytest.mark.parametrize("secret", [None, "", "  \t\n"])
def test_startup_fails_when_production_has_no_secret(
    env: str, secret: str | None
) -> None:
    with pytest.raises(RuntimeError, match="ORIGIN_SECRET"):
        create_app(Settings(app_env=env, origin_secret=secret))


@pytest.mark.parametrize("secret", [None, "", "   "])
def test_development_starts_without_a_secret(secret: str | None) -> None:
    with running(app_env="development", origin_secret=secret) as client:
        assert client.get(BAD_COORDS).status_code == 422


def test_secret_is_stripped_of_surrounding_whitespace(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("ORIGIN_SECRET", f"  {SECRET}\r\n")
    with running(app_env="production") as client:
        assert client.get(BAD_COORDS, headers=AUTH).status_code == 422
        assert client.get(BAD_COORDS).status_code == 403


@pytest.mark.parametrize("name", ["FORECAST_TTL_S", "ALLOWED_ORIGINS"])
def test_settings_error_does_not_show_the_bad_value(
    name: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv(name, "abc-secret-looking")
    with pytest.raises((ValidationError, SettingsError)) as caught:
        Settings()
    # the whole chain, as a startup traceback would print it
    shown = "".join(traceback.format_exception(caught.value))
    assert name.lower() in shown.lower()
    assert "abc-secret-looking" not in shown


def test_redaction_is_fast_on_a_long_digit_run() -> None:
    # the request path is attacker-controlled and redacted before it is cut
    started = time.perf_counter()
    redact_coords({"path": "/" + "1" * 60_000})
    assert time.perf_counter() - started < 0.5
