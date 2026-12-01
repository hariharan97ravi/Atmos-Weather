import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { detectTier, measureFps, type TierEnv } from '../tier';

const env = (patch: Partial<TierEnv> = {}): TierEnv => ({
  cores: 8, memoryGb: 8, reducedMotion: false, saveData: false, ...patch,
});

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
}

beforeEach(() => {
  vi.useFakeTimers();
  setHidden(false);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('test_reduced_motion_forces_low', () => {
  expect(detectTier(env({ reducedMotion: true, fps: 60 }))).toBe('low');
  expect(detectTier(env({ saveData: true }))).toBe('low');
});

test.each<[number, number | undefined, string]>([
  [8, 8, 'high'],
  [8, undefined, 'high'],
  [2, 8, 'low'],
  [8, 2, 'low'],
  [4, 8, 'medium'],
  [8, 4, 'medium'],
  [Number.NaN, 8, 'medium'],
  [0, undefined, 'medium'],
  [8, Number.NaN, 'high'],
  [8, 0, 'high'],
])('test_base_tier_from_hardware (%s cores, %s GB)', (cores, memoryGb, expected) => {
  expect(detectTier(env({ cores, memoryGb }))).toBe(expected);
});

test('test_low_fps_drops_one_tier', () => {
  expect(detectTier(env({ fps: 39 }))).toBe('medium');
  expect(detectTier(env({ cores: 4, fps: 20 }))).toBe('low');
  expect(detectTier(env({ cores: 2, fps: 20 }))).toBe('low');
  expect(detectTier(env({ fps: 40 }))).toBe('high');
});

test('test_measure_fps_counts_animation_frames', async () => {
  const result = measureFps(1000);
  await vi.advanceTimersByTimeAsync(1100);
  // Fake animation frames run every 16 ms.
  expect(await result).toBeCloseTo(62.5, 0);
  expect(vi.getTimerCount()).toBe(0);
});

test('test_measure_fps_is_undefined_when_hidden', async () => {
  setHidden(true);
  await expect(measureFps()).resolves.toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

test('test_measure_fps_gives_up_when_page_becomes_hidden', async () => {
  const result = measureFps(1000);
  await vi.advanceTimersByTimeAsync(300);
  setHidden(true);
  document.dispatchEvent(new Event('visibilitychange'));
  await expect(result).resolves.toBeUndefined();
  expect(vi.getTimerCount()).toBe(0);
});

test('test_measure_fps_is_undefined_without_raf', async () => {
  vi.stubGlobal('requestAnimationFrame', undefined);
  await expect(measureFps()).resolves.toBeUndefined();
});

test('test_measure_fps_reports_a_low_estimate_when_frames_stall', async () => {
  let sent = 0;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    if (sent < 11) setTimeout(callback, 16, 16 * ++sent);
    return 1;
  });
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const result = measureFps(1000);
  await vi.advanceTimersByTimeAsync(2000);
  // 10 frames after the first, over the 2 seconds waited.
  await expect(result).resolves.toBe(5);
});

test('test_measure_fps_never_hangs_when_frames_stop', async () => {
  vi.stubGlobal('requestAnimationFrame', () => 1);
  vi.stubGlobal('cancelAnimationFrame', () => {});
  const result = measureFps(1000);
  await vi.advanceTimersByTimeAsync(2000);
  await expect(result).resolves.toBeUndefined();
});
