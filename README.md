# Atmos

A free weather app that runs in the browser and can be installed like an app (a PWA). It shows the current weather, the next 24 hours and 10 days, and air quality for your location or any city you search. The scenes react to the weather and to tilting the phone. No account, no ads.

- Frontend: React + TypeScript + Vite (`frontend/`). On Cloudflare Pages, a small Function (`frontend/functions/api/[[path]].ts`) passes the app's API calls to the backend.
- Backend: FastAPI on Python 3.12 (`backend/`). A thin, cached and rate-limited layer over [Open-Meteo](https://open-meteo.com/), packaged as a Docker image.
- Weather data by Open-Meteo, free for non-commercial use.

**Live:** https://atmos-weather-cast.pages.dev (frontend on Cloudflare Pages, backend on Google Cloud Run). Deployment steps: `docs/DEPLOY.md`.

## Highlights

- **Full stack, end to end.** React + TypeScript PWA (installable, offline last forecast) and a FastAPI backend, shipped as a Docker image.
- **Safe by design.** The browser only talks to its own site. A Cloudflare Pages Function with an exact path allow-list adds a secret header, and the backend refuses everything without it. No secret in the frontend or in Git.
- **Built to stay free.** Coordinates are rounded and cached, with per-visitor rate limits, a weighted Open-Meteo call budget, and stale data served when the source is down.
- **Feels alive.** Animated tiles, gyroscope and mouse parallax, performance tiers, reduced-motion support, and a layout that fits one screen with no scrolling on a laptop.
- **Tested.** About 358 backend tests (99.6% coverage), 323 frontend unit tests and 49 Playwright end-to-end tests, run by GitHub Actions on every push (backend, frontend, container smoke test, secret scan).

**Stack:** React, TypeScript, Vite, Tailwind, Framer Motion, Vitest, Playwright, FastAPI, Pydantic, Docker, GitHub Actions, Cloud Run, Cloudflare Pages, Open-Meteo.

**Known gaps:** the painted character artwork is still placeholder drawings; not yet tested on real iPhones, Safari or Firefox.

## Run it locally

You need Python 3.12, Node.js 24 and (for the container) Docker Desktop. The commands below are run from the repository folder, in Git Bash.

Backend, first time:
```bash
python -m venv backend/.venv
source backend/.venv/Scripts/activate        # macOS/Linux: source backend/.venv/bin/activate
pip install -r backend/requirements-dev.txt
```
Backend, each time (http://localhost:8000). Run like this, the backend never reads `.env`: only `docker compose` does. It uses the defaults (development mode, no origin secret) plus any variables set in your shell.
```bash
source backend/.venv/Scripts/activate
cd backend && uvicorn app.main:app --reload --port 8000
```
Frontend, in a second terminal (http://localhost:5173; it calls http://localhost:8000 by default):
```bash
cd frontend
npm ci
npm run dev
```

## Run the checks

These are the same checks CI runs (`.github/workflows/ci.yml`):

```bash
# backend (venv active, from the repository folder)
ruff check backend/
mypy backend/app --ignore-missing-imports --config-file backend/pyproject.toml
pytest backend/tests -W error --cov=backend/app --cov-fail-under=80

# frontend (from frontend/)
npm run lint
npm run type-check
npm test -- --run
VITE_API_URL=https://api.example.com npm run build
npm run test:e2e          # uses the installed Microsoft Edge; ports 4173-4175 must be free
npm audit --audit-level=high

# container and scripts (from the repository folder)
docker compose build
python scripts/test_smoke.py
python scripts/scan_secrets.py && python scripts/test_scan_secrets.py
```

Smoke test of a running production-mode container. Make a throw-away secret in the shell; never use the real one here:
```bash
export ORIGIN_SECRET=$(openssl rand -hex 32)
docker run -d --name atmos-smoke -e APP_ENV=production -e ORIGIN_SECRET -p 127.0.0.1:18080:8080 atmos-api:local
bash scripts/smoke.sh http://127.0.0.1:18080
docker rm -f atmos-smoke
```

Load test (about 2 minutes, all local, never touches Open-Meteo): see `loadtest/README.md`.

## Documents

| File | What it is for |
|---|---|
| `docs/DEPLOY.md` | Step-by-step deployment, free-plan limits, capacity |
| `docs/RUNBOOK.md` | What to do when something breaks |
| `docs/ALERTS.md` | What to monitor and when to act |
| `docs/SECURITY.md` | Threats, controls and known open items |
| `docs/LAYER-SCORECARD.md` | The 13 production layers, scored |
| `docs/ASSETS.md`, `docs/art/PROMPTS.md` | Artwork rules and status |
| `.env.example` | Every backend setting, with placeholders |
