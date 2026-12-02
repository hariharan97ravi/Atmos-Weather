"""Sentry stays off without a DSN, and nothing private ever reaches an event.

No test sends anything: a fake transport stands in for the network, and the DSN
points at a reserved `.invalid` host.
"""

import json
import logging
from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any

import pytest
import respx
import sentry_sdk
from fastapi.testclient import TestClient
from sentry_sdk.envelope import Envelope
from sentry_sdk.transport import Transport

from app.config import Settings
from app.main import create_app
from app.observability.sentry import init_sentry

DSN = "https://public@sentry.example.invalid/1"
SECRET = "s3cret-origin-value"
PRECISE = ("13.082712", "80.270718", "13.0827", "80.2707")
FORBIDDEN = (
    *PRECISE,
    SECRET,
    "203.0.113.9",
    "c=1",
    # as keys: library source lines in stack frames may mention the words
    '"query_string":',
    '"http.query":',
    '"cookies":',
    '"Cookie":',
    '"headers":',
    '"ip_address":',
    '"vars":',
    '"url":',
)


class FakeTransport(Transport):
    def __init__(self) -> None:
        super().__init__()
        self.envelopes: list[Envelope] = []

    def capture_envelope(self, envelope: Envelope) -> None:
        self.envelopes.append(envelope)

    def events(self) -> list[dict[str, Any]]:
        return [e.get_event() for e in self.envelopes if e.get_event() is not None]  # type: ignore[misc]


def captured_options(
    monkeypatch: pytest.MonkeyPatch, **settings: Any
) -> dict[str, Any]:
    seen: dict[str, Any] = {}
    monkeypatch.setattr(sentry_sdk, "init", lambda **kwargs: seen.update(kwargs))
    init_sentry(Settings(**settings))
    return seen


@pytest.fixture
def transport(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeTransport]:
    """Real init, fake transport. Closed afterwards so no other test sees it."""
    fake = FakeTransport()
    real_init = sentry_sdk.init
    monkeypatch.setattr(
        sentry_sdk, "init", lambda **kwargs: real_init(**kwargs, transport=fake)
    )
    yield fake
    sentry_sdk.get_client().close()
    sentry_sdk.get_global_scope().set_client(None)


def assert_clean(data: Any) -> None:
    text = json.dumps(data, default=str)
    for forbidden in FORBIDDEN:
        at = text.find(forbidden)
        assert at == -1, (forbidden, text[max(0, at - 200) : at + 100])


def test_sentry_off_without_dsn(monkeypatch: pytest.MonkeyPatch) -> None:
    for dsn in (None, "", "   "):
        assert captured_options(monkeypatch, sentry_dsn=dsn) == {}
    assert not sentry_sdk.get_client().is_active()


def test_sentry_dsn_is_not_in_repr() -> None:
    assert DSN not in repr(Settings(sentry_dsn=DSN))


def test_sentry_options_are_strict(monkeypatch: pytest.MonkeyPatch) -> None:
    options = captured_options(monkeypatch, sentry_dsn=DSN)
    assert options["dsn"] == DSN
    # deprecated in this SDK; data_collection replaces it, and unset means off
    assert "send_default_pii" not in options
    collection = options["data_collection"]
    assert collection["user_info"] is False
    assert collection["stack_frame_variables"] is False
    assert collection["http_bodies"] == []
    for kind in ("cookies", "url_query_params"):
        assert collection[kind] == {"mode": "off"}
    assert collection["http_headers"] == {"request": {"mode": "off"}}
    assert options["include_local_variables"] is False
    assert options["max_request_body_size"] == "never"
    assert options["traces_sample_rate"] == 0
    assert callable(options["before_send"])
    assert callable(options["before_breadcrumb"])


