# INITIAL.md - Define Your Product: Atmos

> Fill this out, then run `/generate-prp INITIAL.md`
> Anything left as default uses the values in `CLAUDE.md`.
> Items marked **(assumption)** are my proposals from the setup chat; the owner has not confirmed them. Items marked **(verify)** must be checked against the provider's current terms before launch.

---

## PRODUCT

**Name:** Atmos

**Description:** A free, public weather app that follows the device's location and keeps itself up to date. It reproduces the data and card layout of Apple Weather using free data sources. Full-screen weather scenes react to the phone's gyroscope (or the mouse on desktop), every card has its own small animation, and an original kid-and-puppy character reacts to the weather in the empty spaces (playing in the sun, splashing in mild rain, sad at the window in extreme weather). It must feel light and premium on PCs, iPhones, Android phones, tablets and foldables.

**Type:** Public web app (installable PWA) + thin API proxy. No AI feature in v1.

**Primary users:** The general public, anywhere in the world. Free to use, no account needed.

**Why it exists:** Apple Weather's polish and data depth, available to anyone on any device, at no cost to users.

**Delivery plan:** Website that installs like an app (PWA) first. Wrap into App Store / Google Play apps and home-screen widgets later, reusing the same code.

---

## TECH STACK

| Layer | Choice |
|-------|--------|
| Backend | FastAPI + Python 3.12, in a project-local virtual environment (thin proxy: fetch, cache, rate-limit, hide keys) |
| Frontend | React + TypeScript + Vite, installable PWA (service worker, offline last forecast) |
| UI | Tailwind + Framer Motion; painted video loops with poster fallback for the girl and puppy (Lottie was replaced); Canvas/WebGL (or CSS) for weather scenes |
| Database | None in v1 (stateless). Saved places and settings stay on the device (IndexedDB/localStorage) |
| Auth | None in v1 (anonymous public access) |
| LLM primary | None |
| LLM fallback | None |
| Payments | None |
| Weather data | Open-Meteo (forecast, air quality, geocoding), free, no key. Non-commercial use only, under 10,000 calls/day, CC BY 4.0 attribution required (checked Dec 2026) |
| Edge / CDN | Cloudflare free tier in front of the API: CDN cache, rate-limiting rules, bot protection |
| Backend host | Free-tier container host such as Google Cloud Run, final choice to be verified before PRP **(verify)** |
| Frontend host | Cloudflare Pages |

**Running-cost target:** $0 per month. If traffic outgrows free limits, the expected upgrade is a plan of about $5 per month.

---

## MODULES

### Module 1: Authentication (SKIPPED in v1)

Anonymous access only. L04 is marked N/A in the scorecard. Revisit when saved places must sync across devices.

---

### Module 2: AI Usage & Billing (SKIPPED in v1)

No AI feature, so no usage tracking. The L09 rate-limit work is still required, but it protects the weather API and the upstream data source, not LLM spend.

---

### Module 3: Weather Core

**Description:** Fetch, normalize and serve weather data shaped for the Apple-style cards.

**Data shown (v1):**
- Current temperature, condition, feels-like, high/low
- Hourly forecast for the next 24 hours
- 10-day forecast with high/low and condition
- Cards: feels-like, wind (speed, gust, direction), humidity (with dew point), UV index, air quality (AQI + main pollutant), sunrise and sunset, visibility, pressure, precipitation (amount and chance)

**Models:** None stored. Response schemas only (Pydantic v2).

**Endpoints:**
```
GET /api/v1/weather?lat=&lon=&units=   - Normalized forecast for a location (cached)
GET /api/v1/air-quality?lat=&lon=      - Air quality for a location (cached)
GET /api/v1/places/search?q=           - City search (geocoding, cached)
GET /health, /ready                    - Liveness and readiness
```

**Behaviour rules:**
- Coordinates are rounded to a ~0.1° grid (about 11 km) before caching. This makes the cache effective and avoids storing precise locations.
- Suggested cache lifetimes **(assumption)**: forecast 30 min, air quality 30 min, city search 24 h.
- If the upstream source fails or the daily budget is nearly used, serve the last cached answer and mark it as `stale: true`. The UI shows a small "updated X min ago" note.
- Never log precise coordinates.

---

### Module 4: Location & Search

**Description:** Use the device location, with a city search fallback.

**Behaviour:**
- Ask for browser location on first open. If denied or unavailable, show city search.
- Remember the last place and up to a few saved places on the device only.
- Refresh data quietly about every 10 minutes while the app is open, and again whenever the app returns to the foreground. Pause polling when the tab is hidden.
- Units (°C/°F, km/h/mph, etc.) default from the person's region, with a switch.
- Reverse geocoding (turning coordinates into a place name) uses BigDataCloud's free client-side endpoint, called from the browser only, so the server never sees precise coordinates. It has no key and a fair-use policy (checked Dec 2026).

