# Atmos Launch Preparation (Task 14) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Everything needed to deploy Atmos safely, built and proven locally: production-ready backend, container, a Cloudflare Pages proxy that keeps the origin secret and address out of the browser, load test, CI and documents. Nothing is published.

**Architecture:** Browser calls only its own site (`/api/...`). A Cloudflare Pages Function forwards three allow-listed GET paths to the backend, adding the origin secret and passing on the visitor's IP. The backend, in a container with one running copy, refuses requests without the secret.

**Tech Stack:** FastAPI (existing), Docker, Cloudflare Pages Functions (TypeScript), k6 (run through its Docker image), GitHub Actions, Sentry SDK (optional).

**Spec:** `PRPs/atmos-prp.md` Task 14 and `INITIAL.md` (L05, L07 to L13 in `CLAUDE.md`). Scope changes made with the owner: same-origin proxy, one backend copy, free `pages.dev` address, Cloudflare free-plan limits (below), cache-freshness fix, app-update fix, maintenance mode, optional Sentry.

## Global Constraints

- Owner approval needed for anything outside this machine: no account creation, no push, no deploy, no upload to any outside service. Docker image pulls from public registries for local testing are allowed.
- No secret in Git, images, logs, the frontend bundle or docs. Only `.env.example` with placeholders is tracked.
- Production refuses to start without `ORIGIN_SECRET` (already true). Upstream URL overrides are refused in production.
- Run uvicorn with `--no-proxy-headers` and without `FORWARDED_ALLOW_IPS`. Backend max instances = 1 (budgets are per process).
- Cloudflare free plan facts (read 2026-12-01): one rate-limit rule, counting period 10 s, zone-based, so unavailable on a `pages.dev` address; Pages Functions share 100,000 requests a day with Workers. Docs must say so.
- Precise coordinates never logged or sent to Sentry; Sentry must not capture request query strings, local variables, headers or cookies.
- Existing gates stay green: `ruff check backend/`, `mypy backend/app --ignore-missing-imports --config-file backend/pyproject.toml`, `pytest backend/tests -W error --cov=backend/app --cov-fail-under=80`; in `frontend/`: lint, type-check, `npm test -- --run`, `VITE_API_URL=https://api.example.com npm run build`, `npm run test:e2e`, `npm audit`. Commits end with the session's attribution line. Never push.

## Review Focus

1. A visitor sends their own `X-Origin-Secret`, `CF-Connecting-IP`, `Host`, `Cookie` or `Authorization` through the proxy: none reaches the backend except the ones the proxy sets itself (Task 3).
2. Path tricks (`/api/v1/weather/../../docs`, `%2e%2e`, double slashes, trailing slash, other methods) never reach a non-allow-listed backend path (Task 3).
3. Backend down, slow or returning HTML through the proxy: the browser gets a clean JSON error, never a stack trace or the backend address (Task 3).
4. A browser or CDN keeping an answer past its freshness: total age of served data never exceeds the TTL plus the stated stale window (Task 1).
5. Container started without a secret in production mode exits with a clear error and no secret is printed (Task 2).

## File Structure

| File | Responsibility |
|---|---|
| `backend/app/config.py`, `cache/headers.py`, `cache/base.py`, `routers/*`, `main.py`, `observability/sentry.py` (new) | Task 1 |
| `backend/Dockerfile`, `.dockerignore`, `docker-compose.yml`, `.env.example`, `scripts/smoke.sh` | Task 2 |
| `frontend/functions/api/[[path]].ts`, `frontend/public/_headers`, `frontend/src/lib/pwa.ts`, `frontend/e2e/csp.spec.ts` | Task 3 |
| `loadtest/mock_upstream.py`, `loadtest/k6-smoke.js`, `loadtest/README.md` | Task 4 |
| `.github/workflows/ci.yml`, `docs/{DEPLOY,SECURITY,RUNBOOK,ALERTS,LAYER-SCORECARD}.md`, `CLAUDE.md` env block | Task 5 |

---

### Task 1: Backend launch hardening

**Files:** `backend/app/config.py`, `cache/base.py`, `cache/memory.py`, `cache/headers.py`, `routers/weather.py`, `routers/places.py`, `main.py`, `services/openmeteo.py`, new `observability/sentry.py`, `requirements.txt`, tests under `backend/tests/`.

