# Atmos Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Atmos screen into an art-led dashboard that needs no page scrolling, with painted video loops of the girl and puppy.

**Architecture:** Keep the data layer, routes and existing card components; change how they are laid out and shaped. A new art panel replaces the hero and companion slot, plays a poster-then-video asset per mood, and takes its parallax values from the single `useParallax` that `SceneCanvas` already owns. One saved "pause animations" flag reaches every self-running animation.

**Tech Stack:** React, TypeScript, Vite, Tailwind, framer-motion, vite-plugin-pwa, Vitest, Playwright (installed Edge). No new dependency; `lottie-web` is removed.

**Spec:** `docs/superpowers/specs/2026-12-01-atmos-redesign-design.md` (read it with this plan; `INITIAL.md` applies where the spec is silent).

## Global Constraints

- All paths are under `frontend/` unless they start with `docs/` or are a root file. `backend/` is not touched.
- No-scroll applies at viewport >= 1024 wide and >= 620 tall. When content cannot fit, the page scrolls; it never clips.
- Open-Meteo attribution stays visible: always on the grid layout, and on every swipe page.
- No map, greeting, profile, notifications, accounts or other-city tiles. No reference picture or third-party art enters the repo.
- Every current reading stays, each with its own animation and its `—` empty state.
- Light and dark follow the system. Text is WCAG AA over whatever is behind it.
- Reduced motion and the performance tiers behave as now. Exactly one `useParallax` call and one "Allow motion" button.
- Art budgets per mood: video <= 1,500,000 bytes, poster <= 150,000 bytes. 3:4. Loop 4 to 8 s. Muted, inline, no controls.
- The service worker never caches API or BigDataCloud answers. Art is never precached.
- Privacy behaviour is unchanged: no precise coordinates stored, logged or sent to our server.
- CLAUDE.md: no `any`, no `console.log`, no `dangerouslySetInnerHTML`.
- Each task: failing test first. Before each commit: `npm run lint`, `npm run type-check`, `npm test -- --run`, `VITE_API_URL=https://api.example.com npm run build`, `npm run test:e2e`, all warning-free. Commit lines end with the session's attribution line. Never push.

## Review Focus

1. Enlarged text or 150% zoom at 1366x650: the page starts scrolling; no tile content is cut off or overlaps (Task 1).
2. Longest realistic strings in the smallest tiles (a 60-character place name, "Unhealthy for sensitive groups", imperial values, all values missing): fully readable, nothing clipped (Task 2).
3. Browsers request video in byte ranges: with the service worker active, art still plays; offline it plays from cache or shows the poster, never a blank panel (Task 5).
4. Mood changes while a video is still loading: the earlier video never appears under the new mood (Task 5).
5. Rotating or resizing between swipe pages and grid, on a later page: no blank screen, the page indicator is right, and keyboard focus is never on something off screen (Task 6).

## File Structure

| File | Responsibility |
|---|---|
| `src/pages/Dashboard.tsx`, `dashboard.css` (new) | Places tiles: grid areas, swipe pages, fold. Replaces `HomeLayout` and `Cards` from `Home.tsx` |
| `src/lib/layout.ts` | `layoutFor` returns `'pages' \| 'grid' \| 'fold'` |
| `src/theme.css` (new) | Light and dark dashboard tokens |
| `src/cards/CardShell.tsx`, `cards.css` | Tile shapes and compact sizes |
| `src/cards/HourlyForecast.tsx`, `hourlyCurve.ts` (new) | Temperature curve |
| `src/cards/DailyForecast.tsx`, `ConditionIcon.tsx` | Compact rows, moving icons |
| `src/art/ArtPanel.tsx`, `art.css` (new) | Hero text over art, parallax layers, front weather effects |
| `src/art/ArtPlayer.tsx`, `manifest.ts` (new, replaces `characters/Companion.tsx` and `characters/manifest.ts`) | Poster, video, fallbacks |
| `src/lib/paused.ts` (new) | The pause flag |
| `public/art/` (new) | Approved art files, empty for now |

---

### Task 1: No-scroll grid frame (prove the fit first)

