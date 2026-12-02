# CLAUDE.md - Project Rules

> Rules Claude and all 13 layer agents follow in every conversation.
> Standard: **The Foundation - 13 Layers of a Production AI App**.
> Product: **Atmos**, a free public weather app (see `INITIAL.md`). It has no AI feature in v1, so the LLM-specific parts below (gateway, hooks, LLM env vars) are inactive until an AI feature is added.

---

## Tech Stack (edit this block to change the whole kit)

| Layer | Default |
|-------|---------|
| L01 Frontend | React + TypeScript + Vite + Tailwind + Framer Motion + painted video loops with poster fallback (Lottie replaced); installable PWA (service worker, offline last forecast); gyroscope (DeviceOrientation) + mouse parallax; performance tiers + reduced-motion |
| L02 API | FastAPI + Python 3.12 (project-local venv at `backend/.venv`) + Pydantic v2 (thin proxy over Open-Meteo: normalize, cache, hide keys) |
| L03 Database | None in v1 (stateless); saved places and settings stay on the device (IndexedDB/localStorage). N/A in scorecard |
| L04 Auth | None in v1 (anonymous public access). N/A in scorecard |
| L05 Hosting | Docker; backend on a free-tier container host (e.g. Google Cloud Run, to be verified), frontend on Cloudflare Pages |
| L06 Compute | Uvicorn web only; no background worker in v1. N/A in scorecard |
| L07 CI/CD | GitHub Actions + ruff + mypy + pytest + Vitest (no promptfoo evals while there is no AI feature) |
| L08 Security | Input validation + CORS allow-list + security headers + no precise coordinates in logs + bot protection at the Cloudflare edge |
| L09 Rate Limit | Cloudflare edge rate-limit rules per IP + app-level per-IP limiter + upstream daily-budget guard (serve cache near the free limit) |
| L10 Cache | Cloudflare CDN cache + server cache with per-endpoint TTL (coordinates rounded to ~0.1° grid) + stale-while-revalidate fallback |
| L11 Scaling | Stateless app + health/readiness + stale-cache fallback when upstream fails + k6 load test |
| L12 Observability | structlog JSON + request id + Sentry (no precise coordinates logged) |
| L13 Recovery | Redeploy from Git (no user data to back up) + maintenance mode + RUNBOOK |
| Weather data | Open-Meteo (forecast, air quality, geocoding), free, attribution required |
| LLM provider | None in v1 |

---

## Project Structure + Ownership

Every path has ONE owner. In parallel phases an agent writes ONLY inside its own paths.

```
project/
├── frontend/                          L01
│   └── src/lib/monitoring.ts          L12
├── backend/
│   ├── app/
│   │   ├── main.py                    L02 (Orchestrator edits it in the WIRING step)
│   │   ├── config.py, dependencies.py, exceptions.py   L02
│   │   ├── routers/, schemas/, services/                L02
│   │   ├── llm/ (gateway.py, hooks.py, providers/)      L02
│   │   ├── database.py, models/       L03
│   │   ├── auth/, routers/auth.py, schemas/auth.py, services/auth_service.py   L04
│   │   ├── workers/                   L06
│   │   ├── security/                  L08
│   │   ├── limits/                    L09
│   │   ├── cache/                     L10
│   │   ├── resilience/                L11
│   │   ├── observability/             L12
│   │   └── recovery/                  L13
│   ├── alembic/                       L03 (L08 may ADD files named *_security_*.py)
│   ├── tests/                         L07
│   └── worker.py                      L06
├── evals/                             L07
├── loadtest/                          L11
├── scripts/backup/                    L13
├── deploy/, Dockerfiles, docker-compose*.yml, .env.example, backend/gunicorn.conf.py   L05
├── .github/workflows/ci.yml           L07
├── .github/workflows/backup.yml       L13
├── docs/DEPLOY.md L05 · docs/SECURITY.md L08 · docs/ALERTS.md L12 · docs/RUNBOOK.md L13 · docs/LAYER-SCORECARD.md Orchestrator
├── skills/            # 13 layer skill files (patterns + definition of done)
├── agents/            # ORCHESTRATOR + 13 layer agents
└── .claude/commands/  # /setup-project, /generate-prp, /execute-prp, /audit-13
```

**One exception:** in Phase 3, L08 may edit `services/` to add missing `user_id` scoping, and must list every such edit in its report.

**Shared entry files** (`backend/app/main.py`, `frontend/src/main.tsx`, `docker-compose.yml`, `ci.yml`, `requirements.txt`, `package.json`) are changed in parallel phases only by their owner. Every other agent returns a `WIRING:` block; the Orchestrator applies all WIRING blocks in one step.

---

## LLM Gateway Contract (all AI calls go through this)

```python
# backend/app/llm/gateway.py  (owned by L02)
async def generate(ctx: LLMContext) -> LLMResult: ...
async def stream(ctx: LLMContext) -> AsyncIterator[str]: ...

# LLMContext: user_id, plan, feature, prompt_version, system, messages, max_tokens, model
# LLMResult:  text, model, input_tokens, output_tokens, cost_inr, cached, latency_ms
```

Hooks run in this order (registered in `backend/app/llm/hooks.py` during WIRING):

