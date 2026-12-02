/** The same-origin API proxy (functions/api/[[path]].ts), driven with a fake fetch. Never hits a network. */
import { expect, test, vi } from 'vitest';
import { onRequest } from '../functions/api/[[path]].ts';

// Made-up values: the test must show neither ever leaks.
const ORIGIN = 'https://hidden-backend.example.com';
const SECRET = 'fake-origin-secret-for-tests';
const env = { ORIGIN_URL: ORIGIN, ORIGIN_SECRET: SECRET };
const SITE = 'https://atmos.pages.dev';

function jsonResponse(body: unknown, init: ResponseInit = {}) {
  return new Response(JSON.stringify(body), {
    status: 200,
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init.headers as Record<string, string> | undefined) },
  });
}

function fakeFetch(answer: () => Response | Promise<Response> = () => jsonResponse({ ok: true })) {
  return vi.fn<typeof fetch>(async () => answer());
}

function call(
  path: string,
  init: RequestInit = {},
  fetcher = fakeFetch(),
  environment: Record<string, string | undefined> = env,
) {
  const request = new Request(`${SITE}${path}`, init);
  return { response: onRequest({ request, env: environment }, fetcher), fetcher };
}

/** The one request the proxy sent: its URL and headers. */
function sent(fetcher: ReturnType<typeof fakeFetch>) {
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [input, init] = fetcher.mock.calls[0]!;
  return { url: String(input), init: init!, headers: new Headers(init!.headers) };
}

async function expectError(response: Promise<Response>, status: number, error: string) {
  const res = await response;
  expect(res.status).toBe(status);
  expect(res.headers.get('Content-Type')).toMatch(/^application\/json/);
  expect(res.headers.get('Cache-Control')).toBe('no-store');
  expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  expect(await res.json()).toEqual({ error });
  return res;
}

test('forwards_only_allowlisted_paths', async () => {
  for (const path of ['/api/v1/weather', '/api/v1/air-quality', '/api/v1/places/search']) {
    const { response, fetcher } = call(`${path}?a=1`);
    const res = await response;
    expect(res.status, path).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const out = sent(fetcher);
    expect(out.url).toBe(`${ORIGIN}${path}?a=1`);
    expect(out.init.method).toBe('GET');
    expect(out.init.redirect).toBe('manual');
    expect(out.init.signal).toBeInstanceOf(AbortSignal);
  }
});

test('trailing_slashes_in_origin_url_are_normalised', async () => {
  const { response, fetcher } = call('/api/v1/weather', {}, fakeFetch(), { ...env, ORIGIN_URL: `${ORIGIN}//` });
  expect((await response).status).toBe(200);
  expect(sent(fetcher).url).toBe(`${ORIGIN}/api/v1/weather`);
});

test('path_tricks_are_404', async () => {
  for (const path of [
    '/api/v1/weather/',
    '/api/v1/weather/../docs',
    '/api/v1/weather/../../docs',
    '/api/v1/%2e%2e/docs',
    '/api/v1/%2E%2E/docs',
    '//api/v1/weather',
    '/api//v1/weather',
    '/api/v1/weatherx',
    '/api/v1/places',
    '/api/v1/%77eather',
    '/api/v1/weather%2f',
    '/api/v1/weather%00',
    '/api/v1/Weather',
    '/API/V1/WEATHER',
    '/api',
    '/api/',
    '/api/docs',
    '/api/v1/weather;x',
  ]) {
    const { response, fetcher } = call(path);
    expect((await response.then((r) => r.clone())).status, path).toBe(404);
    await expectError(response, 404, 'not_found');
    expect(fetcher, path).not.toHaveBeenCalled();
  }
  // URL parsing resolves a "." segment before the check, so this is the allowed path itself; only that is sent.
  const { response, fetcher } = call('/api/v1/./weather');
  expect((await response).status).toBe(200);
  expect(sent(fetcher).url).toBe(`${ORIGIN}/api/v1/weather`);
});

test('non_get_is_405', async () => {
  for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const { response, fetcher } = call('/api/v1/weather', { method, body: method === 'POST' ? '{}' : undefined });
    const res = await expectError(response, 405, 'method_not_allowed');
    expect(res.headers.get('Allow')).toBe('GET, HEAD');
    expect(fetcher).not.toHaveBeenCalled();
  }
});

test('head_is_answered_without_a_body', async () => {
  const { response, fetcher } = call('/api/v1/weather', { method: 'HEAD' });
  const res = await response;
  expect(res.status).toBe(200);
  expect(res.headers.get('Content-Type')).toBe('application/json');
  expect(await res.text()).toBe('');
  expect(sent(fetcher).init.method).toBe('GET');
});

