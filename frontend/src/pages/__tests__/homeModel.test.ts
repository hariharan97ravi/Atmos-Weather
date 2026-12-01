import { expect, test } from 'vitest';
import type { CurrentWeather, DayPoint, HourPoint, WeatherResponse } from '../../lib/api';
import { isDayNow, moodInput, precipChance, todayOf, updatedNote } from '../homeModel';
import css from '../home.css?raw';
import theme from '../../theme.css?raw';
import scene from '../../scenes/scene.css?raw';
import sheet from '../sheet.css?raw';
import art from '../../art/art.css?raw';

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.parse('2026-06-01T20:30:00Z');

const current = (over: Partial<CurrentWeather> = {}): CurrentWeather => ({
  temp: 20, feels_like: 19, condition: 'clear', is_day: true, humidity: 50, dew_point: 9, wind_speed: 10,
  wind_gust: 15, wind_dir: 90, pressure: 1010, visibility: 10000, uv_index: 2, precip: 0, ...over,
});
const day = (date: string, over: Partial<DayPoint> = {}): DayPoint => ({
  date, temp_max: 25, temp_min: 15, condition: 'clear', precip_probability: 10, precip_sum: 0, uv_index_max: 5,
  sunrise: `${date}T05:00:00Z`, sunset: `${date}T19:00:00Z`, ...over,
});
const hour = (time: string, chance: number | null): HourPoint => ({
  time, temp: 20, condition: 'clear', is_day: true, precip_probability: chance,
});
const forecast = (timezone: string, over: Partial<WeatherResponse> = {}): WeatherResponse => ({
  current: current(),
  hourly: [],
  daily: [day('2026-05-31'), day('2026-06-01', { precip_probability: 30 }), day('2026-06-02', { precip_probability: 70 })],
  // Top-level times from a stale cache may be from yesterday: never used for today.
  sunrise: '2026-05-31T05:00:00Z',
  sunset: '2026-05-31T19:00:00Z',
  timezone,
  fetched_at: '2026-06-01T20:00:00Z',
  stale: false,
  ...over,
});

test('test_today_and_rain_chance_use_location_timezone', () => {
  // 20:30 UTC is still 1 June in London and already 2 June in Tokyo.
  expect(todayOf(forecast('Europe/London'), NOW)?.date).toBe('2026-06-01');
  expect(todayOf(forecast('Asia/Tokyo'), NOW)?.date).toBe('2026-06-02');
  expect(todayOf(forecast('Bad/Zone'), NOW)).toBeNull();
  expect(todayOf(forecast('UTC', { daily: [] }), NOW)).toBeNull();

  // Without an hour that covers now, today's chance is used.
  expect(precipChance(forecast('Europe/London'), NOW)).toBe(30);
  expect(precipChance(forecast('Asia/Tokyo'), NOW)).toBe(70);
  // The hour that contains now wins over the day.
  const hourly = [hour('2026-06-01T19:00:00Z', 5), hour('2026-06-01T20:00:00Z', 55), hour('2026-06-01T21:00:00Z', 90)];
  expect(precipChance(forecast('Europe/London', { hourly }), NOW)).toBe(55);
  // A current hour without a value falls back to the day.
  expect(precipChance(forecast('Europe/London', { hourly: [hour('2026-06-01T20:00:00Z', null)] }), NOW)).toBe(30);
  expect(precipChance(forecast('Bad/Zone'), NOW)).toBeNull();
});

test('test_is_day_handles_null_from_the_location_sun_times', () => {
  const today = day('2026-06-01');
  expect(isDayNow(current({ is_day: false }), today, Date.parse('2026-06-01T12:00:00Z'))).toBe(false);
  expect(isDayNow(current({ is_day: null }), today, Date.parse('2026-06-01T12:00:00Z'))).toBe(true);
  expect(isDayNow(current({ is_day: null }), today, Date.parse('2026-06-01T22:00:00Z'))).toBe(false);
  expect(isDayNow(current({ is_day: null }), null, NOW)).toBe(true);
  expect(isDayNow(current({ is_day: null }), day('2026-06-01', { sunrise: 'soon' }), NOW)).toBe(true);
});

