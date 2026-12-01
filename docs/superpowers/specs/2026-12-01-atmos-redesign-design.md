# Atmos redesign: design

Date: 2026-12-01. Builds on the app at the end of Phase 3 (branch `build/atmos-v1`). `INITIAL.md` still applies except where this document changes it.

**[owner]** marks what the owner asked for or chose. **[call]** marks a choice made while writing this, which the owner can change.

## Intent
- **[owner]** The person should feel the weather through the girl and puppy first.
- **[owner]** The dashboard should not need scrolling. Tiles need different shapes so space is used well and the page does not read as a vertical stack.
- **[owner]** Visual references: (1) a bright dashboard with rounded tiles in mixed shapes; (2) a dark, spacious screen with a temperature curve and a day list; (3) a painted anime-style girl in a sunflower field with a puppy, in a tall frame.
- **[owner]** The girl and puppy move like a painted animation video, not a still picture.
- **[owner]** Tiles have small weather animations that make readings easy to understand.
- **[owner]** Keep the phone tilt (gyroscope) and mouse effects.

## Non-goals
- **[call]** No map, greeting or profile, notifications, accounts, or live tiles for other cities (all appear in reference 1).
- **[call]** No copying of the reference pictures. They guide style only; characters and artwork are new.
- No change to the backend, the data shown, location, search, saved places, settings, privacy behaviour or offline forecast.
- Deployment (Task 14) and the two known open fixes (cache freshness timing, app auto-update gap) are separate work.

## Anti-goals
A failure even if it works: tiles covering the girl or puppy; text that is hard to read; content clipped or unreachable to avoid scrolling; an app that feels heavy or waits for video before showing the weather; a girl or puppy who looks like a different character from one mood to the next.

## Approaches
**Layout.** A: tall art panel beside a grid of mixed-shape tiles. The art is never covered, and one tall picture can serve desktop and phone. B: full-screen art with translucent tiles. Most immersive, but covers the art and likely needs wide and tall art per mood. C: dark screen with the art in the centre. Closest to reference 2, but smaller art and crowded readings. **[owner] chose A.**

**Animation.** 1: a short painted video loop per mood. Closest to the wish; keeping characters consistent is hard. 2: one painting cut into layers and animated in code. Light, real depth, limited movement. 3: hired animator. Consistent, costs money. **[owner] chose 1.**

## Screens

### Desktop and landscape tablet
**[call]** "No scrolling" applies when the browser viewport is at least 1024 wide and 620 tall (a common laptop leaves about that height). At that size the page has no vertical or horizontal scroll, including the toolbar and the Open-Meteo attribution, which must stay visible. In a smaller window, or when browser zoom or enlarged text means content no longer fits, the page scrolls. It never clips content.

```
+--------------+---------------------------+-------------+
|              |  temperature curve, 24 h  |             |
|   ART PANEL  +-----+-----------+---------+   10 days   |
|  (tall, ~1/3)| UV  |   Wind    |Humidity |             |
|  place, temp |round|   wide    |  pill   |             |
|  condition,  +-----+-----+-----+---------+-------------+
|  high / low  |Air quality| Sunrise arc   | Rain, feels |
|              |           |               | Vis, press. |
+--------------+-----------+---------------+-------------+
```
Grid proportions follow the approved mockup; exact spans are the builder's. Shapes vary: wide, round, pill, tall. No two-column stack of equal boxes.

- Art panel: full height, with place, temperature, condition, high/low and the "Updated X min ago" note over a backing that keeps contrast at WCAG AA. The text must not cover the faces of the girl or puppy.
- Toolbar (search, settings, motion button when needed): **[call]** compact, without covering the art's subjects.
- Hourly: a temperature curve with time, condition icon and rain chance. **[call]** All 24 hours stay reachable; it may scroll sideways inside its own tile, by mouse, touch and keyboard.
- All 10 days visible without scrolling inside the tile.
- All current readings remain. Combined tiles (rain with feels-like, visibility with pressure) keep every value and each reading's own animation.
- Loading, error, location-denied and no-place states use the same frame with no scroll.

### Phone and portrait tablet (below 1024 wide)
**[call]** (proposed in chat, no objection raised) No vertical scrolling. The first page is the art with place, temperature, condition and high/low, filling most of the screen. Further pages of tiles are reached by swiping sideways, with page dots and buttons that also work by keyboard and screen reader. **[call]** On portrait tablets the art takes the top part and the tile pages sit below it. Very short viewports (landscape phones) and large text fall back to scrolling. The attribution is visible on every page.

### Foldables
**[call]** Unfolded with two side-by-side segments: art on one, the phone's swipe pages of tiles on the other, nothing crossing the fold, and scrolling only if content cannot fit. The desktop no-scroll grid applies to single screens only. Top-and-bottom folds get no special layout.

