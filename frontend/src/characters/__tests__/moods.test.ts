import { expect, test } from 'vitest';
import type { Condition } from '../../lib/api';
import { moodFor, type Mood } from '../moods';

type Row = [Condition, boolean, number | null, number | null | undefined, Mood];

test('test_mood_mapping_table', () => {
  const rows: Row[] = [
    // Severe weather, day or night.
    ['extreme_heat', true, 38, 5, 'window_sad'],
    ['thunderstorm', true, 20, 5, 'window_sad'],
    ['thunderstorm', false, 20, 5, 'window_sad'],
    ['heavy_rain', true, 15, 5, 'window_sad'],
    ['snow', true, -2, 40, 'window_sad'],
    ['clear', true, -10.1, 0, 'window_sad'],
    ['clear', true, 40.1, 0, 'window_sad'],
    ['rain', false, -11, 0, 'window_sad'],
    // The limits themselves are not extreme.
    ['clear', true, -10, 0, 'sunny_play'],
    ['clear', true, 40, 0, 'sunny_play'],
    ['snow', true, -2, 39.9, 'idle'],
    // Wind alone is not snow.
    ['wind', true, 12, 90, 'idle'],
    ['rain', true, 12, 90, 'rain_splash'],
    // Mild rain, day or night.
    ['drizzle', true, 12, 5, 'rain_splash'],
    ['rain', false, 12, 5, 'rain_splash'],
    // Night.
    ['clear', false, 12, 5, 'night_sleep'],
    ['cloudy', false, 12, 5, 'night_sleep'],
    ['snow', false, -2, 5, 'night_sleep'],
    // Fair day.
    ['clear', true, 22, 5, 'sunny_play'],
    ['partly_cloudy', true, 22, 5, 'sunny_play'],
    // Everything else.
    ['cloudy', true, 18, 5, 'idle'],
    ['fog', true, 8, 5, 'idle'],
    ['snow', true, -2, 5, 'idle'],
    // Missing or broken readings are ignored.
    ['clear', true, null, null, 'sunny_play'],
    ['snow', true, -2, undefined, 'idle'],
    ['snow', true, -2, Infinity, 'idle'],
    ['snow', true, -2, NaN, 'idle'],
    ['clear', true, NaN, 0, 'sunny_play'],
    ['clear', true, Infinity, 0, 'sunny_play'],
    ['clear', true, -Infinity, 0, 'sunny_play'],
  ];
  for (const [condition, isDay, temp, wind, mood] of rows) {
    expect(moodFor(condition, isDay, temp, wind), `${condition} ${isDay} ${temp} ${wind}`).toBe(mood);
  }
  expect(moodFor('clear', true, 22)).toBe('sunny_play');
});
