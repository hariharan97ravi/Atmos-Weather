/** The one rule for VITE_API_URL, shared by the build (vite.config.ts) and the API client. */
export function isApiUrl(value: string): boolean {
  if (value === '/') return true; // same origin
  // The pattern is needed because URL() also accepts forms such as "http:host".
  if (!/^https?:\/\/[^/]/i.test(value)) return false;
  try {
    const url = new URL(value);
    // No credentials (they would ship to browsers), and no ? or # (the API path would land after them).
    return !url.username && !url.password && !/[?#]/.test(value);
  } catch {
    return false;
  }
}