**Files:** Create `src/pages/Dashboard.tsx`, `src/pages/dashboard.css`, `e2e/fit.spec.ts`. Modify `src/pages/Home.tsx`, `home.css`, `src/lib/layout.ts`, `src/pages/__tests__/layout.test.tsx`, `e2e/responsive.spec.ts`.

**Interfaces:**
- Produces: `layoutFor(width: number, height: number, segments: number): 'pages' | 'grid' | 'fold'` (segments >= 2 gives `fold`; width >= 1024 gives `grid`; else `pages`; a grid viewport shorter than 620 is still `grid` and simply scrolls).
- Produces: `type TileId = 'art'|'hourly'|'daily'|'uv'|'wind'|'humidity'|'air'|'sun'|'rainFeels'|'visPressure'`; `<Dashboard layout tiles={Record<TileId, ReactNode>} footer={ReactNode} />`; each tile is wrapped in an element with `data-tile={id}`.

Grid areas at >= 1024 wide:

```
"art hourly hourly hourly daily"
"art uv     wind   humidity daily"
"art air    sun    sun      rainFeels"
"art air    sun    sun      visPressure"
"art footer footer footer   footer"
```
Columns about `1.9fr 1fr 1.25fr 1fr 1.5fr`; rows about `1.25fr 1fr .55fr .55fr auto`. Inside `@media (min-width:1024px) and (min-height:620px)` the grid has `min-height:100dvh` and rows `minmax(min-content, …)`; never a fixed `height` with `overflow:hidden`, so oversized content makes the page scroll. In this task `art` holds the existing hero and `Companion`; `rainFeels` and `visPressure` each hold two existing cards side by side. Settings button, search and the motion slot sit compactly at the top of the art tile.

- [ ] **Step 1: Failing tests.** `layout.test.tsx`: `layoutFor(1023,800,1)==='pages'`, `(1024,620,1)==='grid'`, `(1024,500,1)==='grid'`, `(800,700,2)==='fold'`, `(NaN,700,1)==='pages'`. `e2e/fit.spec.ts` `grid_needs_no_page_scroll` for sizes 1024x620, 1280x640, 1366x650, 1440x780, 1920x960, in light and dark: `scrollWidth<=clientWidth` and `scrollHeight<=clientHeight` on `document.documentElement`; every `[data-tile]` box is inside the viewport; no two boxes overlap; inside each tile no element with text has its box outside the tile box and no non-scroll element has `scrollHeight > clientHeight + 1`; the attribution link is inside the viewport.
- [ ] **Step 2:** `enlarged_text_scrolls_instead_of_clipping`: at 1366x650 set `html { font-size: 150% }`; the clipping and overlap assertions above still hold (page scroll allowed).
- [ ] **Step 3:** Run `npm test -- --run` and `npm run test:e2e`. Expected: the new tests FAIL.
- [ ] **Step 4:** Implement. Cards may be shrunk here with temporary compact CSS; Task 2 shapes them properly. If any size cannot fit all readings legibly (body text no smaller than 12 px), stop and report which, with a screenshot.
- [ ] **Step 5:** All checks pass. Commit `feat(web): no-scroll dashboard frame`.

### Task 2: Theme and tile shapes

**Files:** Create `src/theme.css`. Modify `src/cards/CardShell.tsx`, `cards.css`, the nine `*Card.tsx`, `src/cards/__tests__/cards.test.tsx`, `src/pages/home.css`, `dashboard.css`, `settings.css`, `sheet.css`, `src/scenes/scene.css`, `e2e/fit.spec.ts`.

**Interfaces:**
- Produces: `CardShellProps.shape?: 'rect' | 'round' | 'wide' | 'pill'` (default `rect`), reflected as `data-shape`. `wide` prop is replaced by `shape="wide"`.
- Shapes: UV `round`, Wind `wide` (dark accent), Humidity `pill`, others `rect`. Pairs share one tile surface.
- Light: bright near-opaque tiles, radius about 20 px, soft accents (pale blue humidity, pale lime air quality, navy wind). Dark: near-black tiles `#1b1d22`-like, thin large numerals, 1 px quiet borders. Replaces the frosted-glass look. Sky stays behind, muted by a theme-dependent overlay of at least 0.35 opacity.

