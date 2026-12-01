import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError, fetchAirQuality, fetchWeather, type AirQualityResponse, type WeatherResponse } from '../api';
import type { Place } from '../storage';
import type { UnitSystem } from '../units';
import { useWeather } from '../useWeather';

vi.mock('../api', async (original) => ({
  ...(await original<typeof import('../api')>()),
  fetchWeather: vi.fn(),
  fetchAirQuality: vi.fn(),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const weatherMock = vi.mocked(fetchWeather);
const airMock = vi.mocked(fetchAirQuality);
const CACHE_KEY = 'atmos.forecasts.v1';

const forecast = (timezone: string, stale = false): WeatherResponse => ({
  current: {
    temp: 20, feels_like: 19, condition: 'clear', is_day: true, humidity: 50, dew_point: 9, wind_speed: 3,
    wind_gust: 5, wind_dir: 90, pressure: 1010, visibility: 10000, uv_index: 2, precip: 0,
  },
  hourly: [],
  daily: [],
  sunrise: null,
  sunset: null,
  timezone,
  fetched_at: '2026-12-01T00:00:00Z',
  stale,
});
const air = (aqi: number): AirQualityResponse => ({ aqi, pm2_5: 1, pm10: 2, main_pollutant: null });

const place = (lat: number, lon: number, name = 'A'): Place => ({ name, admin: null, country: null, lat, lon });
const A = place(10, 20);
const B = place(30, 40, 'B');

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
}
async function show(visible: boolean) {
  setHidden(!visible);
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.advanceTimersByTimeAsync(0);
  });
}
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

async function mount(initial: Place | null = A, units: UnitSystem = 'metric') {
  const seen: { place: Place | null; units: UnitSystem; timezone: string | undefined }[] = [];
  const view = renderHook(
    (props: { place: Place | null; units: UnitSystem }) => {
      const result = useWeather(props.place, props.units);
      seen.push({ ...props, timezone: result.data?.timezone });
      return result;
    },
    { initialProps: { place: initial, units } },
  );
  await advance(0);
  return { ...view, seen };
}

