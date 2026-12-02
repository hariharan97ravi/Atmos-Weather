# Layer scorecard

Scored on 2026-12-02 at the end of launch preparation, against the 13 layers in `CLAUDE.md`.

- **PASS** means built, tested, and nothing left unverified.
- **PARTIAL** means built and tested locally, but something still needs real infrastructure, a real device or an owner decision.
- **N/A** means the layer does not apply to v1.

Nothing is deployed, so no layer that depends on hosting can pass yet.

Local results on 2026-12-02:
- Backend: ruff clean, mypy clean, 356 tests passed with warnings as errors, 99.6% coverage.
- Frontend: lint and type-check clean, 323 unit tests passed, build passed, `npm audit` found 0 vulnerabilities.
- e2e: **10 of 41 failed** on the installed Edge, all in the Sun tile fit check. **13 of 41 failed** on Playwright's Linux Chromium: the same Sun tile check plus one video timing test. The Edge failures also happen on the unchanged previous commit. See L01 and L07.
- Container: `docker compose build` passed, and `bash scripts/smoke.sh` passed against the production-mode container.
- Load test: all thresholds passed (`loadtest/README.md`).

| Layer | Score | Evidence | Left for the owner |
|---|---|---|---|
| L01 Frontend | PARTIAL | 323 unit tests (`frontend/src/**/__tests__`). e2e in `frontend/e2e/`: responsive (`no_horizontal_scroll_at_360_768_1280_and_fold_sizes`, `offline_shows_last_forecast`, `denied_location_opens_search_and_search_works`), CSP (`app_runs_under_the_shipped_csp`), art, pause, theme. PWA update fix (`page_open_since_first_install_reloads_on_later_update`). Reduced motion and tiers (`tier.test.ts`, `motion.test.ts`). | **Fix the failing fit tests.** The Sun tile overflows its box by 4 to 11 pixels at every tested size. It fails the same way in Edge and in Linux Chromium, and on the unchanged previous commit. The same tests passed earlier, so the failure probably depends on the time of day the tests run (the sun dot's position at about 08:00 Paris time). That is not proven. A visitor would see it as a clipped Sun tile at certain hours. Linux Chromium also failed `video_plays_after_poster` in both runs: the video's fade-in had reached only 0.42 opacity when the 5 s wait ran out. The cause is not known; slow software rendering in the container is a guess. Not yet tested on real phones, tablets, foldables, Safari, Firefox or screen readers. 60/30 fps never measured on a device. Gyroscope never tried on a real iPhone or Android. Painted art not made or approved (placeholders shown; `docs/art/PROMPTS.md`, `docs/ASSETS.md`). Battery saver not detectable. Air-quality (CAMS) attribution wording not confirmed. |
| L02 API | PARTIAL | `backend/tests/test_weather_api.py`, `test_normalize.py`, `test_openmeteo.py` (validation, normalising, weighted cost, stale fallback, 503 busy). The local smoke test got a real 200 answer from Open-Meteo through the container. | Acceptance check never done: compare 5 cities with a reference weather provider. |
| L03 Database | N/A | No database in v1. Places and settings stay on the device. | — |
| L04 Auth | N/A | Anonymous public app. | — |
| L05 Hosting | PARTIAL | `backend/Dockerfile` (pinned base image, non-root, `--no-proxy-headers`, `/health` healthcheck), `docker-compose.yml`, `.env.example`, `scripts/smoke.sh` (passes locally; `scripts/test_smoke.py`), Pages Function and `_headers`. | Everything in `docs/DEPLOY.md`: accounts, billing, Pages project, backend host with max 1 copy, secrets, request-log exclusion, the after-deploy checks. Git history (`.venv`) decision before the first push. |
| L06 Compute | N/A | Web process only; no background worker. | — |
| L07 CI/CD | PARTIAL | `.github/workflows/ci.yml`: jobs `backend`, `frontend` (with e2e and `npm audit`), `container` (build and smoke) and `secrets` (`scripts/scan_secrets.py`, tested by `scripts/test_scan_secrets.py`). Validated with actionlint 1.7.12 (shellcheck included). Each job's commands were run locally, on Windows and (frontend e2e) in Playwright's Linux image. | CI has never run on GitHub (no remote), so the first run may show more problems. The first version would have failed in two places. (1) The `frontend` e2e step fails until the fit tests above are fixed. (2) The `container` job's smoke step would have exited 126 on Linux, because `scripts/smoke.sh` was stored in Git without its executable bit. That is fixed: the file is now mode 100755 and every caller uses `bash scripts/smoke.sh`. Optionally require the checks on the main branch. |
| L08 Security | PARTIAL | `docs/SECURITY.md`: origin lock (`test_security.py`), proxy allow-list and header stripping (`frontend/tests/proxy.test.ts`), CSP (`e2e/csp.spec.ts`), coordinate redaction in logs and Sentry (`test_sentry.py`), CORS, size caps, secret scan. | After deploying: confirm the visitor-IP check (`docs/DEPLOY.md` 6.5) and add the request-log exclusion. Bot protection at the Cloudflare edge is not set up: the free plan offers little on a `pages.dev` address. Known open items are listed in `docs/SECURITY.md`. |
| L09 Rate limit | PARTIAL | `backend/app/limits/` with `test_limits.py` and `test_weather_api.py` (60/min, 20 searches/min, 30 cells/hour, daily, hourly and minute budgets, search share). k6 `one_ip_abuse` got 429 with `Retry-After` while `other_ip_unaffected` got only 200s. | The edge rule from the plan is not possible on the free plan (`docs/DEPLOY.md` section 7). Visitor IP through the Function is not confirmed (`DEPLOY.md` 6.5). Rotating IPs can still use up the budget. |
| L10 Cache | PARTIAL | `backend/app/cache/` (0.1° cells, per-endpoint TTLs, stale fallback, remaining-freshness `Cache-Control`). Tests `test_cache.py` (`test_total_age_never_exceeds_ttl_plus_60`) and `test_second_request_in_same_cell_hits_cache`. k6 hit ratio 99.7%. | CDN caching of Function answers and the `Age` header not checked (`DEPLOY.md` 6.7). Caches reset on every cold start. |
| L11 Scaling | PARTIAL | Stateless apart from per-process memory. `/health` and `/ready`; stale fallback when upstream fails (k6 `upstream_down`). Local capacity of about 400 req/s for one process (`loadtest/README.md`). | One copy only by design; Cloud Run may briefly exceed max 1. Not load-tested on real hosting. The Open-Meteo allowance (about 36 always-fresh places) may be too small at 1,000 daily users (`DEPLOY.md` section 8). |
| L12 Observability | PARTIAL | structlog JSON logs with request id and rounded coordinates (`test_access_log_records_only_safe_fields`, `test_logs_never_contain_precise_coordinates`). Optional Sentry with scrubbing (`test_sentry_end_to_end_crash_sends_a_clean_event`). `docs/ALERTS.md`. | Set up uptime monitors and (optionally) Sentry, then send one test error. No event has ever reached a real Sentry project. Frontend error reporting deliberately left out. |
| L13 Recovery | PARTIAL | `docs/RUNBOOK.md` (redeploy, rollback, maintenance mode, secret rotation, budget, outages). Maintenance mode tested (`test_maintenance_blocks_api_but_not_health`, `test_maintenance_ready_is_503`). No user data, so nothing to back up. | Fill in the contacts. Practise one redeploy and one rollback after the first deployment. Secret rotation has a short outage (backend takes one secret). |

## Manual steps, in order

1. Decide on the Git history (`.venv` in the second commit, `9f646fc`; a rewrite changes all later commit IDs), the author email visible in every commit, and the commit trailers. Then push (`docs/DEPLOY.md` sections 1 and 2).
2. Fix the failing e2e fit tests, push, and check that all four CI jobs go green on GitHub.
3. Make the origin secret and deploy the backend with one copy (`DEPLOY.md` 3 and 4), including the request-log exclusion.
4. Create the Pages project with its variables and secrets (`DEPLOY.md` 5).
5. Run the after-deploy checks, above all the visitor-IP check (`DEPLOY.md` 6).
6. Set up the uptime monitors and optionally Sentry (`docs/ALERTS.md`). Fill in the contacts (`docs/RUNBOOK.md`).
7. Test on real phones, a tablet, Safari and Firefox, and with a screen reader. Compare 5 cities with a reference provider.
8. Commission and approve the painted art (`docs/art/PROMPTS.md`) and record it in `docs/ASSETS.md`. Confirm the air-quality attribution wording.
9. Remember: no ads or charging while on Open-Meteo's free tier.