- [ ] **Step 1: Failing tests.** `each_card_reports_its_shape`; extend the existing numeric contrast test so every ink token on every tile surface (both themes, each accent, composited over the lightest and darkest sky colours) is >= 4.5; e2e `long_and_missing_values_fit`: mock a 60-character place name, AQI 180, imperial units, then an all-null payload, then a stale cached forecast over two days old, and run the Task 1 clipping assertions at 1024x620 and 1440x780.
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Implement. Each card keeps its existing animation, resized to the shape; a round or pill outline must not cut off text. Long place names wrap to two lines, then ellipsis with the full name in `title` and accessible text.
- [ ] **Step 4:** All checks pass; screenshot both themes at 1366x650 over clear, snow, fog and night, and look at them.
- [ ] **Step 5:** Commit `feat(web): dashboard theme and tile shapes`.

### Task 3: Temperature curve, compact days, moving icons

**Files:** Create `src/cards/hourlyCurve.ts`, `src/cards/__tests__/hourlyCurve.test.ts`. Modify `HourlyForecast.tsx`, `DailyForecast.tsx`, `ConditionIcon.tsx`, `cards.css`, `cards.test.tsx`, `e2e/fit.spec.ts`.

**Interfaces:**
- Produces: `curvePoints(temps: (number|null)[], height: number, step: number): ({x:number;y:number}|null)[]` (x = `step*i + step/2`; highest temp at top with 8 px margin; all equal gives the middle; null gives null); `curvePath(points): string` (smooth segments; a null breaks the line; fewer than two adjacent points draws nothing; never contains `NaN`).
- `ConditionIcon` gains `animate?: boolean`. Animated only when `animate` and card motion is not `none`: hourly first 6 items, daily today only.

- [ ] **Step 1: Failing tests:** `curve_puts_highest_temp_at_top`, `curve_flat_day_is_centred`, `curve_breaks_at_missing_values` (no `NaN` in the path for `[1,null,3]`, `[null]`, `[]`), `hourly_keeps_24_items_with_time_icon_temp_and_rain_label`, `icons_do_not_animate_in_low_tier`; e2e `hourly_strip_scrolls_inside_its_tile_by_keyboard` and `all_ten_days_visible_at_1024x620`.
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Implement. The curve is one decorative `aria-hidden` SVG behind the existing list items, which keep all the text. Existing "Now" and today-in-location-zone rules stay.
- [ ] **Step 4:** All checks pass.
- [ ] **Step 5:** Commit `feat(web): temperature curve and compact forecast tiles`.

### Task 4: Art panel and depth

**Files:** Create `src/art/ArtPanel.tsx`, `src/art/art.css`, `src/art/__tests__/ArtPanel.test.tsx`. Modify `src/scenes/SceneCanvas.tsx`, `src/pages/Home.tsx`, `dashboard.css`, `src/characters/companion.css`.

**Interfaces:**
- Produces: `SceneCanvasProps.parallaxTarget?: HTMLElement | null`: SceneCanvas writes `--scene-x` and `--scene-y` onto it as it does onto `.scene`, without re-rendering its owner, and removes them on cleanup.
- Produces: `<ArtPanel mood condition isDay tier header={ReactNode} toolbar={ReactNode} ref />` rendering, back to front: painted-colour backdrop for the mood, art (the existing `Companion` for now), front weather effects (reusing `ParticleLayer` with `sceneFor(condition,isDay).particle`, plus petals for `sunny_play`), a text backing, then header text and toolbar.
- Depth: art layer scaled 1.06 and translated up to 2% by the variables; effects layer up to 5%.

- [ ] **Step 1: Failing tests:** `scene_writes_parallax_to_the_target_and_cleans_up`; `art_panel_low_tier_has_no_front_effects`; `useParallax` still called in exactly one non-test file; e2e `art_edges_never_show_at_full_tilt` (set both variables to 1 and to -1; the art box still covers the panel).
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Implement. Header text: place, temperature, condition, high/low, stale note and the loading, error and no-place states now living in `Hero`. It sits in the top area; the bottom 60% of the panel stays free of text. Extend the veil contrast test to the art backing. At 1024x620 the no-place buttons must fit.
- [ ] **Step 4:** All checks pass.
- [ ] **Step 5:** Commit `feat(web): art panel with tilt and mouse depth`.

