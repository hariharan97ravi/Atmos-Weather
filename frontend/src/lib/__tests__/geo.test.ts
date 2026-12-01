import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { getDeviceLocation, isGeoError, reverseGeocode } from '../geo';

const fetchMock = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>();
const getCurrentPosition = vi.fn<Geolocation['getCurrentPosition']>();

const position = (latitude: number, longitude: number) =>
  ({ coords: { latitude, longitude } }) as GeolocationPosition;
const failWith = (code: number) =>
  getCurrentPosition.mockImplementation((_ok, fail) => fail?.({ code } as GeolocationPositionError));

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal('navigator', { language: 'en-GB', geolocation: { getCurrentPosition } });
});
afterEach(() => {
  fetchMock.mockReset();
  getCurrentPosition.mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('test_denied_permission_returns_geo_error_not_throw', async () => {
  failWith(1);
  const result = await getDeviceLocation();
  expect(result).toEqual({ error: 'denied' });
  expect(isGeoError(result)).toBe(true);
});

test.each([
  [2, 'unavailable'],
  [3, 'timeout'],
])('test_position_error_code_%i_is_%s', async (code, reason) => {
  failWith(code);
  await expect(getDeviceLocation()).resolves.toEqual({ error: reason });
});

test('test_success_returns_coords', async () => {
  getCurrentPosition.mockImplementation((ok) => ok(position(1.25, -2.5)));
  const result = await getDeviceLocation();
  expect(result).toEqual({ lat: 1.25, lon: -2.5 });
  expect(isGeoError(result)).toBe(false);
});

test.each([[undefined, 10_000], [3_000, 3_000]])(
  'test_ignored_prompt_times_out (%s)',
  async (timeoutMs, expected) => {
    vi.useFakeTimers();
    const settled = vi.fn();
    void getDeviceLocation(timeoutMs).then(settled);
    await vi.advanceTimersByTimeAsync(expected - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledWith({ error: 'timeout' });
    expect(vi.getTimerCount()).toBe(0);
  },
);

test('test_synchronous_throw_is_unavailable', async () => {
  getCurrentPosition.mockImplementation(() => {
    throw new Error('insecure context');
  });
  await expect(getDeviceLocation()).resolves.toEqual({ error: 'unavailable' });
});

test('test_missing_geolocation_is_unsupported', async () => {
  vi.stubGlobal('navigator', { language: 'en-GB' });
  await expect(getDeviceLocation()).resolves.toEqual({ error: 'unsupported' });
});

const reply = (body: unknown, status = 200) =>
  fetchMock.mockImplementation(async () => new Response(JSON.stringify(body), { status }));
const here = { lat: 1.23456, lon: -2.34567 };

test('test_reverse_geocode_calls_only_bigdatacloud_without_credentials', async () => {
  reply({ city: 'Town', locality: 'Quarter', principalSubdivision: 'Region' });
  await expect(reverseGeocode(here)).resolves.toBe('Town');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
    'https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=1.23456&longitude=-2.34567&localityLanguage=en',
  );
  expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe('omit');
});

test.each([
  [{ city: '', locality: 'Quarter', principalSubdivision: 'Region' }, 'Quarter'],
  [{ city: '  ', principalSubdivision: 'Region' }, 'Region'],
  [{ city: 7 }, null],
  [{}, null],
  [null, null],
])('test_reverse_geocode_name_fallback %j', async (body, name) => {
  reply(body);
  await expect(reverseGeocode(here)).resolves.toBe(name);
});

test('test_reverse_geocode_failure_returns_null', async () => {
  fetchMock.mockRejectedValueOnce(new TypeError('offline'));
  await expect(reverseGeocode(here)).resolves.toBeNull();
  reply({ city: 'Town' }, 402);
  await expect(reverseGeocode(here)).resolves.toBeNull();
  fetchMock.mockResolvedValueOnce(new Response('<html>'));
  await expect(reverseGeocode(here)).resolves.toBeNull();
});

test('test_reverse_geocode_without_real_coords_sends_nothing', async () => {
  // Without coordinates the endpoint would guess from the IP address.
  await expect(reverseGeocode({ lat: NaN, lon: 1 })).resolves.toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('test_reverse_geocode_times_out_after_5_seconds', async () => {
  vi.useFakeTimers();
  fetchMock.mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      }),
  );
  const settled = vi.fn();
  void reverseGeocode(here).then(settled);
  await vi.advanceTimersByTimeAsync(5_000);
  expect(settled).toHaveBeenCalledWith(null);
});
