# Security

Atmos has no accounts, no database and no stored user data. The things worth protecting are:
1. the origin secret and the backend's address,
2. the shared Open-Meteo allowance (one abuser could use it up for everyone),
3. visitors' locations (never stored or logged precisely),
4. the site itself (no script injection, no clickjacking).

## Threats and the controls against them

| Threat | Control | Where it lives | Proof |
|---|---|---|---|
| Someone calls the backend directly and skips the limits | Origin lock: every path except `/health` needs `X-Origin-Secret` (constant-time compare, exactly one header); production refuses to start without a secret | `backend/app/security/origin.py`, `backend/app/main.py` | `backend/tests/test_security.py` (`test_request_without_secret_is_403_when_configured`, `test_only_exact_health_path_is_exempt`, `test_startup_fails_when_production_has_no_secret`); `scripts/smoke.sh` |
| The secret or backend address leaks to the browser | Same-origin proxy: the browser calls `/api/...` on its own site; the Function adds the secret and keeps the address | `frontend/functions/api/[[path]].ts` | `frontend/tests/proxy.test.ts` (`backend_address_never_in_any_response`, `our_secret_always_wins`) |
| A visitor reaches other backend paths through the proxy (`../docs`, `%2e%2e`, `//`, trailing `/`, other methods) | Exact allow-list of 3 GET/HEAD paths after URL parsing; 404/405 for anything else | same Function | `proxy.test.ts` (`path_tricks_are_404`, `non_get_is_405`) |
| A visitor sends their own secret, IP, cookie, `Host` or `Authorization` header | The Function builds a fresh header set: only `Accept`, `Accept-Language`, `User-Agent`, plus its own secret and the `CF-Connecting-IP` from Cloudflare | same Function | `proxy.test.ts` (`visitor_secret_and_ip_headers_never_pass`) |
| A faked IP header dodges the rate limit | `CF-Connecting-IP` is believed only on requests with the correct secret; `X-Forwarded-For` is never read; uvicorn runs with `--no-proxy-headers`; IPv6 is limited per /64 | `origin.py` (`client_ip`), `backend/Dockerfile` | `test_spoofed_cf_header_ignored_without_secret`, `test_client_ip_ignores_forwarding_headers`, `test_duplicate_cf_headers_are_ignored` |
| One person floods the API or burns the Open-Meteo allowance | Per IP: 60 requests/min, 20 searches/min, 30 new map cells/hour. Global: stop fetching at 80% of 10,000 calls/day (also 600/min and 5,000/hour windows); search has its own 1,000/day share; 20 s pause after an upstream outage; cache serves everyone | `backend/app/limits/`, `backend/app/services/openmeteo.py`, `backend/app/services/weather_service.py` | `backend/tests/test_limits.py`, `test_weather_api.py` (`test_rate_limit_returns_429_with_retry_after`, `test_distinct_cells_limit_covers_weather_and_air_quality`, `test_search_budget_limits_only_search`); load test `loadtest/k6-smoke.js` (`one_ip_abuse`, `other_ip_unaffected`) |
| Oversized or malformed input | Coordinates range-checked, units and search length validated, query string max 1,024 bytes (414), body max 1,024 bytes (413) | `backend/app/routers/`, `backend/app/security/size.py` | `test_invalid_lat_lon_422`, `test_oversized_query_string_is_414`, `test_request_body_cap` |
| Error pages leak internals | Unhandled errors give a generic JSON 500; the proxy turns HTML, redirects and timeouts into `502 {"error":"upstream_unavailable"}`; API docs are off in production | `backend/app/exceptions.py`, the Function, `main.py` | `test_unhandled_error_is_generic_500_and_leaks_nothing`, `test_docs_are_disabled_in_production`, `proxy.test.ts` (`backend_html_or_timeout_is_502_json`) |
| Script injection, clickjacking, data sent to other sites | Site CSP (`script-src 'self'`, `style-src 'self'`, `frame-ancestors 'none'`, `connect-src 'self' https://api.bigdatacloud.net`), `Referrer-Policy: no-referrer`, `nosniff`, `Permissions-Policy`; the API sends its own strict CSP and HSTS | `frontend/public/_headers`, `backend/app/security/headers.py` | `frontend/e2e/csp.spec.ts`, `test_security_headers_present` |
| Cross-site use of the API from other sites | CORS allows only the listed origins, GET only, no credentials; `*` is refused at start-up | `backend/app/config.py`, `main.py` | `test_cors_rejects_unknown_origin`, `test_wildcard_cors_origin_is_rejected` |
| Precise locations in logs or error reports | Coordinates rounded to 0.1° (about 11 km) before the cache, logs and Sentry; Sentry drops URLs, query strings, headers, cookies and local variables and blanks the secret | `backend/app/observability/logging.py`, `backend/app/observability/sentry.py` | `test_logs_never_contain_precise_coordinates`, `test_sentry_event_has_no_coordinates_query_headers_or_locals`, `test_only_rounded_coordinates_reach_the_service` |
| Secrets committed to Git or baked into the image | `.gitignore` and `.dockerignore` exclude `.env*` (except `.env.example`); the image holds only `backend/app` and its packages; CI secret scan | `.gitignore`, `.dockerignore`, `scripts/scan_secrets.py`, `.github/workflows/ci.yml` (`secrets` job) | `scripts/test_scan_secrets.py` |
| A broken or vulnerable dependency | Python packages pinned in `backend/requirements.txt`; `npm ci` from the lock file; `npm audit --audit-level=high` in CI; base image pinned by digest; CI actions are official `actions/*` pinned to a full version tag | `backend/`, `frontend/package-lock.json`, `backend/Dockerfile`, `ci.yml` | CI `frontend` job |
| Container break-out | Non-root user (uid 10001). Compose adds a read-only filesystem, all capabilities dropped and `no-new-privileges`, but **a host such as Cloud Run does not use the compose file**, so those three extras apply only where you run compose | `backend/Dockerfile`, `docker-compose.yml` | Task 2 image inspection (local) |

