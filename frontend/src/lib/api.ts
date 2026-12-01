/** Client for our FastAPI proxy, the only weather backend the app talks to. */
import { isApiUrl } from './apiUrl';
import { roundCoord, type UnitSystem } from './units';

// These types mirror backend/app/schemas/weather.py.
export type Condition =
  | 'clear'
  | 'partly_cloudy'
  | 'cloudy'
  | 'fog'
  | 'drizzle'
  | 'rain'
  | 'heavy_rain'
  | 'thunderstorm'
  | 'snow'
  | 'wind'
  | 'extreme_heat';

/** Values are in the requested units unless noted. */
export interface CurrentWeather {
  temp: number | null;
  feels_like: number | null;
  condition: Condition;
  is_day: boolean | null;
  humidity: number | null;
  dew_point: number | null;
  wind_speed: number | null;
  wind_gust: number | null;
  wind_dir: number | null;
  /** hPa in both unit systems. */
  pressure: number | null;
  /** Metres if metric, feet if imperial. */
  visibility: number | null;
  uv_index: number | null;
  precip: number | null;
}

export interface HourPoint {
  /** ISO 8601 date-time. */
  time: string;
  temp: number | null;
  condition: Condition;
  is_day: boolean | null;
  precip_probability: number | null;
}

export interface DayPoint {
  /** YYYY-MM-DD. */
  date: string;
  temp_max: number | null;
  temp_min: number | null;
  condition: Condition;
  precip_probability: number | null;
  precip_sum: number | null;
  uv_index_max: number | null;
  sunrise: string | null;
  sunset: string | null;
}

export interface WeatherResponse {
  current: CurrentWeather;
  hourly: HourPoint[];
  daily: DayPoint[];
  sunrise: string | null;
  sunset: string | null;
  timezone: string;
  fetched_at: string;
  stale: boolean;
}

export interface AirQualityResponse {
  /** US AQI. */
  aqi: number | null;
  /** Micrograms per cubic metre, as is pm10. */
  pm2_5: number | null;
  pm10: number | null;
  main_pollutant: string | null;
}

export interface PlaceResult {
  name: string;
  admin: string | null;
  country: string | null;
  lat: number;
  lon: number;
}

export class ApiError extends Error {
  override readonly name = 'ApiError';

  constructor(
    /** HTTP status, or 0 if no complete response arrived (offline, blocked, timed out). */
    readonly status: number,
    /** Seconds to wait before trying again, if the server said. */
    readonly retryAfter: number | null,
  ) {
    super(`API request failed (status ${status})`);
  }
}

const TIMEOUT_MS = 10_000;

function retryAfterSeconds(body: unknown, headers: Headers): number | null {
  const fromBody = (body as { retry_after?: unknown } | null | undefined)?.retry_after;
  if (typeof fromBody === 'number' && fromBody >= 0) return fromBody;
  const header = headers.get('Retry-After');
  return header !== null && /^\d+$/.test(header) ? Number(header) : null;
}

/** Rejects with ApiError, or with an AbortError if the caller's signal cancelled the request. */
async function get<T>(path: string, params: Record<string, string>, signal?: AbortSignal): Promise<T> {
  // AbortSignal.any() and .timeout() are missing on older phones, so combine by hand.
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  if (signal?.aborted) abort();
  const timer = setTimeout(abort, TIMEOUT_MS);

  let response: Response | undefined;
  let body: unknown;
  try {
    // A public address, not a secret. Only dev and test may fall back to localhost.
    const configured = import.meta.env.VITE_API_URL?.trim() || (import.meta.env.DEV ? 'http://localhost:8000' : '');
    if (!isApiUrl(configured)) throw new Error('VITE_API_URL is missing or invalid');
    const base = (configured === '/' ? window.location.origin : configured).replace(/\/+$/, '');
    const url = new URL(`${base}/api/v1/${path}`);
    url.search = new URLSearchParams(params).toString();
    response = await fetch(url, { credentials: 'omit', signal: controller.signal });
    body = await response.json(); // never undefined when it succeeds
  } catch {
    // Handled below: a non-2xx status still matters when its body is not JSON.
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }

  signal?.throwIfAborted();
  if (!response || controller.signal.aborted) throw new ApiError(0, null);
  if (!response.ok) throw new ApiError(response.status, retryAfterSeconds(body, response.headers));
  if (body === undefined) throw new ApiError(response.status, null);
  // shortcut: the body's shape is trusted because it is our own API; validate it if that stops being true.
  return body as T;
}

const cell = (lat: number, lon: number) => ({ lat: String(roundCoord(lat)), lon: String(roundCoord(lon)) });

export function fetchWeather(
  lat: number,
  lon: number,
  units: UnitSystem,
  signal?: AbortSignal,
): Promise<WeatherResponse> {
  return get('weather', { ...cell(lat, lon), units }, signal);
}

export function fetchAirQuality(lat: number, lon: number, signal?: AbortSignal): Promise<AirQualityResponse> {
  return get('air-quality', cell(lat, lon), signal);
}

export function searchPlaces(q: string, signal?: AbortSignal): Promise<PlaceResult[]> {
  return get('places/search', { q }, signal);
}
