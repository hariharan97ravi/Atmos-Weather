# Alerts

What to watch after launch, and when to act. Nothing here is set up yet. Each item needs an account of your own. The thresholds are starting guesses: adjust them after a few weeks of real traffic.

## 1. Uptime monitors

Use any free uptime service. Choosing one is up to you; none was tested.

| Monitor | Address | Expect | Every |
|---|---|---|---|
| Site and API through the proxy | `https://PROJECT-NAME.pages.dev/api/v1/weather?lat=51.5&lon=-0.1` | HTTP 200 | 5 min |
| Backend alive | `https://YOUR-BACKEND-ADDRESS/health` | HTTP 200 | 5 min |
| App shell | `https://PROJECT-NAME.pages.dev/` | HTTP 200 | 15 min |

Why not `/ready`:
- The proxy forwards only three API paths, so `/ready` is not reachable through the site.
- On the backend directly, `/ready` needs the origin secret. Never give the secret to a monitoring service.

The first monitor tests the whole chain: Pages, Function, secret, backend and cache. Its costs are small:
- It keeps the London forecast warm: one forecast fetch of about 3.57 weighted Open-Meteo calls per 30 minutes, roughly 171 a day of the 8,000. Air quality is a separate request and is not called by this monitor.
- It makes 288 Function requests a day of the 100,000.

Alert when: 2 checks in a row fail. A `200` with `"stale": true` in the body means Open-Meteo is failing or the budget ran out (`docs/RUNBOOK.md`). Alert on that too if the service can check the body.

## 2. Error reports (Sentry, optional)

1. Create a free Sentry project for Python and copy its DSN.
2. Set `SENTRY_DSN` on the backend and redeploy. Empty or unset means Sentry is off.
3. What is sent: the error type, the message and the stack trace (file and line), with coordinates rounded and the origin secret blanked. **Not** sent: request URLs, query strings, headers, cookies, bodies, local variables and user data. No performance tracing.
4. Caveat: the scrubbing is tested with a fake DSN (`backend/tests/test_sentry.py`), but no event has ever been sent to a real Sentry project. After setting it up, cause one error and read the event in Sentry to check that it holds nothing private.
5. Frontend errors are not reported: frontend Sentry was left out on purpose (`docs/SECURITY.md`).

Alert when: any new kind of error appears, or more than 10 events an hour.

## 3. Rates to watch in the backend logs

The backend writes one JSON log line per request (`"event": "request"`, with `method`, `path`, `status` and `duration_ms`). On Cloud Run these are in Logs Explorer. Log-based alerts are possible there, but they were not set up or confirmed.

| What | Means | Look into it when |
|---|---|---|
| Share of `429` | Rate limits are blocking callers | over 5% of requests for an hour, or any one place in the app getting them (see the visitor-IP check, `docs/DEPLOY.md` 6.5) |
| `503` with `"error":"busy"` | Open-Meteo budget used up, or Open-Meteo down with nothing cached | more than a few an hour |
| `503` with `"error":"maintenance"` | Maintenance mode is on | when you did not turn it on |
| `403` | Calls without the secret (direct callers, scanners, or a secret mismatch after rotation) | a sudden jump, or *all* API calls failing with 403 |
| `500` / `"event": "unhandled_error"` | A bug | any |
| `duration_ms` above 2,000 | Slow upstream or an overloaded backend | regularly |

## 4. Cloudflare dashboard (weekly)

- Pages Functions requests per day. Act at about **70,000** of the 100,000 daily free requests (`docs/DEPLOY.md` section 7).
- Check that static page views do not count as Function requests (`docs/DEPLOY.md` 6.6).

## 5. Open-Meteo usage (weekly)

The backend counts its weighted calls in memory only. No dashboard shows that count, and it resets on every restart. Watch for `stale: true` answers and `busy` 503s instead. If they show up every day, the budget is too small for your traffic (`docs/DEPLOY.md` section 8).
