# Art briefs for the girl and puppy

**Owner decision 2026-12-02:** the owner approved the candidate tools in section 6 for use, and will generate the files from these prompts. Each finished file still needs its own approval and a complete row in `docs/ASSETS.md` before it ships. The owner's computer has a 4 GB graphics card, too small for the local video models (Wan 2.2 asks for 24 GB), so use a hosted tool whose terms for the exact plan allow free public use.

Nothing here has been run. No tool has been chosen, signed up for, paid for or sent anything. The owner approves a tool first (see "Tools"), then each finished file (see "Owner checklist").

Rules for every prompt: the characters are new and original. Prompts name no artist, studio, franchise or existing character. The look is a tall painterly anime-style illustration: soft brush texture, warm light, a blue sky with soft clouds, drifting petals.

## 1. Character sheet (make this first)

All five paintings are based on the picture this makes, so the girl and puppy stay the same in every mood. Keep the approved sheet and feed it back in as the reference for every later picture, if the tool allows a reference image.

> Character design sheet, painterly anime style, plain pale background, full-body front, side and three-quarter views of the same two characters, plus four face close-ups (happy, calm, sad, asleep). Character one: a girl of about ten, round friendly face, large warm brown eyes, rosy cheeks, shoulder-length dark chestnut hair with a short side fringe and one small loose strand, wearing a wide-brimmed straw hat with a pale yellow ribbon, a knee-length white sleeveless sundress with a soft scoop neck, and tan sandals; when it rains she wears a yellow raincoat, red umbrella and yellow boots; at night a lilac pyjama set. Character two: a small corgi-like puppy, cream-and-caramel fur, white chest and muzzle, large upright ears with caramel inside, short legs, tiny stubby tail, a small red collar. Colour palette: sunflower yellow, sky blue, warm white, leaf green, chestnut brown, coral accents. Clean line, soft watercolour shading, consistent proportions, no text, no logo, no watermark.

## 2. Paintings, one per mood

Shared for all five: 3:4 portrait (for example 1536 x 2048). The top third is calm (sky, soft colour, no faces, no busy detail) because the app puts the place name and temperature there. The girl, the puppy and the action stay inside the central safe area (middle 60% of the width, between 35% and 90% of the height), because the panel is cropped to different shapes. Same two characters as the approved character sheet. No text, no letters, no watermark.

The app's own drawn placeholders (`frontend/src/art/Placeholder.tsx`) show the story for each mood; the paintings should tell the same one.

**sunny_play** (placeholder: arms up among flowers, a butterfly, puppy beside her)
> Tall 3:4 painterly anime illustration. The girl in the straw hat and white sundress runs joyfully toward the viewer through a sunflower field, arms open, laughing; the corgi-like puppy bounds beside her, tongue out. Blue sky with soft clouds, warm golden light, drifting petals, a yellow butterfly. Calm bright sky in the top third. Characters and flowers in the lower two thirds, centred.

**rain_splash** (placeholder: yellow raincoat, red umbrella, puddle splash, puppy beside her)
> Tall 3:4 painterly anime illustration. The girl in a yellow raincoat and boots holds a red umbrella and jumps in a puddle, delighted, water splashing; the puppy splashes beside her with wet ears. Soft grey-blue rain sky, thin rain streaks, glossy wet ground with reflections, cool light with a warm spot on the characters. Calm, evenly grey sky in the top third. Characters centred in the lower two thirds.

**window_sad** (placeholder: sad at a window, puppy beside her; used for storms and extreme weather)
> Tall 3:4 painterly anime illustration. Inside a cosy room, the girl in her white dress sits on a window seat with her knees up and her chin on her arms, looking out at a stormy sky with a worried, sad face; the puppy rests its head on her lap, ears drooped. Rain on the glass, dim blue-grey light from the window, a warm lamp glow. Dark calm window and wall area in the top third. Characters centred in the lower two thirds.

**night_sleep** (placeholder: asleep under a crescent moon and stars)
> Tall 3:4 painterly anime illustration. The girl in lilac pyjamas and the puppy curled up asleep together on a blanket on soft grass, a small pillow under her head, peaceful faces. Deep blue night sky, a large crescent moon, many small stars, a few fireflies, cool moonlight with warm skin tones. Open starry sky with the moon in the top third (the moon may sit at the top, clear of the text). The girl and puppy are small and low, with their heads no higher than about 35% down from the top and their bodies ending about 90% down, centred. The rest of the sky stays open above them.

**idle** (placeholder: neutral calm pose with the puppy)
> Tall 3:4 painterly anime illustration. The girl in the straw hat and white sundress stands calmly on a grassy hill path, holding her hat with one hand, a gentle half-smile; the puppy sits beside her looking up at her. Light overcast sky with soft clouds, even gentle light, a few petals drifting. Calm pale sky in the top third. Characters centred in the lower two thirds.

## 3. Loops, one per mood

