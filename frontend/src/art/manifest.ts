/**
 * The only place that knows about art files. To give a mood its painted art: put the poster and video in
 * public/art/, complete their rows in docs/ASSETS.md (owner approval first), then add the asset and one credit
 * per file here. A mood without an asset shows its drawn placeholder.
 */
import type { Mood } from '../characters/moods';

export interface ArtAsset {
  /** Paths start with /art/ (files in public/art/). */
  poster: string;
  mp4: string;
  webm?: string;
  /** CSS object-position for the crop; default '50% 60%'. */
  focus?: string;
}

export interface Credit {
  /** File name inside public/art/. */
  file: string;
  mood: Mood;
  madeWith: string;
  terms: string;
  /** The wording the terms ask for, or "None". */
  credit: string;
}

export const manifest: Partial<Record<Mood, ArtAsset>> = {};

export const credits: Credit[] = [];

// Test-only: the e2e build (mode 'e2e') takes a home-made clip from the page. Production builds drop this branch.
if (import.meta.env.MODE === 'e2e') {
  Object.assign(manifest, (window as Window & { __atmosArt?: typeof manifest }).__atmosArt);
}
