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

/** Saves a chosen place as the most recent one, replacing any other entry for the same grid cell. */
export function rememberPlace(place: Place): void {
  const cell = ({ lat, lon }: Place) => `${roundCoord(lat)},${roundCoord(lon)}`;
  savePlaces([place, ...loadPlaces().filter((saved) => cell(saved) !== cell(place))]);
}
