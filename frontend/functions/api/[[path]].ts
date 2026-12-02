/**
 * Same-origin API proxy (Cloudflare Pages Function for /api/*). The browser calls only its own site; this adds the
 * backend's origin secret and forwards three allow-listed GET paths, so neither the secret nor the backend's
 * address ever reaches the browser. Nothing is logged.
 *
 * Runs on Cloudflare, never in the browser: it imports nothing from src/, and src/ never imports it.
 * Env (Pages project settings, secret): ORIGIN_URL (https backend base URL), ORIGIN_SECRET.
 * Cloudflare calls onRequest(context) with one argument; `fetcher` is only for tests.
 */

/** The part of Cloudflare's EventContext this uses (request, env), typed here instead of @cloudflare/workers-types. */
export interface ProxyContext {
  request: Request;
  env: { ORIGIN_URL?: string; ORIGIN_SECRET?: string };
}

// Compared byte for byte with the parsed pathname: encoded, doubled, trailing-slash or case variants are all 404.
const ALLOWED = new Set(['/api/v1/weather', '/api/v1/air-quality', '/api/v1/places/search']);
// The backend's own cap (backend/app/security/size.py), on the query without its "?".
const MAX_QUERY_BYTES = 1024;
const TIMEOUT_MS = 8_000;
// From the visitor, only these; everything else (cookies, authorization, any secret or IP header) is dropped.
const FORWARD_REQUEST = ['Accept', 'Accept-Language', 'User-Agent'];
const PASS_RESPONSE = ['Content-Type', 'Cache-Control', 'Retry-After'];

function error(status: number, code: string, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: code }), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extra,
    },
  });
}

/** The backend base URL without trailing slashes, or null unless https (http only for localhost), with no extras. */
function originBase(value: string | undefined): string | null {
  // Checked on the raw text: a bare "#" or "?" (or "@") parses to empty parts but would still misroute.
  if (!value || /[?#@]/.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  const schemeOk = url.protocol === 'https:' || (url.protocol === 'http:' && local);
  if (!schemeOk) return null;
  return `${url.origin}${url.pathname}`.replace(/\/+$/, '');
}

function isJsonType(contentType: string | null): boolean {
  return /^application\/json\s*(;|$)/i.test(contentType ?? '');
}

export async function onRequest({ request, env }: ProxyContext, fetcher: typeof fetch = fetch): Promise<Response> {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return error(405, 'method_not_allowed', { Allow: 'GET, HEAD' });
  }
  const incoming = new URL(request.url);
  if (!ALLOWED.has(incoming.pathname)) return error(404, 'not_found');
  if (new TextEncoder().encode(incoming.search.slice(1)).length > MAX_QUERY_BYTES) {
    return error(414, 'query_too_long');
  }
  const base = originBase(env.ORIGIN_URL);
  if (!base || !env.ORIGIN_SECRET) return error(500, 'not_configured');

  // Built fresh: never the visitor's headers object.
  const headers = new Headers();
  for (const name of FORWARD_REQUEST) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip !== null) headers.set('CF-Connecting-IP', ip);
  headers.set('X-Origin-Secret', env.ORIGIN_SECRET);

  let status: number;
  let contentType: string | null;
  let upstreamHeaders: Headers;
  let body: string;
  try {
    // The allow-listed constant, not the visitor's path; the query string exactly as the visitor sent it.
    const upstream = await fetcher(`${base}${incoming.pathname}${incoming.search}`, {
      method: 'GET',
      headers,
      redirect: 'manual',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = upstream.status;
    upstreamHeaders = upstream.headers;
    contentType = upstream.headers.get('Content-Type');
    body = await upstream.text();
    // Only JSON goes back, and never a redirect: an HTML error page or a Location could carry the backend's address.
    if (status >= 300 && status < 400) throw new Error('redirect');
    if (!isJsonType(contentType)) throw new Error('not json');
    JSON.parse(body);
  } catch {
    // Network failure, timeout, or not JSON. The error's message may name the backend: never used.
    return error(502, 'upstream_unavailable');
  }

  const out = new Headers({ 'X-Content-Type-Options': 'nosniff' });
  for (const name of PASS_RESPONSE) {
    const value = upstreamHeaders.get(name);
    if (value !== null) out.set(name, value);
  }
  return new Response(request.method === 'HEAD' ? null : body, { status, headers: out });
}
