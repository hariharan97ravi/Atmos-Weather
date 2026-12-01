# Atmos Implementation Plan (PRP)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build Atmos, a free public weather app: device-location forecast with Apple-Weather-style cards, tilt/mouse-reactive weather scenes, animated cards, and weather-reactive kid-and-puppy characters, served by a cached, rate-limited FastAPI proxy over Open-Meteo.

**Architecture:** React PWA talks only to our FastAPI proxy. The proxy rounds coordinates to a ~0.1 degree grid, serves from a TTL cache (stale fallback), enforces per-IP limits and an upstream daily-budget guard, and calls Open-Meteo. Cloudflare (free) sits in front for CDN caching and edge rate limits. Cache and limiter sit behind small interfaces so Redis can be swapped in later. Reverse geocoding (coordinates to place name) happens in the browser via BigDataCloud's client-side endpoint, so the proxy never sees precise coordinates.

**Tech Stack:** Python 3.12, FastAPI, Pydantic v2, httpx, structlog, pytest; React, TypeScript, Vite, Tailwind, Framer Motion, lottie-web, Vitest, vite-plugin-pwa; Docker; GitHub Actions; Cloudflare Pages + CDN; Google Cloud Run (origin, to be confirmed at deploy time); k6.

**Spec:** `INITIAL.md` (same folder). Rules in `CLAUDE.md`. Layer skills and agents are in the kit's `skills/` and `agents/` folders.

## Global Constraints

- Python 3.12 only, in a project-local virtual environment at `backend/.venv` (git-ignored); nothing is installed into the system Python. Pin it with `backend/.python-version` containing `3.12`, set mypy `python_version = "3.12"` and ruff `target-version = "py312"`, and use `python:3.12-slim` as the Docker base image and CI `python-version: "3.12"`.
- Weather source: Open-Meteo free API. Limits: under 10,000 calls/day, 5,000/hour, 600/minute. Non-commercial use only, CC BY 4.0 attribution shown in the app. Because of this, the app must never carry ads or charge users.
- Coordinates are rounded to a ~0.1 degree grid before caching and upstream calls. Precise coordinates are never logged or stored.
- Cache lifetimes: forecast 30 min, air quality 30 min, city search 24 h. Stale data is served (with `stale: true`) when upstream fails or the budget guard trips.
- Budget guard: stop calling upstream at 80% of 10,000 calls per UTC day (8,000) and serve cache only.
- Limits per IP: 60 requests/min general, 20/min for search.
- Frontend never holds secrets. No `any` in TypeScript. No `print()` in Python (structlog only). Python type hints required.
- No accounts, no database, no background worker in v1. Saved places live on the device.
- Performance tiers `high | medium | low`, chosen automatically, user-overridable. `prefers-reduced-motion` always wins.
- Reverse geocoding uses BigDataCloud's free client-side endpoint from the browser only (never from the server).
- Characters are ready-made Lottie files with a free licence, each recorded in `docs/ASSETS.md`.
- First usable screen under 2 s from cache on a mid-range phone on 4G. 80%+ backend coverage.

## Review Focus

- Coordinates at the poles and the date line (`90`, `-90`, `180`, `-180`, `-0.0`): rounding must give one stable cache key per cell and never produce a value outside valid ranges.
- Upstream returns `null` for some fields (UV at night, air quality outside coverage, visibility): cards show an em dash, never `NaN`, `null` or a crash.
- The "hourly" strip must start at the location's current hour in the location's time zone, including across a daylight-saving change and when the phone's own time zone differs.
- Location permission denied, timed out, or unavailable, and iOS motion permission denied: the app is fully usable via search and automatic drift.
- Budget exhausted with a cold cache: a friendly 503 `{"error": "busy", "retry_after": n}`, not a stack trace; a request with a warm cache still succeeds.
- Someone trying to burn the upstream budget by requesting many distinct grid cells from one IP: capped by a distinct-cells-per-hour limit.
- Direct hits to the origin that bypass Cloudflare must not be able to spoof the client IP header.

---

## File Structure