**Pages:** `/` (main weather view), `/search` (city search sheet), `/settings` (units, motion level)

---

### Module 5: Weather Scenes & Motion

**Description:** Full-screen animated backgrounds that change with the weather and time of day, with depth effects driven by device tilt or the mouse.

**Scenes (minimum set):** clear day, clear night, partly cloudy, cloudy, fog, drizzle/rain, heavy rain, thunderstorm, snow, wind, extreme heat, with smooth transitions at dawn and dusk.

**Input behaviour:**
- Phones and tablets: gyroscope (DeviceOrientation). iPhone requires a one-time "allow motion" prompt triggered by a user tap, so provide a friendly button. If permission is denied, fall back to gentle automatic drift.
- Desktop: mouse movement shifts the layers (parallax).
- Respect `prefers-reduced-motion`: swap parallax and heavy effects for static or very gentle motion.

**Performance tiers (anti-"heavy" rule):**
```
High:   full particles + parallax + all card animations
Medium: fewer particles, parallax on, lighter card animations
Low:    CSS-only scene, no particles, minimal card animation
```
Tier is chosen automatically from device capability and a quick frame-rate check, and the person can override it in settings. Animations pause when the tab or element is off screen. Battery-saver mode drops one tier.

---

### Module 6: Card Animations

**Description:** Each card has a small signature animation, so the cards feel alive.

| Card | Animation idea |
|------|----------------|
| Feels-like | Thermometer fill easing to the value |
| Wind | Streaks flowing in the wind direction and speed |
| Humidity | Rising liquid fill |
| UV index | Glowing sun, intensity follows the index |
| Air quality | Drifting particle haze, density follows AQI |
| Sunrise / sunset | Sun moving along an arc to its current position |
| Visibility | Fog fading in and out |
| Pressure | Gauge needle settling |
| Precipitation | Falling drops sized to the amount |
| Hourly / 10-day | Staggered reveal and smooth scroll; temperature bar fills; condition icons move gently (the builder may animate only some where many are on screen) |

All card animations follow the performance tiers above, and stop when the person turns on "Pause animations" (Settings or the art panel).

---

### Module 7: Companion Characters

**Description:** An original kid-and-puppy pair shown only in empty screen space, reacting to the weather.

| Weather | Scene |
|---------|-------|
| Sunny | Playing among flowers |
| Mild rain | Splashing in puddles under an umbrella |
| Extreme weather (storm, heat wave, blizzard) | Kid sits sad at the window, puppy beside them |
| Night | Asleep or stargazing |
| Other conditions | Neutral idle (to be listed in the PRP) |

**Production route:** Painted art, one tall 3:4 picture per mood, each with a poster (still) and a seamless 4 to 8 s looping video. This replaces the earlier ready-made Lottie route; the Lottie player was removed. Prompts, tool candidates and export steps are in `docs/art/PROMPTS.md`.
- Moods: `sunny_play`, `rain_splash`, `window_sad`, `night_sleep`, `idle`. One character sheet comes first, and all five paintings are based on it so the girl and puppy stay the same.
- Only tools, plans or artists whose terms allow free use on a public website. Record the file, mood, how it was made, the terms, the required credit and the owner's approval date for each file in `docs/ASSETS.md`. The owner approves the tool and every finished file; nothing is signed up for or paid for without that approval.
- Budgets per mood: video at most 1.5 MB (MP4 H.264, WebM only if meaningfully smaller), poster at most 150 KB. Videos are muted, inline, with no sound track or controls.
- The poster shows first; the video loads after, for the current mood only, and fades in. Poster only for reduced motion, the Low tier, Data Saver, refused autoplay or any load error. The video pauses when the tab or panel is off screen, and with "Pause animations".
- Any mood without approved files shows our own drawn placeholder (`frontend/src/art/Placeholder.tsx`) on a painted-colour backdrop.
- Art must be swappable: the app asks for a "mood" and gets artwork, so files can be replaced by registering them in `frontend/src/art/manifest.ts` without touching other code.

---

### Module 8: PWA & Responsive Layout

**Description:** One codebase that adapts to every screen.

