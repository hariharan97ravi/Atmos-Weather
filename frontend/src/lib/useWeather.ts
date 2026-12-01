/** Live forecast for one place: cached on the device, polled while the app is visible. */
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, fetchAirQuality, fetchWeather, type AirQualityResponse, type WeatherResponse } from './api';
import type { Place } from './storage';
import { defaultUnits, roundCoord, type UnitSystem } from './units';

export type WeatherStatus = 'loading' | 'ready' | 'stale' | 'error';

const POLL_MS = 600_000;
const FOREGROUND_MIN_AGE_MS = 60_000;
const RETRY_FLOOR_MS = 5_000;
// Also keeps delays under the limit where setTimeout overflows and fires at once.
const RETRY_CEILING_MS = 86_400_000;

// Bump the version when WeatherResponse changes shape.
const CACHE_KEY = 'atmos.forecasts.v1';
const CACHE_SIZE = 4;

interface Forecast {
  data: WeatherResponse | null;
  airQuality: AirQualityResponse | null;
}

interface CacheEntry extends Forecast {
  /** Rounded coordinates and units. */
  key: string;
}

interface View extends Forecast {
  key: string | null;
  status: WeatherStatus;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isObjectList = (value: unknown): boolean => Array.isArray(value) && value.every(isObject);

// shortcut: checks the structure the UI walks, not every number in it; the version in CACHE_KEY covers schema changes.
function isEntry(value: unknown): value is CacheEntry {
  if (!isObject(value) || typeof value.key !== 'string') return false;
  const { data, airQuality } = value;
  return (
    isObject(data) &&
    isObject(data.current) &&
    typeof data.current.condition === 'string' &&
    isObjectList(data.hourly) &&
    isObjectList(data.daily) &&
    typeof data.timezone === 'string' &&
    typeof data.fetched_at === 'string' &&
    (airQuality === null || isObject(airQuality))
  );
}

function readCache(): CacheEntry[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(CACHE_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.filter(isEntry).slice(0, CACHE_SIZE) : [];
  } catch {
    return [];
  }
}

function writeCache(entry: CacheEntry): void {
  try {
    const others = readCache().filter(({ key }) => key !== entry.key);
    window.localStorage.setItem(CACHE_KEY, JSON.stringify([entry, ...others].slice(0, CACHE_SIZE)));
  } catch {
    // Storage blocked or full: the cache only speeds up the next start.
  }
}

function initialView(key: string | null): View {
  const cached = key === null ? undefined : readCache().find((entry) => entry.key === key);
  return cached
    ? { key, data: cached.data, airQuality: cached.airQuality, status: 'stale' }
    : { key, data: null, airQuality: null, status: 'loading' };
}

const retryAfterMs = (error: unknown): number | null =>
  error instanceof ApiError && error.retryAfter !== null
    ? Math.min(Math.max(error.retryAfter * 1000, RETRY_FLOOR_MS), RETRY_CEILING_MS)
    : null;

export function useWeather(place: Place | null, units: UnitSystem = defaultUnits(navigator.language)) {
  // Compared by value, so a new object for the same place does not restart anything.
  const lat = place ? roundCoord(place.lat) : null;
  const lon = place ? roundCoord(place.lon) : null;
  const key = place ? `${lat},${lon},${units}` : null;

  const [stored, setView] = useState(() => initialView(key));
  // Swapped during render, so the previous place or units are never shown, not even once.
  const view = stored.key === key ? stored : initialView(key);
  if (view !== stored) setView(view);

  const refreshRef = useRef<() => void>(() => {});
  const refresh = useCallback(() => refreshRef.current(), []);

  useEffect(() => {
    if (key === null || lat === null || lon === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    let current = initialView(key);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let busy = false;
    let lastSuccess = -Infinity;
    let blockedUntil = 0;
    let airBlockedUntil = 0;
    let retriedEarly = false;
    let delay = POLL_MS;

    const publish = (patch: Partial<View>) => {
      current = { ...current, ...patch };
      setView(current);
    };
    const save = () => writeCache({ key, data: current.data, airQuality: current.airQuality });

    const schedule = (ms: number) => {
      clearTimeout(timer);
      // Checked again when it fires: the page can be hidden before its visibilitychange event arrives.
      if (!document.hidden) timer = setTimeout(() => {
          if (!document.hidden) void load();
        }, ms);
    };

    const loadAirQuality = async () => {
      if (Date.now() < airBlockedUntil) return;
      try {
        const airQuality = await fetchAirQuality(lat, lon, signal);
        if (signal.aborted) return;
        publish({ airQuality });
        if (current.data) save();
      } catch (error) {
        // The last good value stays, and the forecast status is not affected.
        airBlockedUntil = Date.now() + (retryAfterMs(error) ?? 0);
      }
    };

    const loadForecast = async () => {
      try {
        const data = await fetchWeather(lat, lon, units, signal);
        if (signal.aborted) return;
        publish({ data, status: data.stale ? 'stale' : 'ready' });
        save();
        lastSuccess = Date.now();
        blockedUntil = 0;
        retriedEarly = false;
        delay = POLL_MS;
      } catch (error) {
        // Not an instanceof Error check: a DOMException is not an Error everywhere.
        if (signal.aborted || (error as { name?: unknown } | null)?.name === 'AbortError') return;
        publish({ status: current.data ? 'stale' : 'error' });
        const wait = retryAfterMs(error);
        // Only one retry comes sooner than the poll; if that fails too, fall back to polling.
        delay = wait === null ? POLL_MS : retriedEarly ? Math.max(wait, POLL_MS) : wait;
        retriedEarly = wait !== null;
        blockedUntil = wait === null ? 0 : Date.now() + delay;
      }
    };

    const load = async () => {
      if (busy) return;
      busy = true;
      clearTimeout(timer);
      await Promise.all([loadForecast(), loadAirQuality()]);
      busy = false;
      if (!signal.aborted) schedule(delay);
    };

    const onVisibilityChange = () => {
      clearTimeout(timer);
      if (document.hidden || busy) return;
      const now = Date.now();
      // Quick tab switches reuse a recent forecast instead of asking again.
      const freshFor = now - lastSuccess < FOREGROUND_MIN_AGE_MS ? lastSuccess + POLL_MS - now : 0;
      const wait = Math.max(blockedUntil - now, freshFor);
      if (wait > 0) schedule(wait);
      else void load();
    };

    refreshRef.current = () => {
      if (busy) return;
      if (!current.data) publish({ status: 'loading' });
      void load();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (!document.hidden) void load();

    return () => {
      controller.abort();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      refreshRef.current = () => {};
    };
  }, [key, lat, lon, units]);

  return { data: view.data, airQuality: view.airQuality, status: view.status, refresh };
}