| Order | Hook | Owner | Does |
|-------|------|-------|------|
| 1 | `injection_guard` | L08 | screens input, wraps untrusted context |
| 2 | `quota_check` | L09 | blocks if daily tokens / spend exceeded |
| 3 | `cache_lookup` | L10 | returns cached result on hit |
| 4 | (provider call) | L02 + L11 | primary model, fallback on 429/5xx/timeout |
| 5 | `trace` | L12 | Langfuse trace + structured log |
| 6 | `usage_record` | L09 | writes tokens + cost to `usage_events` |
| 7 | `cache_store` | L10 | stores result with TTL |

Never call a provider SDK outside `backend/app/llm/providers/`.

---

## Code Standards

### Python
```python
# Type hints required, async endpoints, services hold business logic
async def get_chat(db: AsyncSession, chat_id: UUID, user_id: UUID) -> Chat: ...

@router.get("/chats/{chat_id}", response_model=ChatOut)
async def read_chat(chat_id: UUID, user: User = Depends(get_current_user), db: AsyncSession = Depends(get_db)):
    return await chat_service.get_chat(db, chat_id, user.id)   # always scoped by user.id
```

### TypeScript
```typescript
// Interfaces required, NO any
interface Chat { id: string; title: string; createdAt: string; }
const fetchChat = async (id: string): Promise<Chat> => api.get(`/chats/${id}`).then(r => r.data);
```

---

## Forbidden

- API keys or secrets in frontend code, `VITE_*` vars, Git, logs or prompts
- Any query on user data without `user_id` / `tenant_id` scoping
- Calling an LLM without `max_tokens`, without the gateway, or from the frontend
- Trusting `user_id`, `plan` or `role` sent in a request body
- `print()` → use structlog · `console.log` in production · `any` in TypeScript
- Plain-text passwords → bcrypt · raw model output via `dangerouslySetInnerHTML`
- Editing a file you do not own during a parallel phase

---

## Workflow

```
1. /setup-project        (or edit INITIAL.md by hand)
2. /generate-prp INITIAL.md
3. /execute-prp PRPs/[name]-prp.md      → builds with 13 layer agents
4. /audit-13             → 13 agents review any existing app in parallel
```

---

## Skills

| Layer | Skill | Layer | Skill |
|-------|-------|-------|-------|
| L01 | `skills/L01-FRONTEND.md` | L08 | `skills/L08-SECURITY.md` |
| L02 | `skills/L02-API.md` | L09 | `skills/L09-RATE-LIMIT.md` |
| L03 | `skills/L03-DATABASE.md` | L10 | `skills/L10-CACHE.md` |
| L04 | `skills/L04-AUTH.md` | L11 | `skills/L11-SCALING.md` |
| L05 | `skills/L05-HOSTING.md` | L12 | `skills/L12-OBSERVABILITY.md` |
| L06 | `skills/L06-COMPUTE.md` | L13 | `skills/L13-RECOVERY.md` |
| L07 | `skills/L07-CICD.md` | | |

Each skill ends with a **Definition of Done** checklist. A layer is complete only when every box is true.

---

## Validation

```bash
# backend (repo root, backend/.venv active)
ruff check backend/ && mypy backend/app --ignore-missing-imports --config-file backend/pyproject.toml
pytest backend/tests -W error --cov=backend/app --cov-fail-under=80
# frontend (e2e uses the installed Edge locally, Playwright's Chromium when CI is set)
cd frontend && npm run lint && npm run type-check && npm test -- --run
VITE_API_URL=https://api.example.com npm run build && npm run test:e2e && npm audit --audit-level=high
# container, scripts, load test (back to the repo root)
cd ..
docker compose build
python scripts/test_smoke.py && python scripts/scan_secrets.py && python scripts/test_scan_secrets.py
ORIGIN_SECRET=<throw-away> bash scripts/smoke.sh <base-url>   # against a running production-mode container
docker compose --profile loadtest run --rm k6            # full sequence in loadtest/README.md
```

---

## Environment Variables

Backend (read by `backend/app/config.py`; template in `.env.example`, never commit `.env`):

```env
APP_ENV=production                 # development turns on /docs and allows no secret
ORIGIN_SECRET=                     # required in production; same value as the Pages secret
ALLOWED_ORIGINS=["https://atmos.example.com"]   # JSON list, exact origins, no '*'
PORT=8080
SENTRY_DSN=                        # optional; empty = off
MAINTENANCE_MODE=false             # true/false, 1/0, yes/no, y/n, on/off, t/f (any case); blank or spaces fail startup
# Limits (defaults)
RATE_LIMIT_PER_MIN=60
SEARCH_LIMIT_PER_MIN=20
DISTINCT_CELLS_PER_HOUR=30
UPSTREAM_DAILY_LIMIT=10000
UPSTREAM_SOFT_RATIO=0.8
UPSTREAM_MINUTE_LIMIT=600
UPSTREAM_HOUR_LIMIT=5000
UPSTREAM_COOLDOWN_S=20
SEARCH_DAILY_BUDGET=1000
# TTLs in seconds
FORECAST_TTL_S=1800
AIR_QUALITY_TTL_S=1800
SEARCH_TTL_S=86400
STALE_TTL_S=86400
# Dev/load-test only, refused in production: UPSTREAM_FORECAST_URL, UPSTREAM_AIR_QUALITY_URL, UPSTREAM_SEARCH_URL
```

Frontend build (public value only): `VITE_API_URL=/` on Cloudflare Pages (`http://localhost:8000` in local dev).
Cloudflare Pages Function secrets (never in `VITE_*`): `ORIGIN_URL` (backend https address), `ORIGIN_SECRET`.
Load test only: `LOADTEST_ORIGIN_SECRET` (throw-away, from the shell).
