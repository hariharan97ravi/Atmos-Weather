# Deploying Atmos

Nothing has been deployed yet. This is the order to do it in.

**How to read this file**
- Commands marked **(run)** were run on the development PC on 2026-12-02. Commands marked **(not run)** were not, because they need your accounts. Check their output carefully the first time.
- Facts about Cloudflare, Google Cloud and GitHub cite the official page read on **2026-12-02**. Anything marked **not confirmed** was not found in an official page. Check it yourself before relying on it.
- Replace the words in CAPITALS with your own values.

## How the pieces fit

```
browser ──> https://NAME.pages.dev  (Cloudflare Pages: the app's files)
               └─ /api/v1/...  ──> Pages Function (frontend/functions/api/[[path]].ts)
                                     adds the origin secret and the visitor's IP
                                     ──> backend container (ONE copy) ──> Open-Meteo
```

- The browser only ever talks to your own site.
- The **origin secret** is a long random password. The Function adds it to every request it forwards. The backend refuses (403) every request without it, except `/health`.
- The backend's address and the secret never reach the browser.

## 1. Decide before you push anything

1. **Git history: the `.venv` folder.** Checked with git on 2026-12-02 **(run)**:
   - The branch had 53 commits when this was counted. Only the **second** one, `9f646fc` "docs: spec, rules and plan", contains the Python `.venv` folder (1,031 files under `.venv/`). The third, `1b70ac9`, removed it.
   - It holds no secret that we know of, but anyone who clones the repository downloads it.
   - Removing it means rewriting history with a history-rewriting tool (the `git filter-repo` family of commands). **A rewrite changes the ID of that commit and of every later commit (all later ones).** Old IDs in notes and reports then point nowhere.
   - Decide **before the first push**. After a push, a rewrite needs a force-push, and copies already cloned keep the old history.
   - Keep a backup copy of the whole repository folder before any rewrite.