test('test_mood_gets_celsius_and_kmh_from_imperial', () => {
  expect(moodInput(current({ temp: 20, wind_speed: 10 }), 'metric')).toEqual({ tempC: 20, windKmh: 10 });
  const imperial = moodInput(current({ temp: 104, wind_speed: 25 }), 'imperial');
  expect(imperial.tempC).toBeCloseTo(40);
  expect(imperial.windKmh).toBeCloseTo(40.2336);
  expect(moodInput(current({ temp: null, wind_speed: null }), 'imperial')).toEqual({ tempC: null, windKmh: null });
});

test('test_stale_note_wording', () => {
  const at = (ago: number) => new Date(NOW - ago).toISOString();
  expect(updatedNote(at(20 * 1000), NOW)).toEqual({ text: 'Updated just now', old: false });
  expect(updatedNote(at(MIN), NOW)).toEqual({ text: 'Updated 1 min ago', old: false });
  expect(updatedNote(at(42 * MIN), NOW)).toEqual({ text: 'Updated 42 min ago', old: false });
  expect(updatedNote(at(HOUR), NOW)).toEqual({ text: 'Updated 1 hour ago', old: false });
  expect(updatedNote(at(5 * HOUR + 50 * MIN), NOW)).toEqual({ text: 'Updated 5 hours ago', old: false });
  // Older than a day is clearly marked as old.
  expect(updatedNote(at(25 * HOUR), NOW)).toEqual({ text: 'Old forecast from 1 day ago. It may be out of date.', old: true });
  expect(updatedNote(at(3 * 24 * HOUR), NOW)).toEqual({ text: 'Old forecast from 3 days ago. It may be out of date.', old: true });
  // A clock running behind the server is not "in the future".
  expect(updatedNote(at(-5 * MIN), NOW).text).toBe('Updated just now');
  for (const bad of ['', 'yesterday', '2026-06-01T20:00:00', null as unknown as string]) {
    const note = updatedNote(bad, NOW);
    expect(note.text).not.toMatch(/NaN|undefined|null/);
    expect(note).toEqual({ text: 'Showing a saved forecast. It may be out of date.', old: true });
  }
  expect(updatedNote(at(MIN), NaN).text).not.toMatch(/NaN/);
});

test('test_text_on_the_scene_has_an_aa_backing', () => {
  // In each theme the backing alone holds every --atm-on-veil text colour at 4.5:1 over the brightest and the
  // darkest sky, so snow, fog and night all pass. The art panel's lighter backing must pass over any picture too.
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: number[], b: number[]) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high! + 0.05) / (low! + 0.05);
  };
  const hex = (value: string) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
  const light = theme.match(/^:root \{([^}]*)\}/m)![1]!;
  const dark = theme.match(/prefers-color-scheme: dark\) \{\s*:root \{([^}]*)\}/)![1]!;
  for (const block of [light, dark]) {
    const veil = block.match(/--atm-veil: (\d+) (\d+) (\d+);/);
    const alpha = Number(block.match(/--atm-veil-alpha: ([\d.]+);/)?.[1]);
    expect(veil).not.toBeNull();
    const tint = veil!.slice(1, 4).map(Number);
    const artAlpha = Number(block.match(/--atm-art-veil-alpha: ([\d.]+);/)?.[1]);
    expect(artAlpha).toBeGreaterThan(0);
    const surfaces = [alpha, artAlpha].flatMap((a) => [255, 0].map((sky) => tint.map((v) => v * a + sky * (1 - a))));
    // Every text colour used on the veil is a --atm-on-veil token, and each one passes.
    const inks = [...block.matchAll(/--atm-on-veil[\w-]*: (#[0-9a-f]{6});/gi)].map((m) => m[1]!);
    expect(inks.length).toBeGreaterThanOrEqual(3);
    for (const ink of inks) for (const surface of surfaces) expect(contrast(hex(ink), surface), ink).toBeGreaterThanOrEqual(4.5);
  }
  // No other colour is written straight into the rules for text on the veil.
  const veilRules = [
    ...[...css.matchAll(/\.atm-(hero|footer|chip)[^{]*\{([^}]*)\}/g)].map((m) => m[2]!),
    ...[...art.matchAll(/\.atm-art-top[^{]*\{([^}]*)\}/g)].map((m) => m[1]!),
  ];
  for (const rule of veilRules) expect(rule).not.toMatch(/(^|[^-])color:\s*#/);
  expect(css).toMatch(/\.atm-hero-note\[data-old='true'\] \{[^}]*color: var\(--atm-on-veil-warn\)/);
  // Every piece of text drawn on the scene uses it.
  // The art panel's text sits on its backing, solid down to the text's bottom padding before it fades.
  expect(art).toMatch(
    /\.atm-art-top \{[^}]*padding: \d+px \d+px 60px;[^}]*rgb\(var\(--atm-veil\) \/ var\(--atm-art-veil-alpha\)\) calc\(100% - 56px\)[^}]*color: var\(--atm-on-veil\)/,
  );
  // A dark picture takes the dark theme's veil and inks in either theme: the very values checked above.
  const surface = theme.match(/\[data-surface='dark'\] \{([^}]*)\}/)![1]!;
  const tokens = [...surface.matchAll(/(--[\w-]+): ([^;]+);/g)];
  expect(tokens.map((m) => m[1])).toEqual(expect.arrayContaining(['--atm-veil', '--atm-veil-alpha', '--atm-on-veil', '--atm-on-veil-soft', '--atm-on-veil-warn', '--atm-art-veil-alpha']));
  for (const [, name, value] of tokens) expect(dark, name).toContain(`${name}: ${value};`);
  for (const selector of ['.atm-chip', '.atm-footer']) {
    expect(css).toMatch(new RegExp(`${selector.replace('.', '\\.')}[^{]*\\{[^}]*rgb\\(var\\(--atm-veil\\) / var\\(--atm-veil-alpha\\)\\)`));
  }
  // The page behind the scene is never white, overscroll included.
  expect(css).toMatch(/html \{[^}]*background(-color)?: #0b1424/);
});

