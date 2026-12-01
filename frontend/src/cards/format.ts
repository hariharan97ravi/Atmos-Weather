/** Text for the cards. Cached forecasts are only checked structurally, so nothing here trusts a type or throws. */
import type { Condition } from '../lib/api';
import { formatValue, type UnitSystem } from '../lib/units';

export const DASH = '—';

export const num = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/** For readings that cannot be below zero. */
export const positive = (value: unknown): number | null => {
  const n = num(value);
  return n === null || n < 0 ? null : n;
};

export const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

/** A value rounded to `decimals` places with its unit, or a dash. */
export function rounded(value: unknown, unit: string, decimals = 0): string {
  const n = num(value);
  const scale = 10 ** decimals;
  return formatValue(n === null ? null : Math.round(n * scale) / scale, unit);
}

export const speedUnit = (units: UnitSystem) => (units === 'imperial' ? ' mph' : ' km/h');

// A time without an offset would be read in the device's zone, so it counts as unusable.
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/;

/** An invalid Date for anything that is not a full ISO date-time. */
export const parseTime = (iso: unknown): Date => new Date(typeof iso === 'string' && DATE_TIME.test(iso) ? iso : NaN);

/** A formatter for the location's zone, or null: without a usable zone and date there is nothing to show. */
function inZone(date: Date, timeZone: unknown, options: Intl.DateTimeFormatOptions, locale?: string) {
  if (typeof timeZone !== 'string' || !timeZone || Number.isNaN(date.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale, { ...options, timeZone });
  } catch {
    return null;
  }
}

function clock(iso: unknown, timeZone: unknown, options: Intl.DateTimeFormatOptions): string {
  const date = parseTime(iso);
  return inZone(date, timeZone, options)?.format(date) ?? DASH;
}

export const formatTime = (iso: unknown, timeZone: unknown) =>
  clock(iso, timeZone, { hour: 'numeric', minute: '2-digit' });

export const formatHour = (iso: unknown, timeZone: unknown) => clock(iso, timeZone, { hour: 'numeric' });

/** The calendar date (YYYY-MM-DD) at the location, or null if it cannot be worked out. */
export function dateIn(now: number, timeZone: unknown): string | null {
  const date = new Date(now);
  const options = { year: 'numeric', month: '2-digit', day: '2-digit' } as const;
  const parts = inZone(date, timeZone, options, 'en-US')?.formatToParts(date);
  if (!parts) return null;
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export const isDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));

export const weekday = (date: unknown): string =>
  isDate(date)
    ? new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' }).format(new Date(date))
    : DASH;

/** How far the sun is from sunrise (0) to sunset (1). It is 0 all night and for unusable dates. */
export function sunProgress(now: Date, sunrise: Date, sunset: Date): number {
  const progress = (now.getTime() - sunrise.getTime()) / (sunset.getTime() - sunrise.getTime());
  // NaN fails every comparison.
  return sunset > sunrise && progress >= 0 && progress <= 1 ? progress : 0;
}

type Bands = [upTo: number, label: string][];

function band(value: unknown, bands: Bands, above: string): string {
  const n = positive(value);
  if (n === null) return DASH;
  const whole = Math.round(n);
  return bands.find(([upTo]) => whole <= upTo)?.[1] ?? above;
}

export const uvLabel = (value: unknown) =>
  band(value, [[2, 'Low'], [5, 'Moderate'], [7, 'High'], [10, 'Very high']], 'Extreme');

const AQI_BANDS: Bands = [
  [50, 'Good'],
  [100, 'Moderate'],
  [150, 'Unhealthy for sensitive groups'],
  [200, 'Unhealthy'],
  [300, 'Very unhealthy'],
];

/** US EPA bands. */
export const aqiLabel = (value: unknown) => band(value, AQI_BANDS, 'Hazardous');

// Maps, not objects, so a key such as "constructor" from bad data finds nothing.
const POLLUTANTS = new Map([
  ['pm2_5', 'fine particles (PM2.5)'],
  ['pm10', 'coarse particles (PM10)'],
  ['ozone', 'ozone'],
  ['nitrogen_dioxide', 'nitrogen dioxide'],
  ['sulphur_dioxide', 'sulphur dioxide'],
  ['carbon_monoxide', 'carbon monoxide'],
]);

export const pollutantName = (key: unknown): string => POLLUTANTS.get(key as string) ?? DASH;

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];

export const normalizeDegrees = (degrees: number) => ((degrees % 360) + 360) % 360;

export function windDirectionLabel(degrees: unknown): string {
  const n = num(degrees);
  return n === null ? DASH : COMPASS[Math.round(normalizeDegrees(n) / 22.5) % 16]!;
}

const CONDITIONS = new Map<Condition, string>([
  ['clear', 'Clear'],
  ['partly_cloudy', 'Partly cloudy'],
  ['cloudy', 'Cloudy'],
  ['fog', 'Fog'],
  ['drizzle', 'Drizzle'],
  ['rain', 'Rain'],
  ['heavy_rain', 'Heavy rain'],
  ['thunderstorm', 'Thunderstorm'],
  ['snow', 'Snow'],
  ['wind', 'Windy'],
  ['extreme_heat', 'Extreme heat'],
]);

export const conditionLabel = (condition: unknown): string => CONDITIONS.get(condition as Condition) ?? DASH;