```
backend/app/
  main.py                     app factory, middleware order (WIRING by Orchestrator)
  config.py                   Settings (env), all limits and TTLs as named constants
  schemas/weather.py          WeatherResponse, AirQualityResponse, PlaceResult, Condition enum
  services/openmeteo.py       async upstream client (forecast, air quality, geocoding)
  services/normalize.py       upstream JSON -> schemas, WMO code -> Condition
  services/weather_service.py cache + budget + stale-fallback orchestration
  cache/base.py               Cache protocol, CacheEntry, round_coord, cell_key
  cache/memory.py             in-memory TTL cache with stale window
  limits/ratelimit.py         sliding-window per-IP limiter + distinct-cells limiter
  limits/budget.py            UpstreamBudget (daily counter, soft limit)
  security/origin.py          Cloudflare-only origin check + client IP resolution
  security/headers.py         security headers middleware
  observability/logging.py    structlog config, coordinate redaction
  routers/{weather,places,health}.py
backend/tests/                one test file per module above
frontend/src/
  lib/{api,units,geo,tier,motion,storage}.ts
  scenes/{SceneCanvas.tsx, sceneConfig.ts, layers/*}
  cards/{CardShell.tsx, *Card.tsx (9), format.ts}
  characters/{Companion.tsx, moods.ts, assets/*.json}
  pages/{Home.tsx, SearchSheet.tsx, Settings.tsx}
  App.tsx, main.tsx, sw (via vite-plugin-pwa)
loadtest/k6-smoke.js   docs/{DEPLOY,SECURITY,RUNBOOK,ASSETS,LAYER-SCORECARD}.md
```

---

## Phase 1 - Backend foundation

### Task 1: Backend skeleton, config, health

**Files:**
- Create: `backend/app/main.py`, `backend/app/config.py`, `backend/app/routers/health.py`, `backend/requirements.txt`
- Test: `backend/tests/test_health.py`

**Interfaces:**
- Produces: `Settings` (pydantic-settings) with fields `forecast_ttl_s=1800`, `air_quality_ttl_s=1800`, `search_ttl_s=86400`, `stale_ttl_s=86400`, `rate_limit_per_min=60`, `search_limit_per_min=20`, `distinct_cells_per_hour=30`, `upstream_daily_limit=10000`, `upstream_soft_ratio=0.8`, `origin_secret: str | None`, `allowed_origins: list[str]`; `create_app() -> FastAPI`.