def realistic_event() -> dict[str, Any]:
    url = "https://api.example.com/api/v1/weather?lat=13.082712&lon=80.270718"
    return {
        "level": "error",
        "timestamp": "2026-12-02T10:00:00.123456Z",
        "message": "lookup failed at lat=13.082712, lon=80.270718",
        "transaction": "/api/v1/weather",
        "exception": {
            "values": [
                {
                    "type": "ValueError",
                    "value": "bad point 13.082712,80.270718 (lat=13.082712)",
                    "stacktrace": {
                        "frames": [
                            {
                                "function": "read_weather",
                                "lineno": 12,
                                "vars": {"lat": 13.082712, "secret": SECRET},
                            }
                        ]
                    },
                }
            ]
        },
        "request": {
            "url": url,
            "method": "GET",
            "query_string": "lat=13.082712&lon=80.270718",
            "headers": {"X-Origin-Secret": SECRET, "Cookie": "c=1"},
            "cookies": {"c": "1"},
            "data": {"lat": 13.082712},
            "env": {"REMOTE_ADDR": "203.0.113.9"},
        },
        "user": {"ip_address": "203.0.113.9"},
        "breadcrumbs": {
            "values": [
                {
                    "type": "http",
                    "category": "httplib",
                    "timestamp": "2026-12-02T09:59:59.000000Z",
                    "data": {
                        "url": "https://api.open-meteo.com/v1/forecast",
                        "http.query": "latitude=13.082712&longitude=80.270718",
                        "method": "GET",
                        "status_code": 500,
                    },
                },
                {
                    "category": "atmos",
                    "message": "point 13.082712 80.270718 sent with " + SECRET,
                    "timestamp": "2026-12-02T09:59:59.500000Z",
                    "data": {"latitude": 13.082712, "lon": "80.270718"},
                },
            ]
        },
        "extra": {"note": f"origin secret was {SECRET}", "latitude": 13.082712},
    }