test('visitor_secret_and_ip_headers_never_pass', async () => {
  const { response, fetcher } = call('/api/v1/weather', {
    headers: {
      'X-Origin-Secret': 'visitor-guess',
      'Cookie': 'session=abc',
      'Authorization': 'Bearer visitor',
      'Host': 'evil.example',
      'X-Forwarded-For': '6.6.6.6',
      'X-Real-IP': '6.6.6.6',
      'Forwarded': 'for=6.6.6.6',
      'True-Client-IP': '6.6.6.6',
      'Origin': 'https://evil.example',
      'Referer': 'https://evil.example/page',
      'Accept': 'application/json',
      'Accept-Language': 'fr-FR',
      'User-Agent': 'TestBrowser/1.0',
    },
  });
  await response;
  const { headers } = sent(fetcher);
  expect(Object.fromEntries(headers)).toEqual({
    'accept': 'application/json',
    'accept-language': 'fr-FR',
    'user-agent': 'TestBrowser/1.0',
    'x-origin-secret': SECRET,
  });
});

test('our_secret_always_wins', async () => {
  const { response, fetcher } = call('/api/v1/weather', { headers: { 'X-Origin-Secret': SECRET.toUpperCase() } });
  await response;
  expect(sent(fetcher).headers.get('X-Origin-Secret')).toBe(SECRET);
});

test('cf_connecting_ip_is_forwarded', async () => {
  const { response, fetcher } = call('/api/v1/weather', { headers: { 'CF-Connecting-IP': '203.0.113.7' } });
  await response;
  expect(sent(fetcher).headers.get('CF-Connecting-IP')).toBe('203.0.113.7');
  // Absent: not invented.
  const second = call('/api/v1/weather');
  await second.response;
  expect(sent(second.fetcher).headers.has('CF-Connecting-IP')).toBe(false);
});

test('query_is_forwarded_unchanged', async () => {
  const query = '?q=S%C3%A3o%20Paulo&x=a+b&x=%2F..%2F&empty=';
  const { response, fetcher } = call(`/api/v1/places/search${query}`);
  await response;
  expect(sent(fetcher).url).toBe(`${ORIGIN}/api/v1/places/search${query}`);
});

test('long_query_is_414', async () => {
  // 1024 bytes after the "?" is the backend's own cap: allowed; one more is not.
  const ok = call(`/api/v1/places/search?q=${'a'.repeat(1022)}`);
  expect((await ok.response).status).toBe(200);
  const { response, fetcher } = call(`/api/v1/places/search?q=${'a'.repeat(1023)}`);
  await expectError(response, 414, 'query_too_long');
  expect(fetcher).not.toHaveBeenCalled();
});

