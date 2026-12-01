/**
 * The only place that knows about animation files. To give a mood its Lottie animation:
 * put the JSON in ./assets, complete its row in docs/ASSETS.md (owner approval first),
 * then add a loader and a credit here. A mood without a loader shows its built-in drawing.
 */
import type { Mood } from './moods';

/** For a file in ./assets: `() => import('./assets/name.json')`, so it downloads only when shown. */
export type AssetLoader = () => Promise<{ default: unknown }>;

export interface Credit {
  /** File name inside ./assets. */
  file: string;
  mood: Mood;
  source: string;
  author: string;
  licence: string;
  /** The wording the licence asks for, or "None". */
  credit: string;
}

export const manifest: Partial<Record<Mood, AssetLoader>> = {};

export const credits: Credit[] = [];
