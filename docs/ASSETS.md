# Assets

## Third-party assets

**None yet.** The girl-and-puppy drawings in `frontend/src/art/Placeholder.tsx` are original SVG made for Atmos, shown until approved painted art replaces them. No image, video or artwork from anyone else is in the app, and none has been approved.

The Lottie route and its player (`lottie-web`) were replaced by painted video loops and removed.

## Rules for adding art

1. **Free for public use.** The terms of the tool, plan or artist must allow free use on a public website. Read the terms for that exact plan; a "free" label on a listing is not enough.
2. **One consistent character.** Every mood is based on the same character sheet, so the girl and puppy look the same in every mood. A mood without approved files keeps its drawn placeholder.
3. **Owner approval before shipping.** No file is committed to a release until the owner has approved it. Record the date of that approval.
4. **Format and budget, per mood.** One poster (WebP, JPEG, PNG or AVIF, at most 150,000 bytes) and one looping video (MP4 H.264, at most 1,500,000 bytes), plus a WebM only if it is meaningfully smaller (same budget). 3:4, a seamless 4 to 8 s loop, muted with no sound track, faces and action in the central safe area, a calm top part for the text.

## Files

One row for each file in `frontend/public/art/`. Every column is required: write "None" if the terms ask for no credit. Moods: `sunny_play`, `rain_splash`, `window_sad`, `night_sleep`, `idle`. Dates are YYYY-MM-DD. A test (`frontend/src/art/__tests__/assets.test.ts`) fails if a file has no complete row, is over its budget, or if the manifest names a file that is not there.

| file | mood | made with | terms allowing public use | required credit | owner approval date |
|------|------|-----------|---------------------------|-----------------|---------------------|

## How to add a mood's art

1. Put the poster and video in `frontend/public/art/` (served from our own site at `/art/`; never part of the install download, cached by the service worker once viewed).
2. Add a row above for each file.
3. In `frontend/src/art/manifest.ts`, add the mood's asset (`idle: { poster: '/art/idle.webp', mp4: '/art/idle.mp4', focus: '50% 60%' }`) and one entry per file in `credits`, which the in-app credits show.