- [ ] **Step 1: Write failing tests** `test_health_returns_ok` (GET `/health` -> 200 `{"status":"ok"}`), `test_ready_returns_ok` (GET `/ready` -> 200), `test_settings_defaults_match_spec` (assert the values above).
- [ ] **Step 2: Run** `pytest backend/tests/test_health.py -v`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** `create_app`, `Settings`, health router. Also create `backend/.python-version`, `backend/pyproject.toml` (ruff, mypy and pytest settings from the constraints above) and a root `.gitignore` covering `backend/.venv`, `node_modules` and `.env`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): skeleton, settings, health endpoints`.

### Task 2: Cache interface and in-memory TTL cache

**Files:**
- Create: `backend/app/cache/base.py`, `backend/app/cache/memory.py`
- Test: `backend/tests/test_cache.py`

**Interfaces:**
- Produces: `round_coord(value: float) -> float` (nearest 0.1, `-0.0` becomes `0.0`); `cell_key(lat: float, lon: float, kind: str) -> str`; `CacheEntry(value: Any, fresh: bool)`; `class Cache(Protocol)` with `async get(key: str) -> CacheEntry | None` and `async set(key: str, value: Any, ttl_s: int, stale_ttl_s: int) -> None`; `MemoryCache(Cache)`.

- [ ] **Step 1: Write failing tests:** `test_round_coord_grid` (`13.0827 -> 13.1`, `80.2707 -> 80.3`), `test_round_coord_poles_and_dateline` (`90, -90, 180, -180` stay in range; `-0.04 -> 0.0` not `-0.0`), `test_cell_key_stable_for_nearby_points`, `test_get_returns_fresh_then_stale_then_none` (fake clock: within ttl `fresh=True`; between ttl and stale ttl `fresh=False`; after, `None`).
- [ ] **Step 2: Run** `pytest backend/tests/test_cache.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement** with a dict plus an injectable clock; bound memory with a max-entries LRU (default 5,000).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(cache): grid keys and in-memory TTL cache`.

### Task 3: Open-Meteo client and normalizer

**Files:**
- Create: `backend/app/schemas/weather.py`, `backend/app/services/openmeteo.py`, `backend/app/services/normalize.py`
- Test: `backend/tests/test_normalize.py`, `backend/tests/fixtures/{forecast.json,air_quality.json,forecast_nulls.json}`

**Interfaces:**
- Produces: `Condition` enum (`clear, partly_cloudy, cloudy, fog, drizzle, rain, heavy_rain, thunderstorm, snow, wind, extreme_heat`); `WeatherResponse` (current: temp, feels_like, condition, is_day, humidity, dew_point, wind_speed, wind_gust, wind_dir, pressure, visibility, uv_index, precip; `hourly: list[HourPoint]` (24); `daily: list[DayPoint]` (10); `sunrise`, `sunset`; `timezone: str`; `fetched_at: datetime`; `stale: bool`); every card field is `float | None`. `AirQualityResponse(aqi: int | None, pm2_5: float | None, pm10: float | None, main_pollutant: str | None)`; `PlaceResult(name, admin, country, lat, lon)`. `class OpenMeteoClient` with `async forecast(lat: float, lon: float, units: Units) -> dict`, `async air_quality(lat, lon) -> dict`, `async search(q: str) -> dict`, each incrementing the budget counter once. `normalize_forecast(raw: dict, now: datetime) -> WeatherResponse`, `wmo_to_condition(code: int, temp_c: float | None, wind_kmh: float | None) -> Condition`.

- [ ] **Step 1: Write failing tests:** `test_wmo_codes_map_to_conditions` (0 clear, 2 partly_cloudy, 45 fog, 61 rain, 65 heavy_rain, 71 snow, 95 thunderstorm), `test_extreme_heat_overrides_clear` (code 0 and temp >= 40 C gives `extreme_heat`), `test_hourly_starts_at_location_current_hour` (fixture with `timezone=Asia/Kolkata`, `now` in UTC: first hourly entry equals the current local hour), `test_hourly_across_dst_change` (fixture around a US DST change keeps 24 consecutive real hours), `test_null_fields_become_none` (`forecast_nulls.json` gives `uv_index is None` and no exception).
- [ ] **Step 2: Run** `pytest backend/tests/test_normalize.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement.** Request `timezone=auto`. Forecast fields: current (temperature_2m, apparent_temperature, relative_humidity_2m, is_day, weather_code, wind_speed_10m, wind_gusts_10m, wind_direction_10m, surface_pressure, precipitation), hourly (temperature_2m, weather_code, precipitation_probability, is_day, visibility, dew_point_2m, uv_index), daily (weather_code, temperature_2m_max/min, sunrise, sunset, uv_index_max, precipitation_sum, precipitation_probability_max). Air quality current: `us_aqi, pm2_5, pm10`; main pollutant is the higher of the two relative to their health thresholds. Use one shared `httpx.AsyncClient` with a 5 s timeout.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(weather): upstream client and normalization`.

### Task 4: Budget guard and rate limiters

**Files:**
- Create: `backend/app/limits/budget.py`, `backend/app/limits/ratelimit.py`
- Test: `backend/tests/test_limits.py`

**Interfaces:**
- Produces: `UpstreamBudget(limit: int, soft_ratio: float, clock)` with `record() -> None`, `allow() -> bool` (false once count >= `limit * soft_ratio`), count resets at UTC midnight. `SlidingWindowLimiter(max_calls: int, window_s: int, clock)` with `check(key: str) -> LimitResult(allowed: bool, retry_after_s: int)`. `DistinctCellsLimiter(max_cells: int, window_s: int, clock)` with `check(ip: str, cell: str) -> LimitResult`.

- [ ] **Step 1: Write failing tests:** `test_budget_blocks_at_80_percent` (record 7,999 allows; record 8,000 blocks), `test_budget_resets_at_utc_midnight`, `test_sliding_window_blocks_61st_request`, `test_sliding_window_isolates_ips`, `test_distinct_cells_blocks_31st_new_cell_but_allows_repeat_cell`.
- [ ] **Step 2: Run** `pytest backend/tests/test_limits.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement** with in-process deques and dicts, behind the interfaces above so a Redis version can replace them. Evict idle keys to bound memory.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(limits): upstream budget and per-IP limiters`.

### Task 5: Weather, air quality and search endpoints

**Files:**
- Create: `backend/app/services/weather_service.py`, `backend/app/routers/weather.py`, `backend/app/routers/places.py`
- Modify: `backend/app/main.py` (include routers)
- Test: `backend/tests/test_weather_api.py`

**Interfaces:**
- Consumes: Task 2 `Cache`, `cell_key`; Task 3 `OpenMeteoClient`, `normalize_forecast`; Task 4 limiters and `UpstreamBudget`.
- Produces: `GET /api/v1/weather?lat&lon&units=metric|imperial -> WeatherResponse`; `GET /api/v1/air-quality?lat&lon -> AirQualityResponse`; `GET /api/v1/places/search?q -> list[PlaceResult]`; errors `422` (bad coordinates, `q` shorter than 2 or longer than 80 chars), `429` (with `Retry-After`), `503 {"error":"busy","retry_after":n}`. `WeatherService.get_weather(lat: float, lon: float, units: str) -> WeatherResponse`.

- [ ] **Step 1: Write failing tests** (upstream faked with `respx`): `test_second_request_in_same_cell_hits_cache` (one upstream call for two nearby requests), `test_invalid_lat_lon_422` (`lat=91`, `lon=181`), `test_upstream_failure_serves_stale_with_flag` (warm cache expired, upstream 500, response `stale: true`), `test_budget_exhausted_cold_cache_returns_503_busy`, `test_budget_exhausted_warm_cache_still_200`, `test_search_query_length_limits`, `test_rate_limit_returns_429_with_retry_after`, `test_units_are_part_of_cache_key`.
- [ ] **Step 2: Run** `pytest backend/tests/test_weather_api.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement** the service order: limiter check, cache lookup (fresh returns), budget check, upstream call, cache set, stale fallback on upstream error. Add `Cache-Control: public, max-age=<ttl>, stale-while-revalidate=<ttl>` so Cloudflare can cache responses.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): weather, air quality and search endpoints`.

### Task 6: Security, origin lock and logging

**Files:**
- Create: `backend/app/security/origin.py`, `backend/app/security/headers.py`, `backend/app/observability/logging.py`
- Modify: `backend/app/main.py` (middleware order from `agents/ORCHESTRATOR.md`)
- Test: `backend/tests/test_security.py`

**Interfaces:**
- Produces: `OriginLockMiddleware` (when `origin_secret` is set, rejects requests lacking matching `X-Origin-Secret` with 403, except `/health`); `client_ip(request) -> str` (uses `CF-Connecting-IP` only when the origin secret matched, else the socket address); `SecurityHeadersMiddleware`; `configure_logging() -> None`; `redact_coords(event: dict) -> dict`.

- [ ] **Step 1: Write failing tests:** `test_request_without_secret_is_403_when_configured`, `test_spoofed_cf_header_ignored_without_secret`, `test_security_headers_present` (`X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security`, a `Content-Security-Policy` allowing the API and BigDataCloud), `test_cors_rejects_unknown_origin`, `test_logs_never_contain_precise_coordinates` (log a request with `lat=13.082712`; output contains only the rounded value).
- [ ] **Step 2: Run** `pytest backend/tests/test_security.py -v`. Expected: FAIL.
- [ ] **Step 3: Implement.** Cloudflare is configured to add the secret header (see `docs/DEPLOY.md`, Task 14).
- [ ] **Step 4: Run** the same command and the full `pytest backend/tests --cov=backend/app --cov-fail-under=80`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(security): origin lock, headers, redacted logging`.