### Task 5: Painted video player (replaces Lottie)

**Files:** Create `src/art/ArtPlayer.tsx`, `src/art/manifest.ts`, `src/art/__tests__/{ArtPlayer,assets}.test.ts(x)`, `public/art/.gitkeep`, `e2e/art.spec.ts`, `e2e/clip.ts`. Move `Placeholder.tsx` to `src/art/`. Delete `src/characters/{Companion.tsx,manifest.ts,assets/}` and their tests (keep `moods.ts` and its mapping tests). Modify `ArtPanel.tsx`, `components/Credits.tsx`, `vite.config.ts`, `package.json` (remove `lottie-web`), `docs/ASSETS.md`.

**Interfaces:**
- Produces: `interface ArtAsset { poster: string; mp4: string; webm?: string; focus?: string }` (paths beginning `/art/`; `focus` is a CSS object-position, default `50% 60%`); `manifest: Partial<Record<Mood, ArtAsset>> = {}`; `interface Credit { file: string; mood: Mood; madeWith: string; terms: string; credit: string }`; `credits: Credit[] = []`.
- Produces: `<ArtPlayer mood tier asset? />` (`asset` defaults to `manifest[mood]`).

Rules: no asset gives the drawn placeholder. With an asset: poster `<img>` first; the `<video muted loop playsInline preload="auto">` is added only after the poster has loaded and fades in on its `playing` event. No video element at all when reduced motion, tier `low` or `navigator.connection.saveData`. `play()` rejection or a video error leaves the poster. A poster error shows the placeholder. Pause when hidden or off screen (`useRunning`). A new mood remounts the player. The media is `aria-hidden`. Low tier now shows the poster or placeholder instead of nothing.

`vite.config.ts`: `globIgnores: ['art/**']` replaces the lottie rule; one `runtimeCaching` entry only, matching same-origin paths starting `/art/`: `CacheFirst`, cache `atmos-art`, `rangeRequests: true`, `cacheableResponse: {statuses:[200]}`, expiry 20 entries. Because a ranged `<video>` request returns 206, which is not cached, the player also fetches the whole video file once after playback starts so the cache holds a 200. Navigation fallback denylist adds `/^\/art\//`.

`docs/ASSETS.md` columns: `file | mood | made with | terms allowing public use | required credit | owner approval date`.

- [ ] **Step 1: Failing unit tests:** `shows_placeholder_without_asset`; `poster_comes_before_video`; `no_video_for_reduced_motion_low_tier_or_save_data`; `play_refusal_keeps_poster`; `video_error_keeps_poster`; `poster_error_shows_placeholder`; `late_video_of_old_mood_never_appears`; `pauses_when_hidden`; assets test: every file in `public/art/` (except `.gitkeep`) has a complete row, is within budget, and every manifest path exists, proven with fixtures for undocumented, incomplete and oversize files.
- [ ] **Step 2:** `e2e/clip.ts` records a 1 s WebM from a canvas with `MediaRecorder` in the test browser and serves it, with byte-range support, through request routing against a test-only manifest override (`window.__atmosArt`, read only when `import.meta.env.MODE === 'e2e'`, built with that mode for this spec). `e2e/art.spec.ts`: `video_plays_after_poster`, `art_still_shows_offline_with_service_worker`, `service_worker_still_caches_no_api_answer`.
- [ ] **Step 3:** Run; expected FAIL.
- [ ] **Step 4:** Implement. Confirm the production build contains no `__atmosArt` string and no `lottie` chunk.
- [ ] **Step 5:** All checks pass; `npm audit` clean. Commit `feat(web): painted video art player, remove lottie`.

### Task 6: Swipe pages and foldables

**Files:** Modify `Dashboard.tsx`, `dashboard.css`, `layout.ts`, `layout.test.tsx`, `src/pages/__tests__/Home.test.tsx`, `e2e/fit.spec.ts`, `e2e/responsive.spec.ts`.