2. **What every commit reveals.** Every commit records its author's name and email address. Here that is a personal email address on every commit. After a push to a public repository, anyone can read it. Decide before the first push whether that is acceptable. Changing it is also a history rewrite, so do it together with item 1. GitHub's private-email options were not read today: **not confirmed**.
3. **Commit trailers.** Commit messages end with `Co-Authored-By:` lines: most say `Claude Sonnet 5.5`, 2 say `Claude Opus 5.5` (`79d4397` and `22255b3`), and the first two commits have none (counted with git, **(run)**). Rewording them is also a history rewrite.
4. **Address.** Every Pages project gets an address at `PROJECT-NAME.pages.dev`, and you choose the name when you create the project ([Pages custom domains](https://developers.cloudflare.com/pages/configuration/custom-domains/)).
   - Choose the name carefully. The installed app and the saved places live in the browser *for that exact address*. If the address ever changes, every user loses their saved places and must install the app again.
   - A real domain can be added later, but the same loss applies when users move to it.
   - Free domain services (for example DigitalPlat FreeDomain or eu.org) exist. What we know about them comes from blog posts, not from official terms: **not confirmed**. Read their terms before using one.
5. **Money.** Open-Meteo's free API is for **non-commercial use only**: no ads and no charging ([Open-Meteo pricing](https://open-meteo.com/en/pricing)). If Atmos ever earns money, a paid Open-Meteo plan is required.
6. **Accounts you need.** GitHub (code and CI), Cloudflare (Pages), and a container host. Google Cloud Run was the plan's example. Google Cloud may require a billing account even for free use. The pricing page could not be read today, so the free-tier amounts are **not confirmed**: check [Cloud Run pricing](https://cloud.google.com/run/pricing) yourself.

## 2. Put the code on GitHub

1. Create an **empty private** repository on GitHub (no README, no licence file).
2. Push this branch **(not run)**:
   ```bash
   git remote add origin https://github.com/YOUR-USER/atmos.git
   git push -u origin build/atmos-v1
   ```
3. Open the repository's **Actions** tab. The `CI` workflow (`.github/workflows/ci.yml`) runs four jobs: `backend`, `frontend`, `container` and `secrets`. It has never run on GitHub. If a job fails, fix it before deploying.
4. Optional: in the repository settings, add a ruleset with **Require status checks to pass** so that the main branch cannot take code with failing checks ([available rules](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/available-rules-for-rulesets)).

## 3. Make the origin secret

Make one secret and keep it in a password manager. Never put it in Git, in a chat or in an email.

PowerShell **(run)**:
```powershell
$b = New-Object byte[] 32; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') })
```
bash **(run)**:
```bash
openssl rand -hex 32
```
Both print 64 characters of 0-9 and a-f. You will paste the same value in two places: the backend (step 4) and Cloudflare (step 5).

## 4. Deploy the backend

### What any host must do

| Requirement | Why |
|---|---|
| Exactly **one** running copy, never more | Rate limits, caches and the Open-Meteo budget live in the process's memory. Two copies would double the Open-Meteo usage and halve the limits. |
| Run the image as built (`backend/Dockerfile`) | It already starts uvicorn with `--no-proxy-headers` and no `FORWARDED_ALLOW_IPS`, so a faked `X-Forwarded-For` header cannot choose the client IP. Do not add either. |
| Port from `PORT` (default 8080) | The image listens on `0.0.0.0:$PORT`. |
| Health and readiness checks on **`/health`** | `/ready`, `/docs` and `/openapi.json` return 403 without the secret, so a host probe on `/ready` would fail. |
| HTTPS address | The Function only accepts an `https://` `ORIGIN_URL`. |
| Environment variables below | Settings, see `.env.example`. |

Environment variables (all in `.env.example`):

| Name | Value |
|---|---|
| `APP_ENV` | `production` (turns off `/docs` and requires the secret) |
| `ORIGIN_SECRET` | the secret from step 3. The app will not start without it in production. |
| `ALLOWED_ORIGINS` | `["https://PROJECT-NAME.pages.dev"]` (a JSON list, exact addresses, no `*`) |
| `MAINTENANCE_MODE` | `false` |
| `SENTRY_DSN` | empty, or your Sentry DSN (optional, see `docs/ALERTS.md`) |
| limits and TTLs | leave unset to use the defaults shown in `.env.example` |

**Things to know about cold starts.** A host that stops an idle copy and starts a new one later (scale to zero) loses the caches, the per-IP limits and the day's Open-Meteo count. The new copy starts counting from zero, so the daily budget is only an estimate. Keeping one copy always running avoids this but may cost money (**not confirmed**).

### Example: Google Cloud Run

Read on 2026-12-02:
- Service-level maximum instances is set with `--max`; the revision-level flag is `--max-instances`. The default is 100 instances. "This maximum setting can be exceeded for a brief period due to circumstances such as traffic spikes" ([max instances](https://docs.cloud.google.com/run/docs/configuring/max-instances)). So for a short time two copies may run.
- Requests go to port 8080 by default, and the container must listen on `0.0.0.0`. An idle instance "can be shut down at any time", and any state held in it is lost ([container contract](https://docs.cloud.google.com/run/docs/container-contract)).
- `--set-env-vars` replaces the whole list; `--env-vars-file` reads a YAML or `.env` file. Google recommends Secret Manager rather than environment variables for secrets ([environment variables](https://docs.cloud.google.com/run/docs/configuring/services/environment-variables)).
- Secrets are exposed with `--update-secrets=ENV_VAR=SECRET_NAME:VERSION`. The service needs the `roles/secretmanager.secretAccessor` role. Pin a version number rather than `latest`, because `latest` is read when an instance starts ([secrets](https://docs.cloud.google.com/run/docs/configuring/services/secrets)).

Also read on 2026-12-02:
- **Install gcloud:** on Windows, run the Google Cloud CLI installer (`GoogleCloudSDKInstaller.exe`). Then run `gcloud init`, which opens a browser to sign in and lets you pick the project. `gcloud config list` shows the active project ([install the gcloud CLI](https://docs.cloud.google.com/sdk/docs/install-sdk)).
- **Create a secret:** `gcloud secrets create SECRET_ID --replication-policy="REPLICATION_POLICY"` ([create secrets](https://docs.cloud.google.com/secret-manager/docs/creating-and-accessing-secrets)).
- **Add a version:** `gcloud secrets versions add SECRET_ID --data-file=...`. The page shows the value piped in with `--data-file=-`, and warns that typing it on the command line is "discouraged because it appears as plaintext in the list of processes" ([add a secret version](https://docs.cloud.google.com/secret-manager/docs/add-secret-version)).
- **Which account reads the secret:** without a choice, Cloud Run uses the Compute Engine default service account `PROJECT_NUMBER-compute@developer.gserviceaccount.com`. Google recommends a user-managed service account with only the permissions it needs, set with `--service-account` ([service identity](https://docs.cloud.google.com/run/docs/securing/service-identity), [configure service identity](https://docs.cloud.google.com/run/docs/configuring/services/service-identity)).
- **Grant access to one secret:** `gcloud secrets add-iam-policy-binding SECRET_ID --member="serviceAccount:SERVICE_ACCOUNT_EMAIL" --role="roles/secretmanager.secretAccessor"` ([manage access](https://docs.cloud.google.com/secret-manager/docs/manage-access-to-secrets)).

Steps (all **not run**). Only the commands and flags cited above were checked today. **Not confirmed:**
- the console screens and the Artifact Registry steps,
- `gcloud iam service-accounts create`,
- `--replication-policy=automatic`,
- the flags `--region`, `--port`, `--min` and `--allow-unauthenticated`.

If a command is refused, `gcloud help COMMAND` lists the current options. Run the commands in **Git Bash**. `read -rs` below keeps the secret off the screen, out of the shell history and out of the process list.

1. Install gcloud and sign in: run the installer, then `gcloud init` and pick (or create) your project. In the console, link billing if asked, and choose one region close to most of your users.
2. Create a service account for the backend and note its email (`atmos-api@PROJECT.iam.gserviceaccount.com`):
   ```bash
   gcloud iam service-accounts create atmos-api --display-name "Atmos API"
   ```
3. Store the origin secret as version 1 of `atmos-origin-secret`, and let only that account read it:
   ```bash
   gcloud secrets create atmos-origin-secret --replication-policy="automatic"
   read -rs S                        # paste the secret, press Enter; nothing is shown
   printf '%s' "$S" | gcloud secrets versions add atmos-origin-secret --data-file=-
   unset S
   gcloud secrets add-iam-policy-binding atmos-origin-secret \
     --member="serviceAccount:atmos-api@PROJECT.iam.gserviceaccount.com" \
     --role="roles/secretmanager.secretAccessor"
   ```
   `printf '%s'` adds no newline at the end, so the stored value is exactly the 64 characters.
4. Build and push the image to Artifact Registry (create a Docker repository named `atmos` there first):
   ```bash
   gcloud auth configure-docker REGION-docker.pkg.dev
   docker build -f backend/Dockerfile -t REGION-docker.pkg.dev/PROJECT/atmos/api:v1 .
   docker push REGION-docker.pkg.dev/PROJECT/atmos/api:v1
   ```
5. Write `atmos-env.yaml` **outside the repository folder** (the `.gitignore` does not cover this name):
   ```yaml
   APP_ENV: production
   ALLOWED_ORIGINS: '["https://PROJECT-NAME.pages.dev"]'
   MAINTENANCE_MODE: "false"
   ```
   It goes in a file because the JSON list contains characters that `--set-env-vars` splits on.
6. Deploy:
   ```bash
   gcloud run deploy atmos-api --image REGION-docker.pkg.dev/PROJECT/atmos/api:v1 \
     --region REGION --port 8080 --max 1 --min 0 \
     --service-account atmos-api@PROJECT.iam.gserviceaccount.com \
     --allow-unauthenticated \
     --env-vars-file ../atmos-env.yaml \
     --update-secrets ORIGIN_SECRET=atmos-origin-secret:1
   ```
   To change the secret later, add version 2 as in step 3 and run this same command with `atmos-origin-secret:2` (`docs/RUNBOOK.md`).
   - `--allow-unauthenticated` lets the Function reach it without Google sign-in; the origin secret is the lock.
   - Use `--min 1` instead of `--min 0` if you want to keep caches and budgets warm and accept the cost.
   - If `--max` is refused by your gcloud version, use `--max-instances 1`.
7. Point the health check at `/health` if you add one. Cloud Run's default startup check behaviour was not read today: **not confirmed**.
8. Note the service address (`https://atmos-api-....run.app`). This is `ORIGIN_URL`.
9. **Do not put the backend behind a Cloudflare-proxied hostname in another Cloudflare zone** (for example `api.yourdomain` with the orange cloud on). Cloudflare's docs say that a Worker subrequest from one Cloudflare zone to another gets `CF-Connecting-IP` set to `2a06:98c0:3600::103` ([HTTP headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/)). Every visitor would then share one rate limit. Use the host's own address.
10. Check it from your PC, in Git Bash **(not run against a real host; the same script passed against the local container)**:
    ```bash
    read -rs ORIGIN_SECRET; export ORIGIN_SECRET   # paste the secret, press Enter; nothing is shown
    bash scripts/smoke.sh https://YOUR-BACKEND-ADDRESS
    unset ORIGIN_SECRET
    ```
    Never type the secret inside a command line (`ORIGIN_SECRET=... bash ...`): it would be saved in the shell history. If that happens, delete the line from `~/.bash_history` and run `history -c`.

### Platform request logs record coordinates

Cloud Run writes a request log for every request. Its `requestUrl` field holds "the path and the query portion of the URL", and `remoteIp` holds the client address ([LogEntry](https://docs.cloud.google.com/logging/docs/reference/v2/rest/v2/LogEntry)). Our app rounds coordinates to 0.1° before calling the API, but anyone calling the backend directly could send precise ones, and those would land in this log.

Cloud Run cannot turn request logs off itself; Google points to Cloud Logging exclusions ([Cloud Run logging](https://docs.cloud.google.com/run/docs/logging)). An exclusion filter on the `_Default` sink stops matching entries from being routed ([routing overview](https://docs.cloud.google.com/logging/docs/routing/overview)). Add this exclusion **(not run; the filter is built from the documented `LOG_ID` syntax, the service-name label is not confirmed)**:
```
LOG_ID("run.googleapis.com/requests") AND resource.labels.service_name="atmos-api"
```
The cost: you lose the platform's per-request log. The app's own JSON logs (method, path, status, duration, request id; coordinates rounded) still go to the normal log.

## 5. Deploy the frontend on Cloudflare Pages

Read on 2026-12-02:
- The Vite preset uses build command `npm run build` and output `dist`. Without a root directory, Pages builds from the repository root ([build configuration](https://developers.cloudflare.com/pages/configuration/build-configuration/)).
- The build image's default Node.js is 22.23.4. `NODE_VERSION` changes it ([build image](https://developers.cloudflare.com/pages/configuration/build-image/)).
- Variables and secrets: **Workers & Pages** > your project > **Settings** > **Variables and Secrets** > **Add**. Select **Encrypt** for a secret, which cannot be read back after saving. Secrets must be set before the deployment that uses them. Functions read them as `context.env` ([bindings](https://developers.cloudflare.com/pages/functions/bindings/)).

Steps (**not run**; screens other than the ones cited above are **not confirmed**):

1. In Cloudflare, go to **Workers & Pages**, create a Pages project and connect the GitHub repository. Choose the project name carefully: it becomes `PROJECT-NAME.pages.dev`.
2. Build settings:
   - Production branch: the branch you deploy from.
   - Root directory: `frontend`
   - Build command: `npm run build`
   - Build output directory: `dist`
3. Variables for **Production**:

   | Name | Value | Type |
   |---|---|---|
   | `VITE_API_URL` | `/` | plain text (public: it ships to every browser) |
   | `NODE_VERSION` | `24` | plain text (CI uses Node 24) |
   | `ORIGIN_URL` | `https://YOUR-BACKEND-ADDRESS` (no path, no trailing `?`, `#` or `@`) | **Encrypt** |
   | `ORIGIN_SECRET` | the secret from step 3 | **Encrypt** |

   - Set `VITE_API_URL=/` and `NODE_VERSION=24` for **Preview** as well. The build fails on purpose if `VITE_API_URL` is missing, so without it every preview build (each push to another branch) fails. If you would rather have no previews at all, turn off preview deployments in the project's build settings. That setting was not read today: **not confirmed**.
   - Leave `ORIGIN_URL` and `ORIGIN_SECRET` **unset for Preview**. Preview deployments are public addresses too. Without these two values their `/api/` answers `500 {"error":"not_configured"}` and cannot spend your Open-Meteo budget.
4. Save, then deploy (or retry the latest deployment) so the new values are used.

## 6. Checks after the first deployment

Do these in order. Stop and fix anything that fails.

1. Open `https://PROJECT-NAME.pages.dev` on a phone and a computer. Allow location, search for a city, open settings.
2. API through the proxy **(not run)**:
   ```bash
   curl -i "https://PROJECT-NAME.pages.dev/api/v1/weather?lat=51.5&lon=-0.1"
   ```
   Expect `200`, JSON, a `Cache-Control` header, and nothing that names your backend address.
3. Nothing else is reachable through the proxy. `https://PROJECT-NAME.pages.dev/api/v1/docs` and `/api/ready` must give a `404` JSON answer.
4. The backend refuses direct calls. Without the secret, `https://YOUR-BACKEND-ADDRESS/api/v1/weather?lat=1&lon=1` must give `403`, and `/health` must give `200`.
5. **The rate limit counts visitors, not Cloudflare.** This is the most important check. Cloudflare's docs say that a Worker controls the `CF-Connecting-IP` header it sends to a non-Cloudflare origin ([HTTP headers](https://developers.cloudflare.com/fundamentals/reference/http-headers/)). The Function copies the visitor's value into it. Whether Pages Functions behave like Workers here is **not confirmed**.
   1. From your home network, send 70 requests within one minute **(not run)**:
      ```bash
      for i in $(seq 70); do curl -s -o /dev/null -w "%{http_code}\n" "https://PROJECT-NAME.pages.dev/api/v1/weather?lat=51.5&lon=-0.1"; done | sort | uniq -c
      ```
      Expect about 60 `200` and about 10 `429`.
   2. Within the same minute, on a phone **on mobile data, with Wi-Fi off** (a different network), open the site in a **private (incognito) tab**. A private tab has no saved forecast, so it cannot hide a failure behind old data. Allow location or search for a city.
      - **Pass:** a forecast appears with **no** note starting "Updated ..." (such as "Updated just now" or "Updated 2 min ago") and no "saved forecast" note.
      - **Fail:** an error screen, or a forecast with one of those notes. The note appears whenever the app could not get fresh data.
      - Check 2 must have passed first, so that an Open-Meteo problem is not mistaken for a shared limit.
   3. If it fails, every visitor shares one limit: the backend sees Cloudflare's address, not the visitor's. Put the app in maintenance mode or accept the risk, and ask a developer for the fix: the Function sends the visitor IP in a custom header (for example `X-Atmos-Client-IP`), and the backend trusts that header only on requests that carry the correct origin secret. This is not built.
6. **Static files must not count as Function calls.** Pages creates `_routes.json` automatically when a `functions` folder exists, but the docs do not say what it contains ([Functions routing](https://developers.cloudflare.com/pages/functions/routing/)). After a day, compare the Functions request count in the Cloudflare dashboard with your visitors. If every page view counts, ask a developer to add `frontend/public/_routes.json` with `{"version": 1, "include": ["/api/*"], "exclude": []}`.
7. **Freshness through the CDN (not confirmed).** The backend sends `Cache-Control` with the *remaining* freshness, so data held by a browser or CDN is at most 30 minutes plus 60 seconds old. Whether Cloudflare caches Function answers and adds an `Age` header was not checked. Run the `curl -i` from check 2 twice, a minute apart, and look for `Age` or `CF-Cache-Status` headers. Note what you see in `docs/RUNBOOK.md`.

## 7. What the free Cloudflare plan cannot do

- **No 60-per-minute edge rule.** On the Free plan, rate limiting rules allow **1 rule**, a counting period of **10 s** only, counting by **IP**, with the fields **Path** and **Verified Bot** ([rate limiting rules](https://developers.cloudflare.com/waf/rate-limiting-rules/)). The rules are set up per zone (a domain you add to Cloudflare). Whether they can apply to a `*.pages.dev` address is **not confirmed**; probably not. So the app's own limiter does this job: 60 requests a minute per IP, 20 searches a minute, 30 new map cells an hour.
- **Optional, once you own a domain on Cloudflare:** one rule on path `/api/`, about 30 requests per 10 s per IP. That stops floods before they use Function requests. The app's own limit stays the real one.
- **100,000 Function requests a day.** Pages Function requests count toward the Workers Free plan's 100,000 requests a day, which resets at midnight UTC. Requests for static files are free and unlimited ([Functions pricing](https://developers.cloudflare.com/pages/functions/pricing/)). Every API call is one Function request. Each open app makes about 2 calls every 10 minutes, plus searches. For Workers, Cloudflare returns error 1027 past the limit ([Workers limits](https://developers.cloudflare.com/workers/platform/limits/)). **What Pages Functions do past it is not confirmed.** Assume the API stops working until midnight UTC; the app then shows its last saved forecast.

## 8. Capacity and upgrade paths

Local measurements (`loadtest/README.md`, one laptop, not production):
- One backend process served about 400 cached requests a second comfortably.
- Open-Meteo allows 10,000 calls a day, 5,000 an hour, 600 a minute and 300,000 a month. A request with more than 10 variables or more than 2 weeks counts as more than one call ([Open-Meteo pricing](https://open-meteo.com/en/pricing)). Our forecast costs about 3.57 calls and air quality 1, so one map cell costs about 4.57 per 30-minute refresh. The backend stops fetching at 8,000 a day. That keeps about **36 places** fresh around the clock, before searches.
- With 1,000 daily users spread over many cities, that may be too few. When places run out, users get older (stale) data or a "busy" answer.

Options, cheapest first:
1. Longer cache times (`FORECAST_TTL_S`, `AIR_QUALITY_TTL_S`, for example 3600). Each doubling roughly doubles the places.
2. Ask for fewer forecast variables or days (a code change).
3. A paid Open-Meteo plan (API Standard: 1 million calls a month; price not listed on the page), which is also required for any commercial use.
4. Host Open-Meteo yourself (it is open source; large and not simple).
5. Cloudflare Workers Paid plan if 100,000 Function requests a day is not enough (price **not confirmed**).

More backend copies is **not** an upgrade path without moving limits, caches and budgets into a shared store first.