## Look
- **[call]** Light and dark follow the system. Light takes reference 1: bright, rounded tiles with a few soft accent colours. Dark takes reference 2: near-black, thin type, quiet borders.
- **[call]** The existing animated weather skies stay as the backdrop around the tiles, so Module 5 of `INITIAL.md` remains. They are muted enough that tiles and art stay the focus. (The approved mockup showed a plain background.)
- Text stays at WCAG AA over whatever is behind it.

## Tile animations
- Each reading keeps a small animation that shows its meaning (the table in `INITIAL.md` Module 6: wind flows in the wind's direction, liquid rises with humidity, and so on), redrawn to fit the new shapes.
- **[call]** Condition icons in the hourly and 10-day tiles move gently (sun turns, rain falls). Where many are on screen, the builder may animate only some to stay smooth.
- Performance tiers, reduced motion and pause-when-hidden rules stay as they are now.

## Girl and puppy

### Behaviour
- The existing five moods and their rules stay: `sunny_play`, `rain_splash`, `window_sad`, `night_sleep`, `idle`. The app asks for a mood and gets artwork, so art can be swapped without other changes.
- This replaces the ready-made Lottie route and its player, which is removed.
- Each mood has a poster (still) and a looping video. The weather and poster appear first; the video loads after, only for the current mood, and fades in. Videos are muted, inline, with no sound track or controls.
- Poster only: reduced motion, the low performance tier, Data Saver, autoplay refused (for example a phone's power saving mode) or any load error. This changes the old rule that the low tier hides the characters. **[owner]** accepted this in chat.
- The video pauses when the tab is hidden or the panel is off screen.
- Pause control: **[call]** one saved "pause animations" setting, reachable from Settings and the art panel, stops all self-running motion: the video, effects over the art, the weather sky, tile loops and condition icons (looping motion longer than five seconds needs a way to pause it, and a paused girl under falling rain would look broken). Movement that only answers the person's own tilt or mouse stays on. Reduced motion still turns off both, as now.

### Depth with tilt and mouse
The art moves slightly with the pointer or phone tilt, scaled up enough that no edge ever shows. Weather effects drawn in code in front of it (petals, rain, snow) move more. A flat video has no true depth between girl and puppy. There is still only one motion-input instance and one iOS "Allow motion" button.

### Asset requirements
- **[call]** One tall 3:4 composition per mood, with faces and action inside a central safe area, because the panel is cropped to different shapes. Text sits in the top part, so that area stays calm.
- **[call]** Seamless loop of 4 to 8 seconds. MP4 (H.264), with a WebM version if it is meaningfully smaller. Budgets: video at most 1.5 MB, poster at most 150 KB, per mood.
- **[call]** First make one character sheet (the girl and puppy: face, hair, clothes, colours), then base all five paintings on it.
- Files are served from our own site. They are not part of the install download. **[call]** The service worker may cache art that has been viewed, so it works offline; it still never caches API answers.
- `docs/ASSETS.md` records for each file: mood, how it was made (tool and plan, or artist), the terms that allow free use on a public website, required credit, and the owner's approval date. The automated check for this stays.

### Making the art
Open: no tool has been chosen, and nothing has been checked about free availability or licence terms. The builder writes the prompts for the character sheet, five paintings and five loops, and lists candidate tools with their terms. The owner approves a tool and each finished file; either the owner generates the files or the builder does with an approved tool. Nothing is signed up for, paid for or uploaded to an outside service without the owner's approval.

Art does not block the redesign. Until a mood has approved files, it shows the current drawn placeholder on a painted-colour backdrop. Dropping files in and registering them is all that is needed to switch a mood over. The video behaviour is tested with a small home-made test clip.

## Constraints
- The existing stack, `CLAUDE.md` rules, privacy behaviour and tests remain. No new paid service; running cost target stays $0.
- First usable screen under 2 s from cache on a mid-range phone, whether or not video has loaded.
- A future content security policy must allow media from our own site only.

## Success checks
- At 1024x620, 1280x640, 1366x650, 1440x780 and 1920x960, in light and dark, an automated browser test finds no page scroll and no clipped or overlapping tile content, with long place names, long translated-length text, imperial units, missing values and the stale note.
- Phone sizes (360x640 and up): no vertical scroll on any page of tiles; every reading reachable by swipe, buttons, keyboard and screen reader.
- Fold emulation: nothing crosses the fold.
- With animations paused, nothing moves by itself.
- Whether every tile fits at 1024x620 is proved early in the build, before the rest depends on it.
- Poster appears without the video; each poster-only case above works.
- The owner reviews screenshots, then the running app, and judges the feel. Real-device checks (including iPhone tilt and autoplay) remain manual.

## Documents to update
`INITIAL.md` Modules 6, 7 and 8 (and its acceptance lines about Lottie), `docs/ASSETS.md`, and the stack lines in `CLAUDE.md` that name Lottie.

## Left to the builder
Exact grid spans and breakpoints between the sizes given, colour values, type, how the curve is drawn, swipe implementation, how parallax is shared with the art panel, file layout.
