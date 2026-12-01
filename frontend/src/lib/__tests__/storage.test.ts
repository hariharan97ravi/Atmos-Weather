import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { loadPlaces, rememberPlace, savePlaces, type Place } from '../storage';

const place = (n: number): Place => ({ name: `City ${n}`, admin: null, country: 'India', lat: n, lon: -n });
const KEY = 'atmos.places';

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

test('test_storage_survives_blocked_localstorage', () => {
  // Browsers that block site data throw on the property access itself.
  const getter = vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
    throw new DOMException('blocked', 'SecurityError');
  });
  expect(loadPlaces()).toEqual([]);
  expect(() => savePlaces([place(1)])).not.toThrow();
  expect(getter).toHaveBeenCalledTimes(2);
});

test('test_storage_survives_full_quota', () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new DOMException('full', 'QuotaExceededError');
  });
  expect(() => savePlaces([place(1)])).not.toThrow();
});

test('test_storage_caps_at_8_keeping_the_first', () => {
  const ten = Array.from({ length: 10 }, (_, i) => place(i));
  savePlaces(ten);
  expect(JSON.parse(localStorage.getItem(KEY) ?? '')).toEqual(ten.slice(0, 8).map((p) => ({ ...p, lon: p.lon + 0 })));
  localStorage.setItem(KEY, JSON.stringify(ten));
  expect(loadPlaces().map((p) => p.name)).toEqual(ten.slice(0, 8).map((p) => p.name));
});

test('test_storage_never_keeps_precise_coordinates_or_extra_fields', () => {
  const precise = { ...place(1), lat: 12.971599, lon: -0.04, accuracy: 5 };
  savePlaces([precise]);
  expect(localStorage.getItem(KEY)).toBe(
    '[{"name":"City 1","admin":null,"country":"India","lat":13,"lon":0}]',
  );
  localStorage.setItem(KEY, JSON.stringify([precise]));
  expect(loadPlaces()).toEqual([{ ...place(1), lat: 13, lon: 0 }]);
});

test('test_storage_skips_corrupt_and_invalid_entries', () => {
  expect(loadPlaces()).toEqual([]);
  for (const raw of ['{not json', 'null', '"text"', '{"name":"x"}']) {
    localStorage.setItem(KEY, raw);
    expect(loadPlaces(), raw).toEqual([]);
  }
  const bad: unknown[] = [
    null,
    5,
    [],
    { ...place(1), name: '' },
    { ...place(1), name: 7 },
    { ...place(1), admin: 7 },
    { name: 'x', country: null, lat: 1, lon: 1 },
    { ...place(1), country: false },
    { ...place(1), lat: '1' },
    { ...place(1), lat: 90.1 },
    { ...place(1), lon: -180.1 },
    { ...place(1), lon: null },
  ];
  localStorage.setItem(KEY, JSON.stringify([...bad, place(2)]));
  expect(loadPlaces()).toEqual([place(2)]);
});

test('test_remember_place_prepends_dedupes_by_cell_and_keeps_8', () => {
  savePlaces(Array.from({ length: 8 }, (_, i) => place(i + 1)));
  rememberPlace({ ...place(3), name: 'Again', lat: 3.04 });
  expect(loadPlaces().map((p) => p.name)).toEqual(
    ['Again', 'City 1', 'City 2', 'City 4', 'City 5', 'City 6', 'City 7', 'City 8'],
  );
  rememberPlace(place(20));
  expect(loadPlaces()).toHaveLength(8);
  expect(loadPlaces()[0]?.name).toBe('City 20');
});
