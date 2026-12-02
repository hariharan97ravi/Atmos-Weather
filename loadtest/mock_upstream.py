"""Stand-in for the three Open-Meteo APIs, for local load tests only.

Standard library only. Serves the test fixtures for any latitude/longitude, with
times moved to today so that the API sees current data.

    GET  /v1/forecast, /v1/air-quality, /v1/search   Open-Meteo shapes
    GET  /__count            {"total": n, "forecast": n, "air_quality": n, "search": n}
    POST /__reset            counts to 0, failure mode off
    GET  /__mode?fail=1|0    while on, every upstream path answers 500

Env: MOCK_PORT (default 8099), MOCK_LATENCY_MS (default 0), MOCK_FIXTURES
(default ../backend/tests/fixtures next to this file).
"""

import copy
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

DAY_S = 86400
FIXTURES = Path(
    os.environ.get(
        "MOCK_FIXTURES", Path(__file__).parent.parent / "backend/tests/fixtures"
    )
)
LATENCY_S = int(os.environ.get("MOCK_LATENCY_MS", "0")) / 1000
PORT = int(os.environ.get("MOCK_PORT", "8099"))

_FORECAST = json.loads((FIXTURES / "forecast.json").read_text(encoding="utf-8"))
_AIR = json.loads((FIXTURES / "air_quality.json").read_text(encoding="utf-8"))
ROUTES = {
    "/v1/forecast": "forecast",
    "/v1/air-quality": "air_quality",
    "/v1/search": "search",
}

_lock = threading.Lock()
_counts = dict.fromkeys(ROUTES.values(), 0)
_fail = False


def _shift(value: object, delta: int) -> object:
    if isinstance(value, list):
        return [v + delta if isinstance(v, int) else v for v in value]
    return value + delta if isinstance(value, int) else value


def forecast(lat: float, lon: float, now: float) -> dict[str, object]:
    """The fixture, moved by whole days so its first day is today (fixture zone)."""
    raw = copy.deepcopy(_FORECAST)
    delta = int((now - raw["daily"]["time"][0]) // DAY_S) * DAY_S
    raw["current"]["time"] = _shift(raw["current"]["time"], delta)
    raw["hourly"]["time"] = _shift(raw["hourly"]["time"], delta)
    for key in ("time", "sunrise", "sunset"):
        raw["daily"][key] = _shift(raw["daily"][key], delta)
    return raw | {"latitude": lat, "longitude": lon}


def air_quality(lat: float, lon: float, now: float) -> dict[str, object]:
    raw = copy.deepcopy(_AIR)
    raw["current"]["time"] = int(now // 3600 * 3600)
    return raw | {"latitude": lat, "longitude": lon}


def search(name: str) -> dict[str, object]:
    return {
        "results": [
            {
                "name": name.title(),
                "latitude": 12.97,
                "longitude": 77.59,
                "country": "Mockland",
                "admin1": "Test Region",
            }
        ]
    }


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def _send(self, status: int, body: object) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        global _fail
        url = urlsplit(self.path)
        query = {k: v[0] for k, v in parse_qs(url.query).items()}
        if url.path == "/__count":
            with _lock:
                counts = dict(_counts)
            self._send(200, counts | {"total": sum(counts.values())})
            return
        if url.path == "/__mode":
            if query.get("fail") not in ("0", "1"):
                self._send(400, {"error": "use ?fail=1 or ?fail=0"})
                return
            with _lock:
                _fail = query["fail"] == "1"
            self._send(200, {"fail": _fail})
            return
        kind = ROUTES.get(url.path)
        if kind is None:
            self._send(404, {"error": True, "reason": "not found"})
            return
        with _lock:
            _counts[kind] += 1
            failing = _fail
        if LATENCY_S:
            time.sleep(LATENCY_S)
        if failing:
            self._send(500, {"error": True, "reason": "mock failure mode"})
            return
        try:
            if kind == "search":
                self._send(200, search(query["name"]))
                return
            lat, lon = float(query["latitude"]), float(query["longitude"])
        except (KeyError, ValueError):
            self._send(400, {"error": True, "reason": "bad parameters"})
            return
        build = forecast if kind == "forecast" else air_quality
        self._send(200, build(lat, lon, time.time()))

    def do_POST(self) -> None:
        global _fail
        if urlsplit(self.path).path != "/__reset":
            self._send(404, {"error": True, "reason": "not found"})
            return
        with _lock:
            for kind in _counts:
                _counts[kind] = 0
            _fail = False
        self._send(200, {"reset": True})

    def log_message(self, format: str, *args: object) -> None:
        pass  # one line per call would flood the output; /__count has the numbers


def _self_check() -> None:
    now = time.time()
    body = forecast(1.0, 2.0, now)
    first_day = body["daily"]["time"][0]  # type: ignore[index]
    assert 0 <= now - first_day < DAY_S, "forecast not moved to today"
    assert body["latitude"] == 1.0
    assert search("pune")["results"][0]["name"] == "Pune"  # type: ignore[index]


if __name__ == "__main__":
    _self_check()
    server = ThreadingHTTPServer(("0.0.0.0", PORT), Handler)
    sys.stderr.write(f"mock upstream on :{PORT}, latency {LATENCY_S * 1000:.0f} ms\n")
    server.serve_forever()
