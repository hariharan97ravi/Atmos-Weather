import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError, fetchAirQuality, fetchWeather, searchPlaces } from '../api';

const fetchMock = vi.fn<(url: URL, init?: RequestInit) => Promise<Response>>();

const reply = (body: string, status = 200, headers?: Record<string, string>) =>
  fetchMock.mockResolvedValue(new Response(body, { status, headers }));

// Never answers; rejects only when the request is aborted, as fetch does.
const hang = () =>
  fetchMock.mockImplementation(
    (_url, init) =>
      new Promise((_resolve, reject) => {
        const fail = () => reject(new DOMException('aborted', 'AbortError'));
        if (init?.signal?.aborted) fail();
        init?.signal?.addEventListener('abort', fail);
      }),
  );

const sentUrl = () => String(fetchMock.mock.calls[0]?.[0]);

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  vi.stubEnv('VITE_API_URL', '');
});
afterEach(() => {
  fetchMock.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

test('test_weather_url_carries_only_rounded_coordinates', async () => {
  reply('{}');
  await fetchWeather(12.971599, -0.04, 'imperial');
  expect(sentUrl()).toBe('http://localhost:8000/api/v1/weather?lat=13&lon=0&units=imperial');
  expect(fetchMock.mock.calls[0]?.[1]?.credentials).toBe('omit');
});

test('test_air_quality_url_uses_configured_base_with_trailing_slash', async () => {
  vi.stubEnv('VITE_API_URL', 'https://api.example.test/');
  reply('{}');
  await fetchAirQuality(-33.8688, 151.2093);
  expect(sentUrl()).toBe('https://api.example.test/api/v1/air-quality?lat=-33.9&lon=151.2');
});

test('test_search_encodes_the_query_and_returns_the_body', async () => {
  reply('[{"name":"A","admin":null,"country":null,"lat":1,"lon":2}]');
  await expect(searchPlaces('a&b=#c')).resolves.toHaveLength(1);
  expect(sentUrl()).toBe('http://localhost:8000/api/v1/places/search?q=a%26b%3D%23c');
});

test.each([
  ['body retry_after', '{"error":"busy","retry_after":30}', 503, { 'Retry-After': '99' }, 30],
  ['Retry-After header', '<html>slow down</html>', 429, { 'Retry-After': '12' }, 12],
  ['no hint', '{"error":"forbidden"}', 403, {}, null],
  ['unusable hint', '{"retry_after":"soon"}', 429, { 'Retry-After': 'Wed, 21 Oct 2026' }, null],
  ['null body', 'null', 500, {}, null],
])('test_http_error_becomes_api_error (%s)', async (_name, body, status, headers, retryAfter) => {
  reply(body, status, headers);
  const error: unknown = await searchPlaces('paris').catch((e: unknown) => e);
  expect(error).toBeInstanceOf(ApiError);
  expect(error).toMatchObject({ status, retryAfter });
});

test('test_network_failure_is_api_error_status_0', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
  await expect(searchPlaces('paris')).rejects.toMatchObject({ name: 'ApiError', status: 0, retryAfter: null });
});

test('test_invalid_json_is_api_error', async () => {
  reply('<html>captive portal</html>');
  await expect(searchPlaces('paris')).rejects.toMatchObject({ name: 'ApiError', status: 200 });
});

test('test_request_times_out_after_10_seconds', async () => {
  vi.useFakeTimers();
  hang();
  const result = expect(searchPlaces('paris')).rejects.toMatchObject({ name: 'ApiError', status: 0 });
  await vi.advanceTimersByTimeAsync(10_000);
  await result;
});

test('test_caller_abort_is_not_reported_as_api_error', async () => {
  hang();
  const controller = new AbortController();
  const result = expect(fetchWeather(1, 2, 'metric', controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  });
  controller.abort();
  await result;
  await expect(searchPlaces('paris', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
});

test.each(['/', ' / '])('test_slash_base_means_same_origin (%j)', async (base) => {
  vi.stubEnv('VITE_API_URL', base);
  reply('{}');
  await fetchAirQuality(1, 2);
  expect(sentUrl()).toBe(`${window.location.origin}/api/v1/air-quality?lat=1&lon=2`);
});

test.each(['', '   '])('test_production_never_falls_back_to_localhost (%j)', async (base) => {
  vi.stubEnv('DEV', false);
  vi.stubEnv('VITE_API_URL', base);
  reply('{}');
  await expect(searchPlaces('paris')).rejects.toMatchObject({ name: 'ApiError', status: 0 });
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  'http://',
  '/api',
  'api.example.test',
  '//example.test',
  'ftp://example.test',
  'http:example.test',
  'https://user:pw@api.example.test',
  'https://token@api.example.test',
  'https://:pw@api.example.test',
  'https://api.example.test?x=1',
  'https://api.example.test/#frag',
  'https://api.example.test?',
  'https://api.example.test/#',
])(
  'test_bad_base_is_api_error (%s)',
  async (base) => {
    vi.stubEnv('VITE_API_URL', base);
    reply('{}');
    await expect(searchPlaces('paris')).rejects.toMatchObject({ name: 'ApiError', status: 0 });
    expect(fetchMock).not.toHaveBeenCalled();
  },
);