**Gate 1:** `ruff check backend/ && mypy backend/app --ignore-missing-imports && pytest backend/tests --cov=backend/app --cov-fail-under=80`.

---

## Phase 2 - Frontend core

### Task 7: Frontend skeleton, API client, units and storage

**Files:**
- Create: `frontend/` (Vite React TS), `src/lib/api.ts`, `src/lib/units.ts`, `src/lib/storage.ts`, `src/pages/Home.tsx` (placeholder)
- Test: `src/lib/__tests__/{units,storage}.test.ts`

**Interfaces:**
- Produces: `fetchWeather(lat: number, lon: number, units: UnitSystem): Promise<WeatherResponse>`, `fetchAirQuality(...)`, `searchPlaces(q: string): Promise<PlaceResult[]>` (types mirror the backend schemas, nullable card fields are `number | null`); `defaultUnits(locale: string): UnitSystem` (`en-US`, `en-LR`, `my-MM` imperial, others metric); `formatValue(value: number | null, unit: string): string` returns `"—"` for null; `loadPlaces(): Place[]`, `savePlaces(p: Place[]): void` (swallow storage errors, cap at 8).

- [ ] **Step 1: Write failing tests:** `test_default_units_us_is_imperial`, `test_default_units_india_is_metric`, `test_format_value_null_is_dash`, `test_storage_survives_blocked_localstorage`.
- [ ] **Step 2: Run** `npm --prefix frontend test -- --run`. Expected: FAIL.
- [ ] **Step 3: Implement.** The API base URL comes from `VITE_API_URL`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): skeleton, api client, units, storage`.

### Task 8: Location, search and live refresh

**Files:**
- Create: `src/lib/geo.ts`, `src/lib/useWeather.ts`, `src/pages/SearchSheet.tsx`
- Test: `src/lib/__tests__/{geo,useWeather}.test.ts`

**Interfaces:**
- Produces: `getDeviceLocation(timeoutMs?: number): Promise<Coords | GeoError>`; `reverseGeocode(c: Coords): Promise<string | null>` (BigDataCloud client endpoint, returns null on any failure); `useWeather(place: Place | null)` returning `{ data, airQuality, status: 'loading'|'ready'|'stale'|'error', refresh() }`, polling every 600,000 ms, pausing while `document.hidden`, and refreshing on `visibilitychange` to visible.

- [ ] **Step 1: Write failing tests (fake timers):** `test_denied_permission_returns_geo_error_not_throw`, `test_polls_every_10_minutes`, `test_no_polling_while_hidden`, `test_refreshes_on_return_to_foreground`, `test_reverse_geocode_failure_returns_null`, `test_search_debounces_300ms`.
- [ ] **Step 2: Run** `npm --prefix frontend test -- --run`. Expected: FAIL.
- [ ] **Step 3: Implement.** Show the last cached forecast instantly on start, then update; the "updated X min ago" note appears when `stale`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): location, search, live refresh`.