**Interfaces:**
- Consumes: Task 1 `Dashboard`, `TileId`, `layoutFor`.
- Produces: `PHONE_PAGES: readonly (readonly TileId[])[] = [['art'], ['hourly','wind','uv','humidity'], ['daily'], ['air','sun','rainFeels','visPressure']]`. Portrait tablet (>= 600 wide, taller than wide): `art` stays on top and the other three pages swipe below it. `fold`: `art` on one segment, those three pages on the other.

Pages use CSS scroll snap. Dots plus Previous and Next buttons (44 px targets, labelled, current page announced). Focusing something on another page brings that page into view. When the layout changes, the page index is clamped and the current page scrolled into place. Each page shows the attribution. Content that cannot fit a page (landscape phone, large text) scrolls vertically within the document.

- [ ] **Step 1: Failing e2e tests:** `phone_pages_need_no_vertical_scroll` (360x640, 390x844), `portrait_tablet_needs_no_scroll` (820x1180), `every_reading_reachable_by_buttons_and_keyboard`, `nothing_crosses_the_fold` (existing emulation), `rotate_on_last_page_keeps_it_valid` (390x844 page 4, to 1366x650, back), `landscape_phone_scrolls_without_clipping` (844x390).
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Implement without a carousel library.
- [ ] **Step 4:** All checks pass.
- [ ] **Step 5:** Commit `feat(web): swipe pages and foldable dashboard`.

### Task 7: Pause control

**Files:** Create `src/lib/paused.ts`, `src/lib/__tests__/paused.test.tsx`, `e2e/pause.spec.ts`. Modify `src/lib/settings.ts` and its test, `pages/Settings.tsx`, `art/ArtPanel.tsx`, `art/ArtPlayer.tsx`, `cards/CardShell.tsx`, `scenes/SceneCanvas.tsx`, `scenes/layers/ParticleLayer.tsx`, `scenes/scene.css`, `cards/cards.css`, `art/art.css`.

**Interfaces:**
- Produces: `Settings.paused: boolean` (default `false`; a stored non-boolean reads as `false`); `PausedContext` and `usePaused(): boolean` in `lib/paused.ts`; art panel button labelled "Pause animations" / "Play animations" with `aria-pressed`.

Paused stops: video (stays on its current frame; a video not yet loaded is not added), front effects, sky particles, clouds and lightning, tile loops and icons (through `useRunning`). One-off settle transitions jump to their end. Tilt and mouse parallax stay on; automatic tilt drift stops.

- [ ] **Step 1: Failing tests:** `paused_setting_round_trips_and_rejects_junk`, `useRunning_is_false_when_paused`, `particles_do_not_schedule_frames_when_paused`; e2e `nothing_moves_by_itself_when_paused` (rain scene: after pausing, `document.getAnimations()` has none in state `running`, and two screenshots 700 ms apart are identical) and `pause_survives_reload`.
- [ ] **Step 2:** Run; expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** All checks pass.
- [ ] **Step 5:** Commit `feat(web): pause animations control`.

### Task 8: Art briefs, documents, screenshots

**Files:** Create `docs/art/PROMPTS.md`. Modify `INITIAL.md` (Modules 6, 7, 8, acceptance lines naming Lottie, tech-stack UI row), `CLAUDE.md` (L01 row), `docs/ASSETS.md`, `e2e/shots.spec.ts`.

`PROMPTS.md` holds: one character-sheet prompt; five painting prompts (one per mood, 3:4, calm top area, subjects in the central safe area, original characters, no artist or studio names); five loop prompts (4 to 8 s, seamless, locked camera); export steps to the budgets; and a table of candidate image and video tools with free limits and public-website terms, each row quoting and linking the tool's own terms page with the date read, marked "not confirmed" where the page does not say. No sign-up, upload or generation happens in this task.

- [ ] **Step 1:** Write the documents. Check: `grep -ni lottie INITIAL.md CLAUDE.md docs/ASSETS.md` finds only statements that it was replaced.
- [ ] **Step 2:** Update `shots.spec.ts`; capture grid (light, dark; clear, rain, snow, night, stale, error, no place), phone pages, tablet, fold and paused. Look at every shot and fix what is wrong.
- [ ] **Step 3:** All checks pass, plus `npm audit`.
- [ ] **Step 4:** Commit `docs: art briefs and redesign documents`.

**Gate:** all per-task checks run by the controller, then stop and show the owner screenshots.