Make each loop from the approved painting as the first frame (image-to-video). Shared for all five: 4 to 8 seconds (aim for 6), seamless loop (last frame returns to the first), the camera locked and not moving, no cuts, no zoom. Only subtle motion. No text, no sound.

- **sunny_play:** "Locked camera, seamless loop. Gentle motion only: hair and dress ribbon sway in a light breeze, sunflowers nod, the puppy bounces softly and its ears flap, petals drift across slowly. The girl's position and the framing stay the same; last frame matches first frame."
- **rain_splash:** "Locked camera, seamless loop. Rain falls steadily in thin streaks, puddle ripples spread, small splashes at the girl's boots, the puppy shakes its ears, the umbrella tilts slightly. The framing stays the same; last frame matches first frame."
- **window_sad:** "Locked camera, seamless loop. Rain runs slowly down the glass, the lamp light flickers faintly, the girl breathes slowly and blinks once, the puppy's ear twitches, a flash of faint distant lightning at the window. The framing stays the same; last frame matches first frame."
- **night_sleep:** "Locked camera, seamless loop. The girl and puppy breathe slowly in their sleep, stars twinkle softly, fireflies drift, grass moves slightly in a breeze. The framing stays the same; last frame matches first frame."
- **idle:** "Locked camera, seamless loop. A light breeze moves her hair and dress hem, she blinks and breathes gently, the puppy wags its tail and tilts its head a little, a few petals drift. The framing stays the same; last frame matches first frame."

If the tool cannot make a loop on its own, make a longer clip and fix the seam with a 0.5 s cross-fade before the export step. Take the clip's duration D in seconds (check with `ffprobe -v error -show_entries format=duration -of csv=p=0 input.mp4`). The result runs from 0.5 s to D, then blends into the clip's first 0.5 s, so its end meets its start. The cross-fade offset is D - 1.0 (the length of the first part, D - 0.5, minus the 0.5 s fade). Example for D = 7:

`ffmpeg -i input.mp4 -filter_complex "[0:v]trim=start=0.5,setpts=PTS-STARTPTS[a];[0:v]trim=end=0.5,setpts=PTS-STARTPTS[b];[a][b]xfade=transition=fade:duration=0.5:offset=6.0,format=yuv420p[v]" -map "[v]" -an looped.mp4`

The output is 6.5 s (offset plus 0.5). Use `looped.mp4` as the input of export step 1. The source video must have no variable frame rate trouble; if the blend stutters, add `fps=24` right after each `trim`.

## 4. Export to the budgets

Budgets, per mood: video at most 1,500,000 bytes, poster at most 150,000 bytes. 3:4. Muted, no audio track. These steps use ffmpeg (a free open-source tool; check its licence for your use before installing). Replace `<mood>` with `sunny_play`, `rain_splash`, `window_sad`, `night_sleep` or `idle`.

1. Trim to 4 to 8 s and size to 3:4 (720 x 960 is a good start). Remove the audio track with `-an`:
   `ffmpeg -i input.mp4 -t 6 -vf "scale=720:960:flags=lanczos,fps=24" -an -c:v libx264 -profile:v main -pix_fmt yuv420p -crf 28 -preset slow -movflags +faststart public/art/<mood>.mp4`
2. Check the size: `ls -l public/art/<mood>.mp4` must be 1,500,000 bytes or less. If over, raise `-crf` (30, 32), lower the frame rate to 20 or lower the size to 648 x 864, and try again.
3. Optional WebM, only if it is meaningfully smaller and also within budget:
   `ffmpeg -i public/art/<mood>.mp4 -an -c:v libvpx-vp9 -b:v 0 -crf 36 -row-mt 1 public/art/<mood>.webm`