def test_sentry_event_has_no_coordinates_query_headers_or_locals(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    before_send = captured_options(monkeypatch, sentry_dsn=DSN, origin_secret=SECRET)[
        "before_send"
    ]
    event = before_send(realistic_event(), {})
    assert_clean(event)
    # still useful
    assert event["exception"]["values"][0]["type"] == "ValueError"
    assert "lat=13.1" in event["exception"]["values"][0]["value"]
    assert event["message"] == "lookup failed at lat=13.1, lon=80.3"
    assert event["breadcrumbs"]["values"][0]["data"]["status_code"] == 500
    assert event["breadcrumbs"]["values"][1]["data"]["latitude"] == 13.1
    assert event["timestamp"] == "2026-12-02T10:00:00.123456Z"
    assert event["breadcrumbs"]["values"][1]["timestamp"] == (
        "2026-12-02T09:59:59.500000Z"
    )


def test_sentry_breadcrumb_is_scrubbed_and_keeps_its_timestamp(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    before_breadcrumb = captured_options(
        monkeypatch, sentry_dsn=DSN, origin_secret=SECRET
    )["before_breadcrumb"]
    when = datetime.now(UTC)
    crumb = before_breadcrumb(
        {
            "type": "http",
            "category": "httplib",
            "timestamp": when,
            "message": f"lat=13.082712 with {SECRET}",
            "data": {
                "url": "https://api.open-meteo.com/v1/forecast",
                "http.query": "latitude=13.082712",
                "http.fragment": "x",
                "method": "GET",
            },
        },
        {},
    )
    assert crumb["timestamp"] is when
    assert crumb["data"] == {"method": "GET"}
    assert crumb["message"] == "lat=13.1 with [redacted]"


@respx.mock
def test_sentry_end_to_end_crash_sends_a_clean_event(transport: FakeTransport) -> None:
    respx.get(url__startswith="https://api.open-meteo.com").mock(
        side_effect=RuntimeError("boom at lat=13.082712 lon=80.270718")
    )
    app = create_app(Settings(sentry_dsn=DSN, origin_secret=SECRET))
    sentry = sentry_sdk.get_client()
    assert sentry.transport is transport
    assert sentry.options["data_collection"]["provided_by_user"] is True
    assert not sentry_sdk.scope.should_send_default_pii()
    logging.getLogger("atmos.test").info("looking up 13.082712,80.270718 for " + SECRET)
    with TestClient(app) as client:
        response = client.get(
            "/api/v1/weather?lat=13.082712&lon=80.270718",
            headers={"X-Origin-Secret": SECRET, "Cookie": "c=1"},
        )
    assert response.status_code == 500
    sentry_sdk.flush()
    events = transport.events()
    assert events, "the crash was not captured"
    for event in events:
        assert_clean(event)
        assert "request" not in event
    assert any("exception" in event for event in events)


def before_send_hook(monkeypatch: pytest.MonkeyPatch) -> Any:
    return captured_options(monkeypatch, sentry_dsn=DSN, origin_secret=SECRET)[
        "before_send"
    ]


def test_sentry_bare_float_coordinates_are_scrubbed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    event = before_send_hook(monkeypatch)(
        {
            "logentry": {
                "message": "lookup %s %s",
                "params": [13.082712, 80.270718],
                "formatted": "lookup 13.082712 80.270718",
            },
            "extra": {
                "point": [13.082712, 80.270718],
                "pair": (13.08, 80.27),
                "where": {"x": 13.082712, "y": 80.270718},
                "single": 13.082712,
                "count": 3,
                "platform": "python",
                "post_context": ["    return 1"],
            },
            "contexts": {"geo": {"where": [13.082712, 80.270718], "city": "x"}},
            "breadcrumbs": {
                "values": [{"data": {"pos": {"a": 13.082712, "b": 80.270718}}}]
            },
            "platform": "python",
        },
        {},
    )
    assert_clean(event)
    assert "params" not in event["logentry"]
    assert event["logentry"]["formatted"] == "lookup 13.1 80.3"
    assert event["extra"]["point"] == [13.1, 80.3]
    # a coordinate-like pair under a neutral key is rounded too
    assert event["extra"]["pair"] == [13.1, 80.3]
    assert event["extra"]["where"] == {"x": 13.1, "y": 80.3}
    assert event["extra"]["single"] == 13.1
    assert event["extra"]["count"] == 3
    assert event["contexts"]["geo"]["where"] == [13.1, 80.3]
    # not a number, under a location key: dropped rather than guessed at
    assert event["contexts"]["geo"]["city"] == "[redacted]"
    assert event["breadcrumbs"]["values"][0]["data"]["pos"] == {"a": 13.1, "b": 80.3}
    # "platform" contains "lat" but is not a location key
    assert event["platform"] == event["extra"]["platform"] == "python"
    # nor is "post_context", the source lines after a frame
    assert event["extra"]["post_context"] == ["    return 1"]


def test_sentry_sensitive_headers_are_dropped_at_any_depth(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sensitive = {
        "Authorization": "Bearer t0ken",
        "COOKIE": "c=1",
        "Set-Cookie": "c=1",
        "X-Origin-Secret": "x",
        "cf_connecting_ip": "203.0.113.9",
        "Proxy-Authorization": "Basic t0ken",
        "X-Api-Key": "t0ken",
    }
    event = before_send_hook(monkeypatch)(
        {
            "tags": sensitive | {"kept": "yes"},
            "extra": {"nested": [sensitive], "copy": SECRET},
            "contexts": {"proxy": sensitive},
            "breadcrumbs": {"values": [{"data": sensitive | {"method": "GET"}}]},
        },
        {},
    )
    assert_clean(event)
    assert "t0ken" not in json.dumps(event)
    assert event["tags"] == {"kept": "yes"}
    assert event["extra"] == {"nested": [{}], "copy": "[redacted]"}
    assert event["contexts"] == {"proxy": {}}
    assert event["breadcrumbs"]["values"][0]["data"] == {"method": "GET"}
