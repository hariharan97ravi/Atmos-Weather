import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { loadSettings, resolveTier, saveSettings } from '../settings';
import { loadLastPlace, saveLastPlace } from '../storage';

beforeEach(() => window.localStorage.clear());
afterEach(() => vi.restoreAllMocks());

test('test_settings_persist_and_bad_values_fall_back_to_auto', () => {
  expect(loadSettings()).toEqual({ units: 'auto', motion: 'auto' });
  saveSettings({ units: 'imperial', motion: 'medium' });
  expect(loadSettings()).toEqual({ units: 'imperial', motion: 'medium' });
  window.localStorage.setItem('atmos.settings', JSON.stringify({ units: 'kelvin', motion: 'warp' }));
  expect(loadSettings()).toEqual({ units: 'auto', motion: 'auto' });
  window.localStorage.setItem('atmos.settings', '{not json');
  expect(loadSettings()).toEqual({ units: 'auto', motion: 'auto' });
});

test('test_settings_storage_errors_are_swallowed', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('full');
  });
  expect(() => saveSettings({ units: 'metric', motion: 'low' })).not.toThrow();
  expect(loadSettings()).toEqual({ units: 'auto', motion: 'auto' });
  expect(() => saveLastPlace({ place: { name: 'A', admin: null, country: null, lat: 1, lon: 2 }, device: false })).not.toThrow();
  expect(loadLastPlace()).toBeNull();
});

test('test_reduced_motion_beats_manual_override', () => {
  expect(resolveTier('auto', 'medium', false)).toBe('medium');
  expect(resolveTier('high', 'low', false)).toBe('high');
  expect(resolveTier('low', 'high', false)).toBe('low');
  for (const choice of ['auto', 'high', 'medium', 'low'] as const) expect(resolveTier(choice, 'high', true)).toBe('low');
});

test('test_last_place_is_stored_rounded_and_validated', () => {
  saveLastPlace({ place: { name: 'Paris', admin: 'IDF', country: 'France', lat: 48.8584, lon: 2.2945 }, device: true });
  expect(window.localStorage.getItem('atmos.last')).not.toMatch(/48\.85|2\.29/);
  expect(loadLastPlace()).toEqual({
    place: { name: 'Paris', admin: 'IDF', country: 'France', lat: 48.9, lon: 2.3 },
    device: true,
  });
  window.localStorage.setItem('atmos.last', JSON.stringify({ place: { name: '', lat: 1, lon: 2 }, device: true }));
  expect(loadLastPlace()).toBeNull();
  window.localStorage.setItem('atmos.last', JSON.stringify({ place: { name: 'X', admin: null, country: null, lat: 1, lon: 2 }, device: 'yes' }));
  expect(loadLastPlace()?.device).toBe(false);
});