## Known limits and open items

Nothing here is hidden. Each is a decision for the owner or a check to do after deploying.

**Deployment**
- **Visitor IP through the proxy is unconfirmed.** If Cloudflare replaces `CF-Connecting-IP` on Function requests, every visitor would share one rate limit. Check it right after deploying (`docs/DEPLOY.md` step 6.5).
- **One backend copy only.** Limits, caches and budgets are per process. A restart or a cold start resets them, and Cloud Run may briefly run a second copy during spikes. So the daily budget is an estimate, not a guarantee.
- **Platform request logs record full URLs and client IPs.** A direct caller could put precise coordinates in them. Exclude them (`docs/DEPLOY.md`, "Platform request logs").
- **Cloudflare free plan:** no edge rate limit on a `pages.dev` address (probably), and a shared 100,000 Function requests a day. Behaviour past that limit is not confirmed.
- **Secret rotation causes a short outage** (`docs/RUNBOOK.md`), because the backend accepts exactly one secret at a time.
- **Rotating IPs** (many addresses, for example IPv6 /64 blocks) can still spend the daily Open-Meteo budget, and a single abuser can use up the 1,000-a-day search share for everyone. The cache and the stale fallback soften this. Nothing stops it fully on the free plan.

**Code (small, accepted for now)**
- The backend's own JSON error bodies (403, 429, 503 and others) pass through the proxy unchanged. They contain only error codes, but they are not rewritten.
- The proxy reads the backend's whole answer with no size cap. The backend is ours, so the risk is low.
- Some proxy behaviour comes from the Workers runtime and was not confirmed in the docs: whether `/api` alone matches `[[path]]`, and support for `AbortSignal.timeout` and `redirect: 'manual'`.
- Indirect Python packages are not pinned. Only the ones listed in `requirements.txt` are.
- CI actions are pinned to version tags, not commit hashes. A tag can be moved by its owner. These are GitHub's own `actions/*`, so this is accepted.
- **Sentry is optional and backend-only.** With `SENTRY_DSN` set, crash reports go to Sentry after scrubbing. Frontend Sentry is deliberately not included: it would need a public DSN in the bundle and could send page URLs.
- The device location is sent unrounded to BigDataCloud, only to name the place for "use my location". This is stated in the app's credits.

**Repository**
- The `.venv` folder (1,031 files, no known secret) is in the second commit, `9f646fc`, and was removed in the third. Removing it from history rewrites that commit and changes the ID of every later one. Decide **before the first push** (`docs/DEPLOY.md` section 1).
- Every commit records the author's personal email address, which becomes public after a push to a public repository. Same decision, same section.
- Commit trailers: most say `Claude Sonnet 5.5`, 2 say `Claude Opus 5.5`, the first 2 have none.
- CI has never run on GitHub. Its commands were run locally.
- **What the secret scan misses** (`scripts/scan_secrets.py`; it scans current tracked files, not history):
  - base64-encoded secrets and other random blobs that are not hex;
  - Google OAuth client secrets (`GOCSPX-...`);
  - passwords inside URLs (`https://user:password@host`);
  - files in UTF-16 or other encodings that contain zero bytes, which it skips as binary;
  - any secret held in a variable whose name does not say secret, token, password, key or DSN.

  It is a safety net, not a guarantee: still never paste a secret into a file.

**Product and legal**
- Open-Meteo's free tier is for non-commercial use only.
- The exact air-quality attribution wording (CAMS data, via Open-Meteo) is not confirmed.
- The painted artwork has not been made or approved. The app shows its own drawn placeholders (`docs/art/PROMPTS.md`, `docs/ASSETS.md`).
- Not tested on real devices, Safari, Firefox or with screen readers. Battery saver cannot be detected by browsers, so it is not supported.

## Reporting a problem

Contact: ________________ (owner to fill in)
