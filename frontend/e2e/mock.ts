/** Answers for the API and BigDataCloud, so e2e never makes a real call. */
import type { BrowserContext, Route } from '@playwright/test';

export const API_HOST = 'api.example.com';

type Condition = 'clear' | 'partly_cloudy' | 'cloudy' | 'fog' | 'rain' | 'snow' | 'thunderstorm';

export interface ForecastOptions {
  condition?: Condition;
  isDay?: boolean;
  temp?: number;
  /** Minutes since the server fetched it. */
  age?: number;
  stale?: boolean;
  /** The current time; the fixed test instant when left out. */
  now?: number;
}

const HOUR = 3_600_000;

/**
 * The instant every mocked browser lives at, unless a test picks another: 12:00 in Paris, with the sun high.
 * The browser clock is fixed to it (timers still run), so no result depends on the real time of day.
 */
export const TEST_NOW = Date.parse('2026-12-02T11:00:00Z');

export function forecast({ condition = 'clear', isDay = true, temp = 21, age = 0, stale = false, now: at = TEST_NOW }: ForecastOptions = {}) {
  // A saved forecast was made when it was fetched: its hours and days start then, not now.
  const now = at - age * 60_000;
  const start = Math.floor(now / HOUR) * HOUR;
  const date = (offset: number) => new Date(now + offset * 24 * HOUR).toISOString().slice(0, 10);
  return {
    current: {
      temp, feels_like: temp - 1, condition, is_day: isDay, humidity: 64, dew_point: 9, wind_speed: 14,
      wind_gust: 29, wind_dir: 225, pressure: 1013, visibility: 24000, uv_index: 4, precip: condition === 'rain' ? 1.2 : 0,
    },
    hourly: Array.from({ length: 26 }, (_, i) => ({
      time: new Date(start + i * HOUR).toISOString(),
      temp: temp + Math.round(3 * Math.sin(i / 4)),
      condition: i % 7 === 3 ? 'partly_cloudy' : condition,
      is_day: isDay,
      precip_probability: (i * 13) % 70,
    })),
    daily: Array.from({ length: 10 }, (_, i) => ({
      date: date(i),
      temp_max: temp + 4 + (i % 3),
      temp_min: temp - 6 + (i % 4),
      condition: i % 3 === 1 ? 'rain' : condition,
      precip_probability: (i * 17) % 90,
      precip_sum: i % 3 === 1 ? 3 : 0,
      uv_index_max: 5,
      sunrise: `${date(i)}T06:00:00Z`,
      sunset: `${date(i)}T19:00:00Z`,
    })),
    sunrise: null,
    sunset: null,
    timezone: 'Europe/Paris',
    fetched_at: new Date(now).toISOString(),
    stale,
  };
}

export interface MockOptions {
  weather?: ReturnType<typeof forecast> | 'error';
  places?: { name: string; admin: string | null; country: string | null; lat: number; lon: number }[];
  placeName?: string;
  /** The air-quality answer; null values mean no reading. */
  air?: { aqi: number | null; main_pollutant: string | null };
  /** The browser's fixed time, and the time the default forecast is made for. */
  now?: number;
}

export interface Calls {
  api: URL[];
  reverse: URL[];
}

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    contentType: 'application/json',
    headers: { 'access-control-allow-origin': '*' },
    body: JSON.stringify(body),
  });

/**
 * Fixes Date (now and new Date()) at one instant in every page, and nothing else: timers, animation frames and
 * performance.now() stay real. Playwright's clock also fakes performance.now(), and its fake keeps counting across
 * navigations while animation frames restart, so animations started on a second page load stall (framer-motion).
 */
export async function fixDate(context: BrowserContext, now: number) {
  await context.addInitScript((fixed) => {
    const Real = Date;
    class FixedDate extends Real {
      constructor(...args: ConstructorParameters<DateConstructor> | []) {
        if (args.length === 0) super(fixed);
        else super(...(args as ConstructorParameters<DateConstructor>));
      }
      static override now() {
        return fixed;
      }
    }
    globalThis.Date = FixedDate as DateConstructor;
  }, now);
}

/** Blocks everything that is not the local preview server, then answers the two services the app uses. */
export async function mockServices(context: BrowserContext, options: MockOptions = {}): Promise<Calls> {
  const calls: Calls = { api: [], reverse: [] };
  await fixDate(context, options.now ?? TEST_NOW);
  await context.route((url) => url.hostname !== 'localhost', (route) => route.abort());
  await context.route('https://api.bigdatacloud.net/**', (route) => {
    calls.reverse.push(new URL(route.request().url()));
    return json(route, { city: options.placeName ?? 'Paris', locality: '', principalSubdivision: 'Île-de-France' });
  });
  await context.route(`https://${API_HOST}/**`, (route) => {
    const url = new URL(route.request().url());
    calls.api.push(url);
    if (url.pathname === '/api/v1/weather') {
      const weather = options.weather ?? forecast({ now: options.now });
      return weather === 'error' ? json(route, { detail: 'upstream down' }, 503) : json(route, weather);
    }
    if (url.pathname === '/api/v1/air-quality') return json(route, { pm2_5: 9, pm10: 14, ...(options.air ?? { aqi: 42, main_pollutant: 'pm2_5' }) });
    if (url.pathname === '/api/v1/places/search') return json(route, options.places ?? []);
    return json(route, { detail: 'not found' }, 404);
  });
  return calls;
}