// A request that stays open until the test settles it.
function deferred() {
  let resolve!: (value: WeatherResponse) => void;
  const promise = new Promise<WeatherResponse>((done) => (resolve = done));
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
  window.localStorage.clear();
  setHidden(false);
  weatherMock.mockResolvedValue(forecast('fresh'));
  airMock.mockResolvedValue(air(42));
});
afterEach(() => {
  cleanup();
  weatherMock.mockReset();
  airMock.mockReset();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

test('test_null_place_makes_no_requests', async () => {
  const { result } = await mount(null);
  await advance(1_200_000);
  await show(true);
  await act(async () => result.current.refresh());
  expect(weatherMock).not.toHaveBeenCalled();
  expect(airMock).not.toHaveBeenCalled();
  expect(result.current.data).toBeNull();
});

test('test_loads_forecast_and_air_quality', async () => {
  const { result } = await mount();
  expect(result.current).toMatchObject({ status: 'ready', data: forecast('fresh'), airQuality: air(42) });
  expect(weatherMock).toHaveBeenCalledWith(10, 20, 'metric', expect.any(AbortSignal));
});

test('test_polls_every_10_minutes', async () => {
  await mount();
  await advance(599_999);
  expect(weatherMock).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(weatherMock).toHaveBeenCalledTimes(2);
  await advance(600_000);
  expect(weatherMock).toHaveBeenCalledTimes(3);
});

test('test_no_polling_while_hidden', async () => {
  await mount();
  await show(false);
  await advance(3_600_000);
  expect(weatherMock).toHaveBeenCalledTimes(1);
});

test('test_poll_timer_does_not_load_while_hidden', async () => {
  await mount();
  // Hidden without the event arriving first (it can land after the timer on a busy page).
  setHidden(true);
  await advance(600_000);
  expect(weatherMock).toHaveBeenCalledTimes(1);
  await show(true);
  expect(weatherMock).toHaveBeenCalledTimes(2);
});

test('test_mounted_hidden_waits_until_visible', async () => {
  setHidden(true);
  const { result } = await mount();
  await advance(3_600_000);
  expect(weatherMock).not.toHaveBeenCalled();
  expect(result.current.status).toBe('loading');
  await show(true);
  expect(weatherMock).toHaveBeenCalledTimes(1);
});

test('test_refreshes_on_return_to_foreground', async () => {
  await mount();
  await show(false);
  await advance(120_000);
  await show(true);
  expect(weatherMock).toHaveBeenCalledTimes(2);
  // The interval restarts from the refresh.
  await advance(599_999);
  expect(weatherMock).toHaveBeenCalledTimes(2);
  await advance(1);
  expect(weatherMock).toHaveBeenCalledTimes(3);
});

test('test_rapid_tab_switching_does_not_refetch_fresh_data', async () => {
  await mount();
  for (let i = 0; i < 5; i++) {
    await advance(1_000);
    await show(false);
    await show(true);
  }
  expect(weatherMock).toHaveBeenCalledTimes(1);
  // Data is still never older than the poll interval.
  await advance(595_000);
  expect(weatherMock).toHaveBeenCalledTimes(2);
});

test('test_requests_in_flight_are_not_stacked', async () => {
  weatherMock.mockReturnValue(deferred().promise);
  const { result } = await mount();
  await act(async () => result.current.refresh());
  await show(false);
  await show(true);
  expect(weatherMock).toHaveBeenCalledTimes(1);
});

test('test_manual_refresh_requests_again', async () => {
  const { result } = await mount();
  await act(async () => result.current.refresh());
  expect(weatherMock).toHaveBeenCalledTimes(2);
});

test('test_cached_forecast_shows_immediately_as_stale', async () => {
  const first = await mount();
  first.unmount();
  const next = deferred();
  weatherMock.mockReturnValue(next.promise);
  airMock.mockReturnValue(new Promise(() => {}));
  const { result, seen } = await mount(place(10.01, 19.99));
  expect(seen[0]?.timezone).toBe('fresh');
  expect(result.current).toMatchObject({ status: 'stale', airQuality: air(42) });
  await act(async () => next.resolve(forecast('newer')));
  expect(result.current).toMatchObject({ status: 'ready', data: forecast('newer') });
});

test('test_cache_is_bounded_and_holds_no_precise_coordinates', async () => {
  const { rerender } = await mount(place(1.23456, 2.34567));
  for (let i = 2; i <= 6; i++) {
    rerender({ place: place(i + 0.23456, 2), units: 'metric' });
    await advance(0);
  }
  const raw = window.localStorage.getItem(CACHE_KEY) ?? '';
  expect(JSON.parse(raw)).toHaveLength(4);
  expect(raw).not.toContain('23456');
});

test.each([
  ['not JSON', '{'],
  ['not an array', '{"key":"10,20,metric"}'],
  ['bad entries', '[null,1,{"key":"10,20,metric"},{"key":"10,20,metric","data":{"timezone":"x"}}]'],
  ['bad list item', JSON.stringify([{ key: '10,20,metric', data: { ...forecast('x'), daily: [null] } }])],
])('test_invalid_cache_is_ignored (%s)', async (_name, raw) => {
  window.localStorage.setItem(CACHE_KEY, raw);
  airMock.mockReturnValue(new Promise(() => {}));
  weatherMock.mockReturnValue(deferred().promise);
  const { result } = await mount();
  expect(result.current).toMatchObject({ status: 'loading', data: null, airQuality: null });
});

test('test_storage_errors_are_swallowed', async () => {
  const boom = () => {
    throw new DOMException('quota', 'QuotaExceededError');
  };
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(boom);
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(boom);
  const { result } = await mount();
  expect(result.current.status).toBe('ready');
});

test('test_stale_response_gives_stale_status', async () => {
  weatherMock.mockResolvedValue(forecast('old', true));
  const { result } = await mount();
  expect(result.current.status).toBe('stale');
});

test('test_failure_with_data_is_stale_and_without_is_error', async () => {
  weatherMock.mockRejectedValue(new ApiError(0, null));
  const { result } = await mount();
  expect(result.current).toMatchObject({ status: 'error', data: null });
  weatherMock.mockResolvedValueOnce(forecast('fresh'));
  await advance(600_000);
  expect(result.current.status).toBe('ready');
  await advance(600_000);
  expect(result.current).toMatchObject({ status: 'stale', data: forecast('fresh') });
});

test('test_air_quality_failure_keeps_status_and_last_good_value', async () => {
  const { result } = await mount();
  airMock.mockRejectedValue(new ApiError(502, null));
  await advance(600_000);
  expect(result.current).toMatchObject({ status: 'ready', airQuality: air(42) });
});

test('test_air_quality_retry_after_is_respected', async () => {
  airMock.mockRejectedValue(new ApiError(429, 900));
  await mount();
  await advance(600_000);
  expect(weatherMock).toHaveBeenCalledTimes(2);
  expect(airMock).toHaveBeenCalledTimes(1);
  await advance(600_000);
  expect(airMock).toHaveBeenCalledTimes(2);
});

test('test_short_retry_after_schedules_one_retry', async () => {
  weatherMock.mockRejectedValue(new ApiError(503, 30));
  await mount();
  await advance(29_999);
  expect(weatherMock).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(weatherMock).toHaveBeenCalledTimes(2);
  await advance(599_999);
  expect(weatherMock).toHaveBeenCalledTimes(2);
  await advance(1);
  expect(weatherMock).toHaveBeenCalledTimes(3);
});

test('test_retry_after_has_a_5_second_floor', async () => {
  weatherMock.mockRejectedValue(new ApiError(429, 0));
  await mount();
  await advance(4_999);
  expect(weatherMock).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(weatherMock).toHaveBeenCalledTimes(2);
});

test('test_long_retry_after_blocks_polling_and_foreground', async () => {
  weatherMock.mockRejectedValue(new ApiError(429, 1_800));
  await mount();
  await advance(900_000);
  await show(false);
  await show(true);
  await advance(899_999);
  expect(weatherMock).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(weatherMock).toHaveBeenCalledTimes(2);
});

test('test_retry_waits_for_visibility', async () => {
  weatherMock.mockRejectedValue(new ApiError(503, 30));
  await mount();
  await show(false);
  await advance(100_000);
  expect(weatherMock).toHaveBeenCalledTimes(1);
  await show(true);
  expect(weatherMock).toHaveBeenCalledTimes(2);
});

test.each([
  ['place', B, 'metric' as const],
  ['units', A, 'imperial' as const],
])('test_changing_%s_never_shows_old_data_and_ignores_late_responses', async (_what, nextPlace, nextUnits) => {
  const { result, rerender, seen } = await mount();
  const late = deferred();
  weatherMock.mockReturnValueOnce(late.promise);
  await advance(600_000);
  const oldSignal = weatherMock.mock.lastCall?.[3];

  weatherMock.mockReturnValue(deferred().promise);
  airMock.mockReturnValue(new Promise(() => {}));
  const before = seen.length;
  rerender({ place: nextPlace, units: nextUnits });
  expect(oldSignal?.aborted).toBe(true);
  await act(async () => late.resolve(forecast('late')));

  for (const render of seen.slice(before)) expect(render.timezone).toBeUndefined();
  expect(result.current).toMatchObject({ status: 'loading', data: null, airQuality: null });
  expect(weatherMock).toHaveBeenCalledTimes(3);
});

test('test_equal_place_object_does_not_restart', async () => {
  const { rerender } = await mount();
  rerender({ place: place(10, 20, 'renamed'), units: 'metric' });
  await advance(0);
  expect(weatherMock).toHaveBeenCalledTimes(1);
});

test('test_abort_error_is_ignored', async () => {
  weatherMock.mockRejectedValue(new DOMException('aborted', 'AbortError'));
  const { result } = await mount();
  expect(result.current.status).toBe('loading');
});

test('test_unmount_cleans_up', async () => {
  weatherMock.mockReturnValue(deferred().promise);
  const removed = vi.spyOn(document, 'removeEventListener');
  const { unmount } = await mount();
  const signal = weatherMock.mock.lastCall?.[3];
  unmount();
  expect(signal?.aborted).toBe(true);
  expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  expect(vi.getTimerCount()).toBe(0);
  await show(true);
  expect(weatherMock).toHaveBeenCalledTimes(1);
});
