/** The one rule for VITE_API_URL, shared by the build (vite.config.ts) and the API client. */
export function isApiUrl(value: string): boolean {
  if (value === '/') return true; // same origin
  // The pattern is needed because URL() also accepts forms such as "http:host".
  if (!/^https?:\/\/[^/]/i.test(value)) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}
