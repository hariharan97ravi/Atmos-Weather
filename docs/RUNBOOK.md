# Runbook

What to do when something goes wrong. Atmos stores no user data on the server, so recovery is always "deploy a known good version again". Target: back within 1 hour.

Commands are **(not run)** unless marked: they need your accounts. Names in CAPITALS are yours (see `docs/DEPLOY.md`).

## Contacts

| Role | Name | How to reach |
|---|---|---|
| Owner / on call | | |
| Backup person | | |
| Cloudflare account login held by | | |
| Container host account login held by | | |
| Where the origin secret is stored | | (password manager entry name only, never the value) |

## Quick facts

- Site: `https://PROJECT-NAME.pages.dev`. Backend: `https://YOUR-BACKEND-ADDRESS`.
- Backend health: `https://YOUR-BACKEND-ADDRESS/health` gives 200 with no secret. Every other path gives 403 without the secret.
- When the API fails, the app keeps showing the last forecast it saved, with an "updated X min ago" note.
- After-deploy findings to record here (from `docs/DEPLOY.md` step 6): visitor IP check result ______, CDN `Age`/`CF-Cache-Status` seen ______, Functions count per page view ______.

## Redeploy from Git (also: start from nothing)

1. Frontend: Cloudflare Pages deploys each push to the production branch. To redeploy without a code change, open the project's deployments list and retry the latest one (**not confirmed** menu name).
2. Backend: build and deploy the image from the commit you want, as in `docs/DEPLOY.md` step 4. Use a new tag each time (`api:v2`, `api:v3`, ...) so the old one stays available for rollback.
3. Run the checks in `docs/DEPLOY.md` step 6 (at least 2, 4 and 5).

## Roll back a bad release

- **Frontend:** in the Pages deployments list, pick the last good deployment and roll back to it (**not confirmed** menu name). The service worker updates open apps on their next check.
- **Backend (Cloud Run):** send all traffic to the previous revision. **(not run, not confirmed)**
  ```bash
  gcloud run services update-traffic atmos-api --region REGION --to-revisions PREVIOUS-REVISION=100
  ```
  Or deploy the previous image tag again with the step 4 command.

## Maintenance mode

Use it when the backend must stop answering, for example during a fix or while you sort out a leaked secret.

1. Set `MAINTENANCE_MODE=true` on the backend and redeploy (on Cloud Run: change the variable in the service's settings, or use `--update-env-vars MAINTENANCE_MODE=true` **(not run)**).
   - Accepted values for on: `true`, `1`, `yes`, `on` (any capitals). For off: `false`, `0`, `no`, `off`. **An empty value, spaces around the word, or any other word stops the backend from starting.** (Checked against the settings code on 2026-12-02.)
2. Effect: every `/api/` request gets `503 {"error":"maintenance","retry_after":300}` with `Retry-After: 300`. `/health` stays 200, so the host does not restart it in a loop. `/ready` gives 503. The app keeps showing its saved forecast and retries later.
3. To end it, set `MAINTENANCE_MODE=false` and redeploy.

## Rotate the origin secret

Do it at once if the secret may have leaked, otherwise about once a year.

The backend accepts **exactly one** secret. So there is always a short gap, between the backend and Cloudflare switching, when API requests get 403. Open apps show their saved forecast during the gap. Do it at a quiet hour.

Least-bad order, because the Pages side takes longer (it rebuilds):
1. Make a new secret (`docs/DEPLOY.md` step 3). Save it in the password manager as a new entry.
2. Cloudflare: change `ORIGIN_SECRET` (Production) to the new value and start a new deployment. Until the new deployment is live, the old one should keep using the old value. This is **not confirmed**: watch the site.
3. The moment the Pages deployment shows as live, update the backend. On Cloud Run: add the new value as version 2 of `atmos-origin-secret`, then redeploy with `--update-secrets ORIGIN_SECRET=atmos-origin-secret:2` **(not run)**.
4. Check `docs/DEPLOY.md` step 6, checks 2 and 4.
5. Delete the old secret version and the old password-manager entry.

Expected gap: about the time the backend takes to roll out, usually a minute or two (**not confirmed**).

## Open-Meteo budget used up

Signs: many answers with `"stale": true`, or `503 {"error":"busy"}` for places nobody looked at recently. At 8,000 weighted calls a day the backend stops fetching and serves cached data. The count resets at midnight UTC, or whenever the backend restarts.

1. Wait for midnight UTC if it is close. Warm places keep working, with older data.
2. If it happens often, raise the cache times: set `FORECAST_TTL_S=3600` and `AIR_QUALITY_TTL_S=3600`, then redeploy. More options are in `docs/DEPLOY.md` section 8.
3. If one abuser seems to be the cause, look in the app logs for many `429` answers. Then consider the optional Cloudflare rule once you have a domain.
4. Do **not** raise `UPSTREAM_DAILY_LIMIT` above Open-Meteo's real allowance (10,000 a day).

## Open-Meteo down or failing

The backend keeps serving cached data with `"stale": true` for weather, for up to 24 hours past its freshness. Places with no cached data get `503 busy`. After an upstream error the backend waits 20 seconds before trying again. Nothing to do but wait. Check Open-Meteo's own status or announcements. If it lasts more than a day, consider maintenance mode.

## Cloudflare Function limit reached (100,000 requests a day)

API calls may fail until midnight UTC. What Cloudflare does past the limit for Pages Functions is **not confirmed**. The app keeps showing saved forecasts. If it happens more than once, see `docs/DEPLOY.md` section 8 (Workers Paid plan).

## Backend down or crashing

1. Open `https://YOUR-BACKEND-ADDRESS/health`. If it does not give 200, look at the host's logs.
2. "ORIGIN_SECRET must be set when APP_ENV is production": the secret is missing on the backend.
3. A settings error naming a variable (for example `MAINTENANCE_MODE`): fix that value. The error never prints the value itself.
4. Otherwise roll back to the previous revision (above).
5. If `/health` is 200 but the site's API fails, check that Pages `ORIGIN_URL` and `ORIGIN_SECRET` match the backend. A `500 not_configured` from `/api/` means one of them is missing in Pages. A `502 upstream_unavailable` means Pages cannot reach the backend, or the backend answered with something that is not JSON.

## The secret leaked

1. Turn on maintenance mode if you see abuse (above).
2. Rotate the secret (above).
3. Search the repository and logs for where it appeared, and remove it there. If it was ever committed, treat the old value as public forever.
