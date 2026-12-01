/** Device location, and a place name for it. Coordinates are never logged. */

export interface Coords {
  lat: number;
  lon: number;
}

export interface GeoError {
  error: 'denied' | 'timeout' | 'unavailable' | 'unsupported';
}

export function isGeoError(result: Coords | GeoError): result is GeoError {
  return 'error' in result;
}

/** Never rejects, and always settles within timeoutMs. */
export function getDeviceLocation(timeoutMs = 10_000): Promise<Coords | GeoError> {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve({ error: 'unsupported' });
      return;
    }
    // The browser's own timeout does not run while the permission prompt is unanswered.
    const timer = setTimeout(() => resolve({ error: 'timeout' }), timeoutMs);
    const settle = (result: Coords | GeoError) => {
      clearTimeout(timer);
      resolve(result);
    };
    try {
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => settle({ lat: coords.latitude, lon: coords.longitude }),
        ({ code }) => settle({ error: code === 1 ? 'denied' : code === 3 ? 'timeout' : 'unavailable' }),
        { timeout: timeoutMs, maximumAge: 300_000 },
      );
    } catch {
      settle({ error: 'unavailable' });
    }
  });
}

const REVERSE_URL = 'https://api.bigdatacloud.net/data/reverse-geocode-client';
const REVERSE_TIMEOUT_MS = 5_000;

/**
 * Names the device's current location, or returns null.
 *
 * Only pass coordinates that getDeviceLocation() has just returned. BigDataCloud's fair-use policy limits
 * this client endpoint to the device's real current location, so never use it for searched, saved or other
 * stored coordinates. They are sent unrounded, from the browser to BigDataCloud only, never to our server.
 */
export async function reverseGeocode(c: Coords): Promise<string | null> {
  // Without coordinates the endpoint answers with a guess from the IP address.
  if (!Number.isFinite(c.lat) || !Number.isFinite(c.lon)) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REVERSE_TIMEOUT_MS);
  try {
    const url = new URL(REVERSE_URL);
    url.search = new URLSearchParams({
      latitude: String(c.lat),
      longitude: String(c.lon),
      localityLanguage: navigator.language.split('-')[0] || 'en',
    }).toString();
    const response = await fetch(url, { credentials: 'omit', signal: controller.signal });
    if (!response.ok) return null;
    const body = (await response.json()) as Record<string, unknown> | null;
    const names = [body?.city, body?.locality, body?.principalSubdivision];
    return names.find((name): name is string => typeof name === 'string' && name.trim() !== '') ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