### Task 9: Performance tiers and motion input

**Files:**
- Create: `src/lib/tier.ts`, `src/lib/motion.ts`
- Test: `src/lib/__tests__/{tier,motion}.test.ts`

**Interfaces:**
- Produces: `type Tier = 'high'|'medium'|'low'`; `detectTier(env: {cores: number; memoryGb?: number; reducedMotion: boolean; saveData: boolean; fps?: number}): Tier` (reduced motion or save-data gives `low`; fps under 40 drops one tier); `usePointerParallax(): {x: number; y: number}` (mouse, range -1 to 1, eased); `useTilt(): {state: 'idle'|'needs-permission'|'active'|'denied'|'unsupported'; request(): Promise<void>; x: number; y: number}` (iOS `DeviceOrientationEvent.requestPermission` only from a user tap; `denied` and `unsupported` fall back to slow automatic drift); `useParallax()` merges both and returns zeros when tier is `low` or reduced motion is on.

- [ ] **Step 1: Write failing tests:** `test_reduced_motion_forces_low`, `test_low_fps_drops_one_tier`, `test_tilt_needs_permission_on_ios_until_tap`, `test_tilt_denied_falls_back_to_drift`, `test_parallax_is_zero_in_low_tier`, `test_tilt_values_clamped_to_unit_range`.
- [ ] **Step 2: Run** `npm --prefix frontend test -- --run`. Expected: FAIL.
- [ ] **Step 3: Implement.** Smooth with a low-pass filter; throttle updates to animation frames.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): performance tiers, tilt and mouse parallax`.

---

## Phase 3 - Look and feel

### Task 10: Weather scenes

**Files:**
- Create: `src/scenes/sceneConfig.ts`, `src/scenes/SceneCanvas.tsx`, `src/scenes/layers/*`
- Test: `src/scenes/__tests__/sceneConfig.test.ts`

**Interfaces:**
- Consumes: Task 9 `Tier`, `useParallax`.
- Produces: `sceneFor(condition: Condition, isDay: boolean): SceneSpec` (gradient stops, layer list, particle kind and count per tier); `<SceneCanvas condition isDay tier />` rendering gradient, cloud, particle (rain, snow, stars, rays) and parallax layers; `low` tier is CSS gradient only; animation pauses when the tab is hidden.

- [ ] **Step 1: Write failing tests:** `test_every_condition_has_day_and_night_scene` (11 conditions x 2), `test_low_tier_has_no_particles`, `test_particle_count_scales_with_tier` (`high > medium > 0`), `test_scene_crossfades_between_conditions` (renders both during a 600 ms transition).
- [ ] **Step 2: Run** `npm --prefix frontend test -- --run`. Expected: FAIL.
- [ ] **Step 3: Implement** with Canvas 2D for particles (WebGL only if profiling needs it) and CSS transforms for parallax layers.
- [ ] **Step 4: Run** the same command. Expected: PASS. Then verify visually in a browser at phone and desktop sizes.
- [ ] **Step 5: Commit** `feat(web): animated weather scenes`.

### Task 11: Cards with signature animations

**Files:**
- Create: `src/cards/CardShell.tsx`, nine `*Card.tsx` (FeelsLike, Wind, Humidity, Uv, AirQuality, SunArc, Visibility, Pressure, Precipitation), `src/cards/format.ts`, plus hourly and 10-day components
- Test: `src/cards/__tests__/cards.test.tsx`

**Interfaces:**
- Consumes: Task 7 `formatValue`, Task 9 `Tier`.
- Produces: `<CardShell title icon tier>`; each card takes `{ value: number | null, tier: Tier, ... }`; `sunProgress(now: Date, sunrise: Date, sunset: Date): number` (0 to 1, clamped, 0 at night).

- [ ] **Step 1: Write failing tests:** `test_each_card_renders_dash_for_null` (nine cards), `test_sun_progress_clamps_before_sunrise_and_after_sunset`, `test_uv_label_bands` (0-2 Low, 3-5 Moderate, 6-7 High, 8-10 Very high, 11+ Extreme), `test_aqi_label_bands` (US AQI 0-50 Good ... 301+ Hazardous), `test_low_tier_renders_static_without_animation_props`, `test_wind_direction_label` (`0` N, `90` E, `225` SW).
- [ ] **Step 2: Run** `npm --prefix frontend test -- --run`. Expected: FAIL.
- [ ] **Step 3: Implement** the animations listed in `INITIAL.md` Module 6, using Framer Motion; `low` tier renders the final state with no motion, `medium` shortens durations. Frosted-glass style per `INITIAL.md`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): animated weather cards`.

### Task 12: Kid-and-puppy companion

**Files:**
- Create: `src/characters/moods.ts`, `src/characters/Companion.tsx`, `src/characters/assets/`, `docs/ASSETS.md`
- Test: `src/characters/__tests__/moods.test.ts`

**Interfaces:**
- Consumes: Task 3 `Condition`, Task 9 `Tier`.
- Produces: `type Mood = 'sunny_play'|'rain_splash'|'window_sad'|'night_sleep'|'idle'`; `moodFor(condition: Condition, isDay: boolean, tempC: number | null): Mood` (extreme_heat, thunderstorm, heavy_rain, snow with wind, or temperature outside -10 to 40 C gives `window_sad`; drizzle or rain gives `rain_splash`; night gives `night_sleep`; clear day or partly cloudy day gives `sunny_play`; else `idle`); `<Companion mood tier />` lazy-loads the Lottie file for that mood, pauses when off screen, renders nothing in `low` tier, falls back to a simple placeholder if the asset is missing.

- [ ] **Step 1: Write failing tests:** `test_mood_mapping_table` (one assertion per row above), `test_low_tier_renders_nothing`, `test_missing_asset_renders_placeholder`, `test_every_asset_has_docs_entry` (each file in `assets/` is listed in `docs/ASSETS.md` with source, author, licence, credit).
- [ ] **Step 2: Run** `npm --prefix frontend test -- --run`. Expected: FAIL.
- [ ] **Step 3: Implement.** Pick free-licence Lottie files from one collection where possible; record each in `docs/ASSETS.md`. The owner must approve the chosen set before it ships.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): weather-reactive companion characters`.

### Task 13: Responsive layout, PWA and credits

**Files:**
- Create: `src/pages/Home.tsx` (full), `src/pages/Settings.tsx`, `src/components/Credits.tsx`
- Modify: `vite.config.ts` (vite-plugin-pwa), `index.html`
- Test: `src/pages/__tests__/layout.test.tsx`, `frontend/e2e/responsive.spec.ts` (Playwright)

**Interfaces:**
- Produces: `layoutFor(width: number, segments: number): 'phone'|'tablet'|'foldable-split'|'desktop'` (under 600 phone; 600 to 1023 tablet; 1024 and up desktop; two viewport segments gives `foldable-split`, with no card crossing the fold); web manifest, icons, offline shell, last-forecast offline; `<Credits />` shows Open-Meteo CC BY 4.0 attribution and Lottie asset credits.

- [ ] **Step 1: Write failing tests:** `test_layout_breakpoints`, `test_foldable_split_keeps_cards_off_the_fold`, `test_credits_include_open_meteo_attribution`, e2e `no_horizontal_scroll_at_360_768_1280_and_fold_sizes`, e2e `offline_shows_last_forecast`.
- [ ] **Step 2: Run** `npm --prefix frontend test -- --run` and `npx playwright test`. Expected: FAIL.
- [ ] **Step 3: Implement** using Tailwind breakpoints plus the CSS `horizontal-viewport-segments` media feature for foldables; show the iOS "allow motion" button only when `useTilt().state === 'needs-permission'`.
- [ ] **Step 4: Run** the same commands. Expected: PASS. Check on real iPhone, Android, tablet and a foldable emulator.
- [ ] **Step 5: Commit** `feat(web): responsive layout, PWA, credits`.

**Gate 2:** `npm --prefix frontend run lint && npm --prefix frontend run type-check && npm --prefix frontend test -- --run`.

---

## Phase 4 - Production hardening

### Task 14: Deploy, CI, load test, docs

**Files:**
- Create: `backend/Dockerfile`, `.github/workflows/ci.yml`, `loadtest/k6-smoke.js`, `docs/{DEPLOY,SECURITY,RUNBOOK,LAYER-SCORECARD}.md`, `.env.example`
- Test: `loadtest/k6-smoke.js` thresholds

**Interfaces:**
- Consumes: all earlier tasks.
- Produces: container serving `uvicorn app.main:app` on `$PORT`; CI running ruff, mypy, pytest with coverage gate, frontend lint, type-check and tests; `docs/DEPLOY.md` with Cloudflare steps (proxy the API hostname, cache rule honoring `Cache-Control`, rate-limit rule 60 req/min per IP on `/api/*`, a transform rule adding `X-Origin-Secret`, bot-fight mode), origin host steps, and the Open-Meteo upgrade path (paid plan or self-hosting) if the daily budget regularly trips.

- [ ] **Step 1: Write the k6 script** with thresholds: `http_req_failed < 1%`, `http_req_duration p(95) < 500ms`, and a scenario sending 100+ requests/min from one IP that must see 429s while a second IP stays unaffected.
- [ ] **Step 2: Run** `docker compose build` and `k6 run loadtest/k6-smoke.js` against a local container. Expected: thresholds pass, cache hit ratio above 90% in the log summary.
- [ ] **Step 3: Write CI** and confirm it runs green on a pull request.
- [ ] **Step 4: Write docs.** `LAYER-SCORECARD.md` marks L03, L04 and L06 as N/A and scores the rest PASS or PARTIAL with manual steps listed (domain and DNS, Cloudflare rules, origin secret, uptime monitor on `/ready`, Sentry DSN).
- [ ] **Step 5: Commit** `chore: deploy, CI, load test, docs`.

**Final gate:** all gate commands, k6 smoke, secret scan, and the acceptance criteria in `INITIAL.md`.

---

## Open items for the owner

- Pick and approve the Lottie asset set (Task 12).
- Confirm the origin host and region at deploy time (Task 14); a billing account may be required even for free usage.
- The 10,000/day Open-Meteo cap means roughly 100 always-active locations with 30-minute forecast and air quality cache lifetimes (about 80 before the 8,000-call guard trips). With many distinct locations, cache lifetimes may need to grow; watch the budget counter after launch.
- If Atmos ever earns money (ads, subscriptions), Open-Meteo's free tier no longer applies and a paid plan or another source is required.