**Interfaces:**
- `CacheEntry` gains `fresh_for_s: int` (seconds of freshness left, 0 when stale); `MemoryCache.get` fills it.
- `set_cache_control(response, fresh_for_s: int, stale: bool) -> None`: fresh: `public, max-age=<fresh_for_s>, stale-while-revalidate=<min(60, fresh_for_s)>`; stale: `public, max-age=60`. Routers pass remaining freshness, not the TTL; an answer just fetched passes its full TTL.
- Settings: `maintenance_mode: bool = False`; `sentry_dsn: str | None = None` (empty is None; `repr=False`); `upstream_forecast_url`, `upstream_air_quality_url`, `upstream_search_url: str | None = None`, each rejected with a `ValueError` when `app_env == "production"`; `OpenMeteoClient` takes the three URLs from settings, defaulting to the current constants.
- Maintenance: when `maintenance_mode` is true every `/api/` request returns 503 `{"error":"maintenance","retry_after":300}` with `Retry-After`, `no-store`, and security headers; `/health` stays 200; `/ready` returns 503.
- `init_sentry(settings) -> None`: no-op without a DSN; otherwise `send_default_pii=False`, `include_local_variables=False`, no request bodies, a `before_send` and `before_breadcrumb` that drop request URLs, query strings, headers and cookies and run `redact_coords` over every string; traces sample rate 0.

- [ ] **Step 1: Failing tests.** `fresh_entry_reports_remaining_freshness`, `header_uses_remaining_freshness_not_ttl` (an entry 1,000 s into an 1,800 s TTL gives `max-age=800`), `header_stale_is_60`, `swr_never_exceeds_60`, `total_age_never_exceeds_ttl_plus_60` (property-style over several ages), `maintenance_blocks_api_but_not_health`, `maintenance_ready_is_503`, `upstream_url_override_rejected_in_production`, `upstream_override_used_in_development` (respx sees the override host), `sentry_event_has_no_coordinates_query_headers_or_locals` (feed an event with `lat=13.082712` in url, query, breadcrumb and an exception message), `sentry_off_without_dsn`.
- [ ] **Step 2:** Run `pytest backend/tests -W error -q`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement. Pin `sentry-sdk` (one release at least two weeks old) in `requirements.txt`.
- [ ] **Step 4:** All backend gates pass. Existing Cache-Control tests are updated for the new rule, not loosened.
- [ ] **Step 5:** Commit `feat(api): launch hardening: freshness headers, maintenance mode, Sentry`.

### Task 2: Container, compose and environment file

**Files:** `backend/Dockerfile`, `.dockerignore`, `docker-compose.yml`, `.env.example`, `scripts/smoke.sh`.

**Interfaces:** Image serves `uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --no-proxy-headers`; runs as a non-root user; `HEALTHCHECK` on `/health`; `PYTHON` 3.12 slim base; image holds `requirements.txt` packages and `app/` only (no tests, `.venv`, `.env`, caches). Compose services: `api` (reads `.env`, port 8080, `restart: unless-stopped`, one replica). `.env.example` lists only variables the code reads (`APP_ENV`, `ORIGIN_SECRET`, `ALLOWED_ORIGINS`, limits, `SENTRY_DSN`, `MAINTENANCE_MODE`, `PORT`) plus the frontend `VITE_API_URL`, all placeholders. `scripts/smoke.sh <image-url>`: checks `/health` 200, `/ready` 200, `/api/v1/weather?lat=1&lon=1` without a secret 403, docs 404 in production.

- [ ] **Step 1: Failing check.** Write `scripts/smoke.sh`; run it before an image exists. Expected: FAIL.
- [ ] **Step 2:** Write the files. `docker compose build` must pass.
- [ ] **Step 3:** Start the container with `APP_ENV=production` and a throw-away secret from the shell (not a file); `scripts/smoke.sh` passes. Start it with production and no secret: exits non-zero with the clear message and the output contains no secret. Inspect the image: runs as non-root, `docker history` and the file listing show no `.env`, tests or venv, and the image is under a size the report states.
- [ ] **Step 4:** `.env.example` has no real value; `git grep` for the throw-away secret finds nothing.
- [ ] **Step 5:** Commit `feat(deploy): container, compose and env example`.

### Task 3: Same-origin proxy, headers and update fix

**Files:** `frontend/functions/api/[[path]].ts`, `frontend/functions/api/__tests__/proxy.test.ts`, `frontend/public/_headers`, `frontend/e2e/csp.spec.ts`, `frontend/src/lib/pwa.ts` and its test, `frontend/tsconfig.json` (include `functions`), `frontend/.env.example`.

