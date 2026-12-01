import { roundCoord } from './units';

export interface Place {
  name: string;
  admin: string | null;
  country: string | null;
  lat: number;
  lon: number;
}

const KEY = 'atmos.places';
const MAX_PLACES = 8;

const isTextOrNull = (value: unknown): value is string | null => value === null || typeof value === 'string';

const isWithin = (value: unknown, limit: number): value is number =>
  typeof value === 'number' && Math.abs(value) <= limit;

// Copies only the known fields, with rounded coordinates. null if the shape is wrong.
function toPlace(value: unknown): Place | null {
  if (typeof value !== 'object' || value === null) return null;
  const { name, admin, country, lat, lon } = value as Partial<Record<keyof Place, unknown>>;
  if (typeof name !== 'string' || name === '' || !isTextOrNull(admin) || !isTextOrNull(country)) return null;
  if (!isWithin(lat, 90) || !isWithin(lon, 180)) return null;
  return { name, admin, country, lat: roundCoord(lat), lon: roundCoord(lon) };
}

const toPlaces = (values: unknown[]): Place[] =>
  values
    .map(toPlace)
    .filter((place) => place !== null)
    .slice(0, MAX_PLACES);

export function loadPlaces(): Place[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(stored) ? toPlaces(stored) : [];
  } catch {
    return [];
  }
}

export function savePlaces(p: Place[]): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(toPlaces(p)));
  } catch {
    // Storage blocked or full: saved places are a convenience, so the app carries on.
  }
}

/** The grid cell a place falls in; two places in one cell get the same forecast. */
export const cellOf = ({ lat, lon }: Pick<Place, 'lat' | 'lon'>) => `${roundCoord(lat)},${roundCoord(lon)}`;

/** Saves a chosen place as the most recent one, replacing any other entry for the same grid cell. */
export function rememberPlace(place: Place): void {
  savePlaces([place, ...loadPlaces().filter((saved) => cellOf(saved) !== cellOf(place))]);
}

export function forgetPlace(place: Place): void {
  savePlaces(loadPlaces().filter((saved) => cellOf(saved) !== cellOf(place)));
}

/** The place on screen last time. `device` means it came from the device location and should follow it. */
export interface LastPlace {
  place: Place;
  device: boolean;
}

const LAST_KEY = 'atmos.last';

export function loadLastPlace(): LastPlace | null {
  try {
    const stored = JSON.parse(window.localStorage.getItem(LAST_KEY) ?? 'null') as { place?: unknown; device?: unknown } | null;
    const place = toPlace(stored?.place);
    return place ? { place, device: stored?.device === true } : null;
  } catch {
    return null;
  }
}

export function saveLastPlace({ place, device }: LastPlace): void {
  try {
    window.localStorage.setItem(LAST_KEY, JSON.stringify({ place: toPlace(place), device }));
  } catch {
    // Storage blocked or full: the next start asks for a place again.
  }
}