4. Poster, the painting itself (or the loop's first frame) at 3:4, at most 150,000 bytes:
   `ffmpeg -i painting.png -vf "scale=1080:1440:flags=lanczos" -c:v libwebp -quality 78 public/art/<mood>-poster.webp`
   (`.jpg` is also allowed.) Lower `-quality` until it is within budget.
5. Check there is no audio: `ffprobe -v error -show_streams public/art/<mood>.mp4` lists only a video stream.
6. Look at the loop in a player on repeat for the seam, and check the girl's face stays inside the central safe area.

### File names

`frontend/public/art/<mood>.mp4`, `frontend/public/art/<mood>.webm` (optional), `frontend/public/art/<mood>-poster.webp` (or `.jpg`).

### Register a mood

1. Complete a row in `docs/ASSETS.md` for each file (file, mood, made with, terms, credit, owner approval date). Do this only after the owner approves it.
2. In `frontend/src/art/manifest.ts`, add the mood to `manifest`, for example `idle: { poster: '/art/idle-poster.webp', mp4: '/art/idle.mp4', webm: '/art/idle.webm', focus: '50% 60%' }`, and one entry per file to `credits`.
3. Run `npm test -- --run` in `frontend/`; `src/art/__tests__/assets.test.ts` fails if a row is missing, a file is over budget, or the manifest names a file that is not there.

## 5. Owner checklist, per file

- [ ] Same girl and puppy as the approved character sheet (face, hair, hat, dress, fur, collar).
- [ ] The mood's story is clear and matches the placeholder's story.
- [ ] Top third calm: the place and temperature text is readable over it in light and dark.
- [ ] Faces and action sit inside the central safe area, and nothing important is cut when cropped to a wide, a tall and a square panel.
- [ ] No text, logo, watermark, extra fingers or limbs, or another person's character or style.
- [ ] Loop is 4 to 8 s, seamless (no jump), locked camera, motion subtle and not distracting.
- [ ] Video is at most 1,500,000 bytes, poster at most 150,000 bytes, 3:4, no audio track.
- [ ] The tool, plan and terms allow free use on a public website, and the terms are recorded in `docs/ASSETS.md`, with any required credit.
- [ ] Approval date written in `docs/ASSETS.md`.

## 6. Candidate tools

Read on 2026-12-02 from each tool's own pages (not blog posts). Terms are quoted; where a page did not say, the cell says "not confirmed". Allowances change: read the current page again before signing up, and keep the terms that applied on the day you generated. A tool is only usable here if the terms for the exact plan allow free use on a public website. Free plans are often limited to non-commercial use or add watermarks; a public weather app with no ads may or may not count as commercial under a given tool's terms, so the owner should decide.

| Tool | Makes | Free allowance | Public-website use (quoted) | Source (read 2026-12-02) |
|------|-------|----------------|------------------------------|--------------------------|
| Ideogram | images | "eligible free accounts receive weekly credits when they sign in with Google, Apple or Microsoft, and the amount may vary." Free images are public: "images you generate are public." | "We do not claim ownership of your generated images, and you're free to use them for any purpose, including commercial use." (general FAQ). Whether this covers free-plan images specifically: not confirmed. | https://ideogram.ai/pricing |
| Adobe Firefly | images, video | "Get free daily generations to quickly create images, video, and audio." (no number given; the comparison table lists free generative credits as "Limited") | "Outputs from Adobe Firefly AI models are safe for commercial use." and "Outputs generated with Adobe Firefly AI models can be used for commercial purposes." Also: "You're responsible for determining whether content generated by partner models is appropriate for your project." Free-plan terms in particular: not confirmed. | https://www.adobe.com/products/firefly/plans.html |
| Runway | video, images | "125 one-time credits to explore Runway's AI tools." | Not confirmed: "The page contains no sentence about commercial use." Free-plan watermark: not confirmed. | https://runway.com/pricing |
| Pika | video | The comparison table lists monthly credits as "0 · credit packs only" for Free. "No. Free plan exports have no watermark." | "Not included: Commercial license." (Free plan.) "Starter, Creator, Fancy include a commercial license." So free-plan output is not cleared for a public site. | https://pika.art/pricing |
| Luma | video | Not confirmed: the page mentions no free plan. | Not confirmed for free use. A paid plan (Plus) lists "Commercial use". | https://lumalabs.ai/pricing |
| Leonardo | images | Not confirmed: the page returned 403 Forbidden and could not be read. | Not confirmed (terms page also returned 403: https://leonardo.ai/terms-of-service/). | https://leonardo.ai/pricing/ |
| Kling | video | Not confirmed: the API pricing page showed no details. | Not confirmed. | https://kling.ai/dev/pricing |
| FLUX.1 [schnell] (open weights, run locally) | images | Free; runs on your own computer. | Model card: "License: apache-2.0" and "Released under the `apache-2.0` licence, the model can be used for personal, scientific, and commercial purposes." | https://huggingface.co/black-forest-labs/FLUX.1-schnell |
| Wan 2.2 TI2V-5B (open weights, run locally) | video (text or image to video) | Free; runs on your own computer. "The TI2V-5B model supports 720P video generation at 24 FPS." "This command can run on a GPU with at least 24GB VRAM (e.g, RTX 4090 GPU)." | "The models in this repository are licensed under the Apache 2.0 License." and "We claim no rights over the your generated contents," "granting you the freedom to use them while ensuring that your usage complies with the provisions of this license." | https://huggingface.co/Wan-AI/Wan2.2-TI2V-5B |
| LTX-Video (open weights, run locally) | video | Free; runs on your own computer. | Model card says "License: other" and only "You can use the model for purposes under the license:", linking per-version "LTX-Video-Open-Weights-License" files. Commercial use: not confirmed (the card does not summarize the terms; read the linked licence file before use). | https://huggingface.co/Lightricks/LTX-Video |

Notes:
- The two Apache 2.0 open-weights models are the clearest for public use, but need a computer with a strong graphics card (the Wan model card asks for 24 GB of video memory), or a rented one, which would be a paid service needing owner approval. Check each model's licence file and any licence on a fine-tuned or style add-on you load with it.
- For free hosted tools, nothing above clears free-plan output for a public site except where quoted; ask the tool's support or use a plan whose terms say so.
- Open-Meteo's own attribution is separate and unchanged.