**Interfaces:**
- `onRequest(context: { request: Request; env: { ORIGIN_URL: string; ORIGIN_SECRET: string } }): Promise<Response>`.
- Allowed: method `GET` (and `HEAD`), path exactly `/api/v1/weather`, `/api/v1/air-quality` or `/api/v1/places/search`, after URL parsing and decoding, no trailing slash. Anything else: 404 for paths, 405 for methods, JSON `{"error": ...}`.
- Forwarded request is built fresh: URL = `ORIGIN_URL` + path + the original query string; headers only `Accept`, `Accept-Language` and `User-Agent` from the visitor, plus `X-Origin-Secret` (ours, always overwriting) and `CF-Connecting-IP` copied from the incoming request's own `CF-Connecting-IP` (omitted if absent). Timeout 8 s. No cookies, authorization or visitor-supplied secret/IP headers pass.
- Response: status, body and only `Content-Type`, `Cache-Control`, `Retry-After` pass back, plus `X-Content-Type-Options: nosniff`. Network failure, timeout, a non-JSON body on a 2xx: 502 `{"error":"upstream_unavailable"}` with `no-store` and no backend address anywhere. Missing `ORIGIN_URL` or `ORIGIN_SECRET`: 500 `{"error":"not_configured"}`. Nothing is logged.
- `_headers`: for all paths `Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self'; font-src 'self'; connect-src 'self' https://api.bigdatacloud.net; worker-src 'self'; manifest-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'none'` (adjust only if the e2e below proves the app needs more, and say exactly what and why), `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `Permissions-Policy: geolocation=(self), camera=(), microphone=()`; `/assets/*` long immutable cache; `/index.html`, `/sw.js`, `/manifest.webmanifest` no-cache; `/art/*` cache one day.
- `keepFresh` fix: track `controlled` as a mutable value (`if (controlled) updated = true; controlled = true;` in the controller-change handler) so a page open since first install still reloads on later updates.

- [ ] **Step 1: Failing tests** (Vitest for the function with a fake `fetch`): `forwards_only_allowlisted_paths`; `path_tricks_are_404` (`/api/v1/weather/`, `/api/v1/weather/../docs`, `/api/v1/%2e%2e/docs`, `//api/v1/weather`, `/api/v1/weatherx`, `/api/v1/places`); `non_get_is_405`; `visitor_secret_and_ip_headers_never_pass` (also `Cookie`, `Authorization`, `Host`, `X-Forwarded-For`); `our_secret_always_wins`; `cf_connecting_ip_is_forwarded`; `query_is_forwarded_unchanged`; `backend_html_or_timeout_is_502_json`; `backend_address_never_in_any_response`; `missing_env_is_500`; `only_allowed_response_headers_pass`. Plus `keepFresh`: `page_open_since_first_install_reloads_on_later_update`. Plus e2e `csp.spec.ts`: serve the production build with the `_headers` CSP applied (by routing the document and asset responses), exercise the home screen, search, settings, pause, art video test clip, and fail on any `securitypolicyviolation` event or CSP console error.
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Implement. If CSP breaks the app (for example inline styles from motion libraries), fix the code where practical, otherwise relax the narrowest directive and document it.
- [ ] **Step 4:** All frontend gates pass, including type-check of `functions/`. `git grep` shows no secret and no backend address in `frontend/`.
- [ ] **Step 5:** Commit `feat(web): same-origin API proxy, security headers, update fix`.

### Task 4: Load test

**Files:** `loadtest/mock_upstream.py`, `loadtest/k6-smoke.js`, `loadtest/README.md`, `docker-compose.yml` (profile `loadtest`).

**Interfaces:** `mock_upstream.py` (standard library only) serves the three Open-Meteo shapes from `backend/tests/fixtures`, counts calls at `GET /__count`, resets at `POST /__reset`, and fails with 500 while `/__mode?fail=1`. The `loadtest` compose profile runs the API in development mode with the three override URLs pointing at it, `ORIGIN_SECRET` set to a throw-away value from the shell, and generous nothing else: limits stay at their real values. k6 runs from its Docker image.

k6 scenarios: (a) `normal`: many virtual users over a small set of rounded locations; thresholds `http_req_failed < 1%` where 429 counts as expected for scenario (b) only, `http_req_duration p(95) < 500ms`, cache hit ratio above 90% computed as `1 - upstream calls / requests`. (b) `one_ip_abuse`: one simulated IP (a `CF-Connecting-IP` header with the secret) sends over 100 requests a minute and must see 429 with `Retry-After`; (c) `other_ip_unaffected`: a second simulated IP at the same time gets only 200s; (d) `upstream_down`: after `/__mode?fail=1`, requests to warm cells return 200 with `stale: true` and requests to cold cells return 503 `busy` JSON, never a 500.

- [ ] **Step 1:** Write the script and mock; run the script before the mock exists. Expected: FAIL.
- [ ] **Step 2:** Run the full suite with `docker compose --profile loadtest up` and the k6 image. All thresholds pass; paste the summary.
- [ ] **Step 3:** Capacity note in `loadtest/README.md`: measured requests per second on this machine, hit ratio, how many upstream calls the run used, and the daily-budget estimate from the weighted cost. Mark it a local measurement, not a production figure.
- [ ] **Step 4:** Stop and remove all containers and networks the test created.
- [ ] **Step 5:** Commit `test(load): mock upstream and k6 scenarios`.

### Task 5: CI, documents and scorecard

**Files:** `.github/workflows/ci.yml`, `docs/DEPLOY.md`, `docs/SECURITY.md`, `docs/RUNBOOK.md`, `docs/ALERTS.md`, `docs/LAYER-SCORECARD.md`, `CLAUDE.md` (environment block and validation block), `README.md`.

- `ci.yml` jobs on pull request and push: **backend** (Python 3.12, `pip install -r backend/requirements-dev.txt`, ruff, mypy with `--config-file backend/pyproject.toml`, pytest with the coverage gate), **frontend** (Node 24, `npm ci`, lint, type-check, test, build with a dummy `VITE_API_URL`, Playwright e2e using the runner's browser: adapt `playwright.config.ts` so the `msedge` channel is used locally and the installed or downloaded Chromium in CI, without weakening any test), `npm audit --audit-level=high`, **container** (`docker compose build`, `scripts/smoke.sh`), **secrets** (a script that fails on likely secrets in tracked files, with the test-fixture values allow-listed). Actions pinned to a full version tag, official `actions/*` only, least-privilege `permissions`, no secrets used. Validate syntax with the `actionlint` Docker image.
- `DEPLOY.md`: step by step for the owner: Cloudflare Pages (build command, root `frontend`, output `dist`, build variable `VITE_API_URL=/`, Function secrets `ORIGIN_URL` and `ORIGIN_SECRET`), Google Cloud Run (or another container host, verified at the time: billing account may be required; `--max-instances=1`, port, env vars, no `FORWARDED_ALLOW_IPS`, `--no-proxy-headers`, request-log handling because platform logs record full URLs), generating the origin secret, free `pages.dev` address and the cost of changing address later (saved places and the installed app are tied to it), what the free Cloudflare plan cannot do (the 60-per-minute edge rule: one rule, 10-second period, zone needed; use the app limiter, optionally one rule of about 30 requests per 10 s per IP once a domain is added), the 100,000-a-day Function limit and what happens beyond it (not confirmed: say so), upgrade paths.
- `SECURITY.md`: threat summary and every control with where it lives; known limits (per-process budgets, Sentry setup, platform logs). `RUNBOOK.md`: redeploy from Git, maintenance mode, rotate the origin secret (both sides, order), budget exhausted, upstream down, rollback, who to contact fields blank for the owner. `ALERTS.md`: what to watch (uptime monitor on `/ready` through the proxy, Sentry, 429 and 503 rates) and suggested thresholds. `LAYER-SCORECARD.md`: L01 to L13, N/A for L03, L04, L06, each PASS or PARTIAL with evidence (test names, files) and every manual step left to the owner. `README.md`: what it is, how to run locally (the commands the owner already used), how to run the checks.
- Self-contained facts must be checked, not assumed: read the current official docs for each Cloudflare and Cloud Run statement made in `DEPLOY.md`, and mark anything unread "not confirmed".

- [ ] **Step 1:** Write `ci.yml`; run `actionlint`; run each job's commands locally where possible; list what could not be run (needs GitHub).
- [ ] **Step 2:** Write the documents. Check: every command in them was run or is marked unrun.
- [ ] **Step 3:** `git grep -ni lottie` and `git grep` for likely secrets in tracked files find nothing new; all gates pass.
- [ ] **Step 4:** Commit `chore: CI, deploy docs and scorecard`.

**Final gate:** all gates, k6 summary, secret scan, then the whole-branch review.
