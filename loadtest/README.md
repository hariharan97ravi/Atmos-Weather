# Load test

Local only. Nothing here touches Open-Meteo: the API talks to `mock_upstream.py`, which serves the
test fixtures for any location and counts the calls it gets.

| Piece | What it is |
|---|---|
| `mock_upstream.py` | Standard-library stand-in for the forecast, air-quality and search APIs. `GET /__count` gives call counts, `POST /__reset` zeroes them and turns failures off, `GET /__mode?fail=1` makes every upstream call answer 500 (`fail=0` undoes it). `MOCK_LATENCY_MS` adds a delay to each call (compose sets 50). |
| `k6-smoke.js` | The scenarios and thresholds below. |
| compose profile `loadtest` | `mock-upstream`, `api-loadtest`, `api-loadtest-stale` and `k6`. |

Both API services run the normal `atmos-api:local` image with `APP_ENV=development` (the upstream
URL overrides are refused in production), an origin secret, and **every limit at its real
default**. The one difference: `api-loadtest-stale` sets `FORECAST_TTL_S=5` so stale data appears
within seconds; only the `upstream_down` scenario uses it. Ports are on loopback only: API 18090,
mock 18091, stale API 18092. The mock's `/__reset` and `/__mode` have no authentication: anyone who
can reach the port can zero the counts or make the "upstream" fail, so keep it on loopback and
never run it anywhere shared.

The secret is needed because the API only believes `CF-Connecting-IP` on requests that carry it,
and the test simulates many visitors with that header. Use a throw-away value, never the real one.

## Run

```bash
export LOADTEST_ORIGIN_SECRET=$(openssl rand -hex 32)   # throw-away; keep it out of files
docker compose --profile loadtest build api-loadtest
# Name the services: a bare `--profile loadtest up` also starts `api` on port 8080.
docker compose --profile loadtest up -d mock-upstream api-loadtest api-loadtest-stale
docker compose --profile loadtest run --rm k6   # waits until all three are healthy; ~1.5 min
docker compose --profile loadtest rm -sf mock-upstream api-loadtest api-loadtest-stale
```

k6 exits non-zero when a threshold fails. `NORMAL_RATE=200` (iterations per second, two requests
each, default 50) raises the load of the `normal` scenario.

Repeat runs: each run picks a random `10.x` network for its simulated IPs and random grid cells,
so limiter and cache state from an earlier run rarely matters. To be certain, recreate the API
containers between runs (`up -d --force-recreate ...`). The upstream budget also lives in the API
process, so many runs in one day on the same containers use it up.

`run k6` waits for the healthchecks (mock `/__count`, API `/health`) and starts any of the three
that are not running, so it also works on a cold start right after `up -d`. If the mock still cannot
be reached, `setup()` stops with `mock upstream not reachable`; if the API does not enforce the
secret (empty `LOADTEST_ORIGIN_SECRET`), it stops before any load is sent.

## Scenarios

Run together, in this order (seconds from start):

| Scenario | When | What must hold |
|---|---|---|
| `normal` | 0-60 | 50 iterations/s, each a weather and an air-quality request for one of 8 cells (a precise point inside each 0.1° cell), spread over 2000 simulated IPs, so each IP stays far below 60 requests a minute and 30 cells an hour. Checks 200. |
| `one_ip_abuse` | 0-75 | One IP sends 150 requests a minute for longer than one window. It must get 429 with a `Retry-After` of at least 1. |
| `other_ip_unaffected` | 0-75 | A second IP (same secret) at 30 a minute gets only 200s while the first is limited. |
| `hit_ratio` | 63 | Reads the mock's count. Hit ratio = 1 - upstream calls / `normal` requests that got an answer (k6's own count). An unreadable `/__count`, or fewer upstream calls than cells (the API was not using the mock), fails the run. |
| `distinct_cells` | 65 | One IP asks for 30 new cells (200), a 31st (429 with `Retry-After`), then a repeat cell (200). |
| `upstream_down` | 80 | On the stale API: warm 3 cells, wait out the 5 s TTL, switch the mock to failing. Warm cells give 200 with `stale: true`; 3 cold cells give 503 `{"error":"busy","retry_after":n}` with `Retry-After`. Never a 500. |

Thresholds: `http_req_failed` < 1% (429 counts as expected only in `one_ip_abuse` and for the one
deliberate over-limit request of `distinct_cells`; 503 only for the cold cells of `upstream_down`),
`http_req_duration` p(95) < 500 ms, hit ratio > 0.9, at least 8 upstream calls (one per cell), no
dropped `normal` iterations, every check passes in every scenario except `normal` (> 99%), and over
100 requests from the abusive IP. The `cache_hit_ratio` metric is a k6 Rate of N / (N + U) for N
answered requests and U upstream calls, because script code cannot read a counter back; its
threshold `rate > 0.9091` is exactly "1 - U/N > 0.9". A failing abuse, other-IP or hit-ratio
threshold aborts the run early.

## Capacity note (local measurement, not a production figure)

Measured 2026-12-02 on the developer's Windows 11 laptop under Docker Desktop, with k6, the mock
(50 ms latency) and one API container (one uvicorn process) all on the same machine. Production
runs on different hardware with Cloudflare in front, so treat these as orders of magnitude.

| `NORMAL_RATE` | Offered | Achieved in `normal` | p(95), all requests | Result |
|---|---|---|---|---|
| 50 (default) | 100 req/s | 100 req/s (6,000 in 60 s) | 3.6 ms | all thresholds pass |
| 200 | 400 req/s | about 399 req/s (35 iterations dropped) | 67 ms | dropped-iteration threshold fails |
| 400 | 800 req/s | about 716 req/s (2,517 iterations dropped) | 514 ms | saturated: latency and drops fail |

So one process serves roughly 400 cached requests a second comfortably and saturates near 700.

Cache: in the default run the 6,000 `normal` requests caused 16 upstream calls (8 forecast, 8 air
quality: one per cell and endpoint), a hit ratio of 99.7%. The higher-rate runs also made 16 calls.

Budget: a forecast fetch costs about 3.57 weighted calls and an air-quality fetch 1, so one cell
costs about 4.57 per 30-minute TTL (another 3.57 if someone also asks for imperial units). The
daily soft limit of 8,000 therefore covers about 1,750 cell refreshes a day: about 36 cells kept
warm around the clock (48 refreshes each), or many more cells that are visited only now and then.
Request volume barely matters while visitors share cells; the number of distinct cells per
30 minutes is what spends the budget. Past the soft limit the API serves stale data or 503 `busy`.
