/** Depth motion for the scenes: mouse parallax, device tilt, and a slow drift when tilt is not available. */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { Tier } from './tier';

export type TiltState = 'idle' | 'needs-permission' | 'active' | 'denied' | 'unsupported';

interface Offset {
  x: number;
  y: number;
}

const ZERO: Offset = { x: 0, y: 0 };
const SMOOTHING = 0.15; // Share of the remaining distance covered each frame.
const SETTLED = 0.001;
const FULL_TILT_DEG = 30;
const SENSOR_WAIT_MS = 1500;
const DRIFT_X = 0.15;
const DRIFT_Y = 0.1;
const DRIFT_X_PERIOD_MS = 20_000;
const DRIFT_Y_PERIOD_MS = 27_000;

// Adding 0 turns -0 (from the axis swaps) into 0.
const clamp = (value: number) => Math.min(1, Math.max(-1, value)) + 0;

/** Runs `start` while the page is visible and its cleanup whenever the page is hidden. */
function whileVisible(start: () => () => void): () => void {
  let stop: (() => void) | undefined;
  const sync = () => {
    if (document.hidden) {
      stop?.();
      stop = undefined;
    } else stop ??= start();
  };
  document.addEventListener('visibilitychange', sync);
  sync();
  return () => {
    document.removeEventListener('visibilitychange', sync);
    stop?.();
  };
}

/** Low-pass filter: at most one publish per animation frame, and no frames once it reaches the target. */
function createEaser(publish: (offset: Offset) => void) {
  let current = ZERO;
  let target = ZERO;
  let frame = 0;
  const run = () => {
    if (!frame && (current.x !== target.x || current.y !== target.y)) frame = requestAnimationFrame(step);
  };
  const step = () => {
    frame = 0;
    const x = current.x + (target.x - current.x) * SMOOTHING;
    const y = current.y + (target.y - current.y) * SMOOTHING;
    const settled = Math.abs(target.x - x) < SETTLED && Math.abs(target.y - y) < SETTLED;
    current = settled ? target : { x, y };
    publish(current);
    run();
  };
  return {
    run,
    to(next: Offset) {
      target = next;
      run();
    },
    pause() {
      cancelAnimationFrame(frame);
      frame = 0;
    },
  };
}

const mediaList = (query: string) =>
  typeof window.matchMedia === 'function' ? window.matchMedia(query) : undefined;

/** Live media query; false where matchMedia is missing. */
function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = mediaList(query);
      list?.addEventListener('change', onChange);
      return () => list?.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => mediaList(query)?.matches ?? false);
}

/** Mouse position over the window, -1 to 1 on each axis. */
export function usePointerParallax(enabled = true): Offset {
  const [offset, setOffset] = useState(ZERO);

  useEffect(() => {
    if (!enabled) return;
    const easer = createEaser(setOffset);
    const onMove = (event: PointerEvent) => {
      // A finger dragging the page must not drag the scene.
      if (event.pointerType !== 'mouse' || !window.innerWidth || !window.innerHeight) return;
      easer.to({
        x: clamp((event.clientX / window.innerWidth) * 2 - 1),
        y: clamp((event.clientY / window.innerHeight) * 2 - 1),
      });
    };
    const stop = whileVisible(() => {
      window.addEventListener('pointermove', onMove, { passive: true });
      easer.run();
      return () => {
        window.removeEventListener('pointermove', onMove);
        easer.pause();
      };
    });
    return () => {
      stop();
      setOffset(ZERO);
    };
  }, [enabled]);

  return enabled ? offset : ZERO;
}

// iOS adds a static permission call that the DOM types do not know about.
const orientationApi = () =>
  typeof DeviceOrientationEvent === 'function'
    ? (DeviceOrientationEvent as typeof DeviceOrientationEvent & { requestPermission?: () => Promise<string> })
    : undefined;

function screenAngle(): number {
  // window.orientation is the only source on older iOS.
  const angle = window.screen?.orientation?.angle ?? Number((window as { orientation?: unknown }).orientation ?? 0);
  return ((angle % 360) + 360) % 360;
}

/** Shortest signed difference for an angle that repeats every `period` degrees. */
const angleDelta = (from: number, to: number, period: number) =>
  ((((to - from + period / 2) % period) + period) % period) - period / 2;