**Rules:**
- Desktop and wide screens (1024 x 620 and up): one no-scroll grid. The art panel sits at the left, and the tiles (hourly curve, 10-day, wind, UV, humidity, air quality, sun, precipitation and feels like, visibility and pressure) fill the rest, with the Open-Meteo attribution always visible. Nothing is clipped; when enlarged text cannot fit, the page scrolls instead.
- Phone: swipe pages with large-thumb targets and no vertical scroll on a page: the art and hero first, then groups of tiles, with dots, buttons and keyboard to move between pages. The attribution shows on every page. A portrait tablet shows the art above three pages.
- Foldable: viewport-segment media queries so nothing crosses the fold; the art sits on one side and the tile pages on the other, and it adapts when the device folds or unfolds.
- Mouse parallax on desktop and tilt on phones move the art slightly.
- Installable (manifest + icons), offline shell, last forecast available offline.
- Light and dark theme follow the system, scenes set the mood.

---

### Module 9: Dashboard (Not used)

No dashboard in v1.

---

## PLANS & LIMITS (L09)

One anonymous tier. No paid plans. All numbers are **(assumption)** until load-tested.

| Limit | Value |
|-------|-------|
| Requests per minute per IP (edge) | 60 |
| Search requests per minute per IP | 20 |
| Cache lifetime: forecast / air quality / search | 30 min / 30 min / 24 h |
| Upstream daily call budget guard | Stop fetching and serve cached data at 8,000 calls (80% of Open-Meteo's 10,000/day free limit, checked Dec 2026) |
| Distinct locations per IP | 30 new map cells per hour **(assumption)**, to stop one person burning the upstream budget |
| Per-IP burst protection | Short ban or challenge on repeated abuse (Cloudflare rules) |
| Maximum request size / query length | Small fixed caps, validated server-side |

**Provider spend cap:** None needed, since all sources are free. The upstream budget guard replaces it.

---

## PRODUCTION TARGETS (L11 + L13)

| Target | Value |
|--------|-------|
| Expected users at launch | 1,000 daily **(assumption)** |
| Peak concurrent users | 200 **(assumption)** |
| Cache hit rate target | 90%+ on weather endpoints |
| Uptime target | 99.9% |
| First usable screen on mid-range phone (4G) | Under 2 s from cache |
| RPO (max data loss) | Not applicable, no stored user data |
| RTO (max downtime) | 1 hour (redeploy from Git) |
| Region | Global via Cloudflare edge; origin region chosen closest to most users **(decide in PRP)** |

---

## MVP SCOPE

Must Have:
- [x] Public access, no login
- [ ] Device-location weather with live refresh, plus city search fallback
- [ ] Current, 24-hour and 10-day forecast
- [ ] Apple-style cards: feels-like, wind, humidity, UV, air quality, sunrise/sunset, visibility, pressure, precipitation
- [ ] Animation on every card
- [ ] Weather scenes with gyroscope (phones/tablets) and mouse (desktop) interaction
- [ ] Kid-and-puppy characters for sunny, mild rain, extreme weather and night
- [ ] Performance tiers and reduced-motion support
- [ ] Responsive layout for PC, phone, tablet and foldable
- [ ] Installable PWA with offline last forecast
- [ ] Edge rate limiting, caching and stale-data fallback

Not in v1 (planned later): rain radar map, severe weather alerts, push notifications, accounts and cross-device saved cities, store apps and home-screen widgets.

---

## ACCEPTANCE CRITERIA

- [ ] Weather matches a reference provider within normal forecast differences for 5 test cities
- [ ] Opens with device location; if denied, search works and the app is fully usable
- [ ] Data refreshes about every 10 minutes while open, with no polling when the tab is hidden
- [ ] Gyroscope effect works on iPhone (after the one-time prompt) and on Android; mouse parallax works on desktop; both fall back gracefully
- [ ] Sustained 60 fps scene on a recent phone and at least 30 fps on a low-end phone in its automatic tier
- [ ] `prefers-reduced-motion` turns off parallax and heavy animation
- [ ] Layout is correct at phone, tablet, foldable (folded and unfolded) and desktop sizes with no horizontal scroll, and no page scroll or clipped tile at 1024x620 and up
- [ ] One IP sending 100+ requests per minute is limited, other users are unaffected
- [ ] Cache hit rate of 90%+ in the load test, and the app serves stale data (with a notice) when the upstream is down
- [ ] No API key or precise coordinate appears in the frontend bundle, Git or logs
- [ ] 80%+ backend test coverage, frontend tests pass in CI
- [ ] Docker builds, `/health` and `/ready` return 200
- [ ] Open-Meteo attribution and the credit for every art file are shown in the app, and every art file has a complete row in `docs/ASSETS.md`
- [ ] Layers scored in `docs/LAYER-SCORECARD.md`, with L03, L04 and L06 marked N/A and the others PASS

---

## RUN

```bash
/generate-prp INITIAL.md
/execute-prp PRPs/atmos-prp.md
```