test('test_search_and_settings_share_the_dashboard_theme_and_pass_contrast', () => {
  const luminance = (rgb: number[]) => {
    const [r, g, b] = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: number[], b: number[]) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high! + 0.05) / (low! + 0.05);
  };
  const hex = (value: string) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
  const hue = ([r, g, b]: number[]) => {
    const [max, min] = [Math.max(r!, g!, b!), Math.min(r!, g!, b!)];
    const h = max === r ? ((g! - b!) / (max - min)) % 6 : max === g ? (b! - r!) / (max - min) + 2 : (r! - g!) / (max - min) + 4;
    return (h * 60 + 360) % 360;
  };
  const light = theme.match(/^:root \{([^}]*)\}/m)![1]!;
  const dark = theme.match(/prefers-color-scheme: dark\) \{\s*:root \{([^}]*)\}/)![1]!;
  for (const block of [light, dark]) {
    const read = (name: string) => hex(block.match(new RegExp(`--${name}: (#[0-9a-f]{6});`))![1]!);
    // The same inks as the tiles, and the one orange accent.
    expect(read('app-ink')).toEqual(read('atm-ink'));
    expect(read('app-ink-soft')).toEqual(read('atm-ink-soft'));
    const accent = hue(read('app-accent'));
    expect(accent).toBeGreaterThanOrEqual(15);
    expect(accent).toBeLessThanOrEqual(40);
    for (const ground of ['app-surface', 'app-raised']) {
      for (const ink of ['app-ink', 'app-ink-soft', 'app-accent', 'app-danger']) {
        expect(contrast(read(ink), read(ground)), `${ink} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    expect(contrast(read('app-accent-ink'), read('app-accent')), 'accent button').toBeGreaterThanOrEqual(4.5);
  }
  // The sheet, its backdrop and the motion button carry no colour of the old navy palette.
  const button = scene.match(/\.scene-motion-button \{[^}]*\}/)![0];
  for (const old of [/4 10 24/, /3 10 26/, /8 16 34/, /#fff/]) {
    expect(sheet).not.toMatch(old);
    expect(button).not.toMatch(old);
  }
  expect(scene).toMatch(/\.scene-motion-button \{[^}]*rgb\(var\(--atm-veil\) \/ var\(--atm-veil-alpha\)\)[^}]*color: var\(--atm-on-veil\)/);
});
