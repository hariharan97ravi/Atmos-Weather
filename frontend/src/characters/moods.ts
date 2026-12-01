/** Which scene the kid and puppy act out for a given weather reading. */
import type { Condition } from '../lib/api';

export type Mood = 'sunny_play' | 'rain_splash' | 'window_sad' | 'night_sleep' | 'idle';

const SEVERE: readonly Condition[] = ['extreme_heat', 'thunderstorm', 'heavy_rain'];
const BLIZZARD_WIND_KMH = 40;
const MIN_COMFORT_C = -10;
const MAX_COMFORT_C = 40;

/** A missing or broken reading becomes NaN, which fails every comparison. */
const reading = (value: number | null | undefined) =>
  typeof value === 'number' && Number.isFinite(value) ? value : NaN;

/** `tempC` is Celsius and `windKmh` is km/h: with imperial units, the caller converts first. */
export function moodFor(condition: Condition, isDay: boolean, tempC: number | null, windKmh?: number | null): Mood {
  const temp = reading(tempC);
  if (
    SEVERE.includes(condition) ||
    (condition === 'snow' && reading(windKmh) >= BLIZZARD_WIND_KMH) ||
    temp < MIN_COMFORT_C ||
    temp > MAX_COMFORT_C
  )
    return 'window_sad';
  if (condition === 'drizzle' || condition === 'rain') return 'rain_splash';
  if (!isDay) return 'night_sleep';
  if (condition === 'clear' || condition === 'partly_cloudy') return 'sunny_play';
  return 'idle';
}
