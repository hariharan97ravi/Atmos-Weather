# Assets

## Third-party assets

**None yet.** The kid-and-puppy drawings in `frontend/src/characters/Placeholder.tsx` are original SVG made for Atmos. No Lottie file, image or artwork from anyone else is in the app, and none has been approved.

The player that would show a Lottie file, `lottie-web` (MIT licence), is a code dependency, not artwork.

## Rules for adding one

1. **Free for public use.** The licence must allow free use in a public app. Read the licence of that exact file at its source; a "free" label on a listing is not enough.
2. **One consistent collection.** Take the characters from one artist or collection, so the kid and puppy look the same in every mood. A mood with no good match keeps its built-in drawing.
3. **Owner approval before shipping.** No file is committed to a release until the owner has approved it. Record the date of that approval.
4. Open the JSON before adding it. It must not load images, fonts or anything else from another site.

## Files

One row for each file in `frontend/src/characters/assets/`. Every column is required: write "None" if the licence asks for no credit. Moods: `sunny_play`, `rain_splash`, `window_sad`, `night_sleep`, `idle`. Dates are YYYY-MM-DD. A test fails if a file has no complete row.

| file | mood | source | author | licence | required credit | owner approval date |
|------|------|--------|--------|---------|-----------------|---------------------|

## How to add a file

1. Put the JSON in `frontend/src/characters/assets/`.
2. Add its row above.
3. In `frontend/src/characters/manifest.ts`, add a loader (`idle: () => import('./assets/name.json')`) and the matching entry in `credits`, which the in-app credits show.
