import { act, cleanup, render, renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useRunning } from '../../cards/CardShell';
import { ParticleLayer } from '../../scenes/layers/ParticleLayer';
import { sceneFor } from '../../scenes/sceneConfig';
import { useParallax } from '../motion';
import { PausedContext, usePaused } from '../paused';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// jsdom cannot draw: count the paints instead.
const drawn = vi.hoisted(() => ({ count: 0, times: [] as number[] }));
vi.mock('../../scenes/layers/particles', async (original) => ({
  ...(await original<typeof import('../../scenes/layers/particles')>()),
  drawField: (...args: unknown[]) => {
    drawn.count++;
    drawn.times.push(args[6] as number);
  },
}));

let paused: boolean;
const Wrapper = ({ children }: { children: ReactNode }) => <PausedContext value={paused}>{children}</PausedContext>;

beforeEach(() => {
  paused = false;
  drawn.count = 0;
  drawn.times = [];
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({
    setTransform: () => {},
  } as unknown as CanvasRenderingContext2D);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('use_paused_is_false_without_a_provider', () => {
  expect(renderHook(() => usePaused()).result.current).toBe(false);
});

test('useRunning_is_false_when_paused', () => {
  const { result, rerender } = renderHook(() => useRunning().running, { wrapper: Wrapper });
  expect(result.current).toBe(true);
  paused = true;
  rerender();
  expect(result.current).toBe(false);
  paused = false;
  rerender();
  expect(result.current).toBe(true);
});

test('particles_do_not_schedule_frames_when_paused', () => {
  const frame = vi.spyOn(window, 'requestAnimationFrame');
  const spec = sceneFor('rain', true).particle!;
  paused = true;
  const view = render(<ParticleLayer spec={spec} amount={20} active />, { wrapper: Wrapper });
  expect(frame).not.toHaveBeenCalled();
  // A still frame, so paused rain is still there rather than gone.
  expect(drawn.count).toBe(1);

  paused = false;
  view.rerender(<ParticleLayer spec={spec} amount={20} active />);
  expect(frame).toHaveBeenCalled();

  frame.mockClear();
  const cancel = vi.spyOn(window, 'cancelAnimationFrame');
  paused = true;
  view.rerender(<ParticleLayer spec={spec} amount={20} active />);
  expect(cancel).toHaveBeenCalled();
  expect(frame).not.toHaveBeenCalled();
});

test('paused_frame_keeps_the_last_time_and_play_continues_from_it', () => {
  // Frames by hand: each call to run() fires the waiting frame 40 ms after the last.
  let waiting: FrameRequestCallback | undefined;
  let clock = 0;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
    waiting = callback;
    return 1;
  });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => void (waiting = undefined));
  const run = (frames: number) => {
    for (let i = 0; i < frames; i++) {
      const callback = waiting;
      waiting = undefined;
      clock += 40;
      callback?.(clock);
    }
  };
  const spec = sceneFor('rain', true).particle!;
  const view = render(<ParticleLayer spec={spec} amount={20} active />, { wrapper: Wrapper });
  run(6);
  const last = drawn.times[drawn.times.length - 1]!;
  expect(last).toBeGreaterThan(0.1);

  paused = true;
  view.rerender(<ParticleLayer spec={spec} amount={20} active />);
  // The still frame is the one that was on screen, not the start of the loop.
  expect(drawn.times[drawn.times.length - 1]).toBeCloseTo(last, 6);

  paused = false;
  view.rerender(<ParticleLayer spec={spec} amount={20} active />);
  run(3);
  const resumed = drawn.times.slice(-2);
  expect(resumed[0]).toBeGreaterThanOrEqual(last);
  expect(resumed[1]).toBeGreaterThan(last);
});

test('paused_stops_tilt_drift_but_not_the_mouse', () => {
  vi.useFakeTimers();
  // A phone without a tilt sensor: it would drift on its own.
  const media: Record<string, boolean> = {};
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return media[query] ?? false;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal('DeviceOrientationEvent', undefined);
  paused = true;
  const drift = renderHook(() => useParallax('high'), { wrapper: Wrapper });
  act(() => void vi.advanceTimersByTime(5000));
  expect(drift.result.current).toMatchObject({ x: 0, y: 0 });
  expect(vi.getTimerCount()).toBe(0);
  drift.unmount();

  // The mouse is the person's own movement: it still moves the scene.
  media['(pointer: fine)'] = true;
  vi.stubGlobal('innerWidth', 1000);
  vi.stubGlobal('innerHeight', 500);
  const mouse = renderHook(() => useParallax('high'), { wrapper: Wrapper });
  act(() => void window.dispatchEvent(Object.assign(new Event('pointermove'), { clientX: 1000, clientY: 0, pointerType: 'mouse' })));
  act(() => void vi.advanceTimersByTime(1000));
  expect(mouse.result.current).toMatchObject({ x: 1, y: -1 });
});