test('backend_html_or_timeout_is_502_json', async () => {
  const answers: (() => Response | Promise<Response>)[] = [
    () => new Response('<html>Service Unavailable</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
    () => new Response('not json', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    () => new Response('<html>502</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }),
    () => new Response(null, { status: 302, headers: { Location: `${ORIGIN}/elsewhere` } }),
    () => Promise.reject(new DOMException('The operation timed out.', 'TimeoutError')),
    () => Promise.reject(new TypeError(`fetch failed: connect ECONNREFUSED ${ORIGIN}`)),
  ];
  for (const answer of answers) {
    const { response } = call('/api/v1/weather', {}, fakeFetch(answer));
    await expectError(response, 502, 'upstream_unavailable');
  }
});

test('backend_redirect_is_502_even_with_json', async () => {
  for (const status of [301, 302, 303, 307, 308, 300, 304]) {
    const { response } = call(
      '/api/v1/weather',
      {},
      fakeFetch(() => new Response(status === 304 ? null : '{"moved":true}', { status, headers: { 'Content-Type': 'application/json', Location: `${ORIGIN}/x` } })),
    );
    await expectError(response, 502, 'upstream_unavailable');
  }
});

test('origin_url_with_a_path_keeps_it', async () => {
  const { response, fetcher } = call('/api/v1/weather?q=1', {}, fakeFetch(), { ...env, ORIGIN_URL: `${ORIGIN}/base/` });
  expect((await response).status).toBe(200);
  expect(sent(fetcher).url).toBe(`${ORIGIN}/base/api/v1/weather?q=1`);
});

test('backend_json_errors_pass_through', async () => {
  const { response } = call(
    '/api/v1/weather',
    {},
    fakeFetch(() => jsonResponse({ error: 'rate_limited', retry_after: 30 }, { status: 429, headers: { 'Retry-After': '30' } })),
  );
  const res = await response;
  expect(res.status).toBe(429);
  expect(res.headers.get('Retry-After')).toBe('30');
  expect(await res.json()).toEqual({ error: 'rate_limited', retry_after: 30 });
});

test('backend_address_never_in_any_response', async () => {
  const host = new URL(ORIGIN).hostname;
  const answers: (() => Response | Promise<Response>)[] = [
    () => jsonResponse({ ok: true }, { headers: { Location: ORIGIN, 'X-Backend': ORIGIN, Server: host } }),
    () => new Response(`<html>${ORIGIN}</html>`, { status: 500, headers: { 'Content-Type': 'text/html', 'X-Debug': SECRET } }),
    () => Promise.reject(new TypeError(`failed to reach ${ORIGIN} with ${SECRET}`)),
  ];
  const logs = vi.spyOn(console, 'log');
  const errors = vi.spyOn(console, 'error');
  for (const answer of answers) {
    const { response } = call('/api/v1/weather', {}, fakeFetch(answer));
    const res = await response;
    const everything = `${[...res.headers].join('\n')}\n${await res.text()}`;
    expect(everything).not.toContain(host);
    expect(everything).not.toContain(SECRET);
  }
  expect(logs).not.toHaveBeenCalled();
  expect(errors).not.toHaveBeenCalled();
  vi.restoreAllMocks();
});

test('missing_env_is_500', async () => {
  for (const environment of [
    {},
    { ORIGIN_URL: ORIGIN },
    { ORIGIN_SECRET: SECRET },
    { ORIGIN_URL: '', ORIGIN_SECRET: SECRET },
    { ORIGIN_URL: ORIGIN, ORIGIN_SECRET: '' },
    // Not https (http only for localhost), or not a URL at all.
    { ORIGIN_URL: 'http://atmos-backend.example.com', ORIGIN_SECRET: SECRET },
    { ORIGIN_URL: 'atmos-backend.example.com', ORIGIN_SECRET: SECRET },
    { ORIGIN_URL: 'ftp://atmos-backend.example.com', ORIGIN_SECRET: SECRET },
    { ORIGIN_URL: 'https://user:pass@atmos-backend.example.com', ORIGIN_SECRET: SECRET },
    { ORIGIN_URL: 'https://atmos-backend.example.com/base?x=1', ORIGIN_SECRET: SECRET },
    // A bare "#" or "?" parses to an empty hash/search but would still misroute the joined URL.
    { ORIGIN_URL: 'https://atmos-backend.example.com/#', ORIGIN_SECRET: SECRET },
    { ORIGIN_URL: 'https://atmos-backend.example.com/?', ORIGIN_SECRET: SECRET },
    { ORIGIN_URL: 'https://atmos-backend.example.com#', ORIGIN_SECRET: SECRET },
    { ORIGIN_URL: 'https://@atmos-backend.example.com', ORIGIN_SECRET: SECRET },
    { ORIGIN_URL: 'https://user@atmos-backend.example.com', ORIGIN_SECRET: SECRET },
  ]) {
    const { response, fetcher } = call('/api/v1/weather', {}, fakeFetch(), environment);
    // The body is exactly {"error":"not_configured"}: no address in it.
    await expectError(response, 500, 'not_configured');
    expect(fetcher).not.toHaveBeenCalled();
  }
  const local = call('/api/v1/weather', {}, fakeFetch(), { ORIGIN_URL: 'http://localhost:8000/', ORIGIN_SECRET: SECRET });
  expect((await local.response).status).toBe(200);
  expect(sent(local.fetcher).url).toBe('http://localhost:8000/api/v1/weather');
});

test('only_allowed_response_headers_pass', async () => {
  const { response } = call(
    '/api/v1/weather',
    {},
    fakeFetch(() =>
      jsonResponse(
        { ok: true },
        {
          headers: {
            'Content-Type': 'application/json',
            'Cache-Control': 'public, max-age=300',
            'Retry-After': '5',
            'Set-Cookie': 'a=b',
            'Access-Control-Allow-Origin': '*',
            'X-Request-ID': 'abc',
            'Server': 'uvicorn',
            'Via': '1.1 google',
          },
        },
      ),
    ),
  );
  const res = await response;
  expect(Object.fromEntries(res.headers)).toEqual({
    'cache-control': 'public, max-age=300',
    'content-type': 'application/json',
    'retry-after': '5',
    'x-content-type-options': 'nosniff',
  });
});