/** Moves the sensor's device axes onto the screen's axes. */
function toScreenAxes(beta: number, gamma: number, angle: number): Offset {
  if (angle === 90) return { x: beta, y: -gamma };
  if (angle === 180) return { x: -gamma, y: -beta };
  if (angle === 270) return { x: -beta, y: gamma };
  return { x: gamma, y: beta };
}

/**
 * Device tilt, -1 to 1 on each axis, measured from how the device was first held.
 * `request` must be called straight from a tap. With `drift`, a denied or missing sensor moves slowly on its own.
 */
export function useTilt(enabled = true, drift = true) {
  const [permission, setPermission] = useState<'prompt' | 'granted' | 'denied'>(() =>
    orientationApi()?.requestPermission ? 'prompt' : 'granted',
  );
  const [sensor, setSensor] = useState<'idle' | 'active' | 'unsupported'>('idle');
  const [offset, setOffset] = useState(ZERO);

  const state: TiltState = !enabled
    ? 'idle'
    : !orientationApi()
      ? 'unsupported'
      : permission === 'prompt'
        ? 'needs-permission'
        : permission === 'denied'
          ? 'denied'
          : sensor;

  // Not async before the call: iOS rejects it once the tap handler has returned.
  const request = useCallback(async (): Promise<void> => {
    const api = orientationApi();
    if (!enabled || !api?.requestPermission) return;
    try {
      setPermission((await api.requestPermission()) === 'granted' ? 'granted' : 'denied');
    } catch {
      setPermission('denied');
    }
  }, [enabled]);

  const listening = enabled && permission === 'granted';
  useEffect(() => {
    if (!listening || !orientationApi()) return;
    const easer = createEaser(setOffset);
    let neutral: { beta: number; gamma: number; angle: number } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // shortcut: beta/gamma flip when a landscape device is held near vertical; use the gravity vector if that shows.
    const onReading = ({ beta, gamma }: DeviceOrientationEvent) => {
      if (typeof beta !== 'number' || typeof gamma !== 'number' || !Number.isFinite(beta + gamma)) return;
      clearTimeout(timer);
      setSensor('active');
      const angle = screenAngle();
      if (neutral?.angle !== angle) neutral = { beta, gamma, angle };
      const moved = toScreenAxes(angleDelta(neutral.beta, beta, 360), angleDelta(neutral.gamma, gamma, 180), angle);
      easer.to({ x: clamp(moved.x / FULL_TILT_DEG), y: clamp(moved.y / FULL_TILT_DEG) });
    };
    const stop = whileVisible(() => {
      window.addEventListener('deviceorientation', onReading);
      // The listener stays after giving up, so a slow sensor can still take over.
      if (!neutral) timer = setTimeout(() => setSensor('unsupported'), SENSOR_WAIT_MS);
      easer.run();
      return () => {
        window.removeEventListener('deviceorientation', onReading);
        clearTimeout(timer);
        easer.pause();
      };
    });
    return () => {
      stop();
      setSensor('idle');
      setOffset(ZERO);
    };
  }, [listening]);

  const drifting = drift && (state === 'denied' || state === 'unsupported');
  useEffect(() => {
    if (!drifting) return;
    // Counted from frame to frame, so time spent hidden does not make the scene jump.
    let elapsed = 0;
    const stop = whileVisible(() => {
      let last: number | undefined;
      const step = (now: number) => {
        elapsed += last === undefined ? 0 : now - last;
        last = now;
        setOffset({
          x: DRIFT_X * Math.sin((elapsed / DRIFT_X_PERIOD_MS) * 2 * Math.PI),
          y: DRIFT_Y * Math.sin((elapsed / DRIFT_Y_PERIOD_MS) * 2 * Math.PI),
        });
        frame = requestAnimationFrame(step);
      };
      let frame = requestAnimationFrame(step);
      return () => cancelAnimationFrame(frame);
    });
    return () => {
      stop();
      setOffset(ZERO);
    };
  }, [drifting]);

  return { state, request, ...(enabled ? offset : ZERO) };
}

/** The one motion source for the UI, including the state and request for its "allow motion" button. */
export function useParallax(tier: Tier) {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const finePointer = useMediaQuery('(pointer: fine)');
  const enabled = tier !== 'low' && !reducedMotion;
  // No drift next to a mouse: the two would fight.
  const tilt = useTilt(enabled, !finePointer);
  const usePointer = finePointer && tilt.state !== 'active';
  const pointer = usePointerParallax(enabled && usePointer);
  const { x, y } = usePointer ? pointer : tilt;
  return { x, y, tilt: { state: tilt.state, request: tilt.request } };
}
