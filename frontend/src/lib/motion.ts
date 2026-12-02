/** Depth motion for the scenes: mouse parallax, device tilt, and a slow drift when tilt is not available. */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { usePaused } from './paused';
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
export function whileVisible(start: () => () => void): () => void {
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

/** The position on screen. Sources share it, so each one carries on from where the last one left it. */
interface Output {
  read(): Offset;
  write(next: Offset): void;
}

/** Goes back to the centre only when motion is switched off, never when the source changes. */
function useOutput(enabled: boolean): [Offset, Output] {
  const [offset, setOffset] = useState(ZERO);
  const [output] = useState((): Output => {
    let current = ZERO;
    return {
      read: () => current,
      write: (next) => {
        current = next;
        setOffset(next);
      },
    };
  });
  useEffect(() => {
    if (!enabled) return;
    return () => output.write(ZERO);
  }, [enabled, output]);
  return [enabled ? offset : ZERO, output];
}

/** One low-pass step from `from` towards `to`. */
const lowPass = (from: Offset, to: Offset): Offset => ({
  x: from.x + (to.x - from.x) * SMOOTHING,
  y: from.y + (to.y - from.y) * SMOOTHING,
});

/** Eases the output: at most one write per animation frame, and no frames once it reaches the target. */
function createEaser(output: Output) {
  // Unset until the source has something to say, so an idle source never moves the output.
  let target: Offset | undefined;
  let frame = 0;
  const run = () => {
    const { x, y } = output.read();
    if (!frame && target && (x !== target.x || y !== target.y)) frame = requestAnimationFrame(step);
  };
  const step = () => {
    frame = 0;
    if (!target) return;
    const next = lowPass(output.read(), target);
    const settled = Math.abs(target.x - next.x) < SETTLED && Math.abs(target.y - next.y) < SETTLED;
    output.write(settled ? target : next);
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
export function useMediaQuery(query: string): boolean {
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

function usePointerSource(enabled: boolean, output: Output): void {
  useEffect(() => {
    if (!enabled) return;
    const easer = createEaser(output);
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
    return stop;
  }, [enabled, output]);
}

/** Mouse position over the window, -1 to 1 on each axis. */
export function usePointerParallax(enabled = true): Offset {
  const [offset, output] = useOutput(enabled);
  usePointerSource(enabled, output);
  return offset;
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

/** Shortest signed difference between two angles in degrees. */
const angleDelta = (from: number, to: number) => ((((to - from + 180) % 360) + 360) % 360) - 180;

const RAD = Math.PI / 180;

/**
 * Left-right (roll) and front-back (pitch) tilt of the screen in degrees.
 * Raw beta and gamma jump near upright, so both are rebuilt from the "up" direction they describe,
 * which moves smoothly. With one axis moving on an unrotated screen they equal gamma and beta.
 */
// shortcut: pitch is unstable with the screen rolled about 90 degrees onto a side edge; hold the last pitch there if it shows.
function screenTilt(beta: number, gamma: number, angle: number) {
  // "Up" in device axes (x right, y to the top edge, z out of the screen), from the W3C Z-X'-Y'' rotation.
  const x = -Math.cos(beta * RAD) * Math.sin(gamma * RAD);
  const y = Math.sin(beta * RAD);
  const z = Math.cos(beta * RAD) * Math.cos(gamma * RAD);
  const [right, top] = angle === 90 ? [-y, x] : angle === 180 ? [-x, -y] : angle === 270 ? [y, -x] : [x, y];
  return { roll: Math.asin(clamp(-right)) / RAD, pitch: Math.atan2(top, z) / RAD };
}

/**
 * Device tilt, -1 to 1 on each axis, measured from how the device was first held.
 * `request` must be called straight from a tap. With `drift`, a denied or missing sensor moves slowly on its own.
 */
export function useTilt(enabled = true, drift = true) {
  const [offset, output] = useOutput(enabled);
  return { ...useTiltSource(enabled, drift, output), ...offset };
}

function useTiltSource(enabled: boolean, drift: boolean, output: Output) {
  const [permission, setPermission] = useState<'prompt' | 'granted' | 'denied'>(() =>
    orientationApi()?.requestPermission ? 'prompt' : 'granted',
  );
  const [sensor, setSensor] = useState<'idle' | 'active' | 'unsupported'>('idle');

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
    const easer = createEaser(output);
    let neutral: { roll: number; pitch: number; angle: number } | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onReading = ({ beta, gamma }: DeviceOrientationEvent) => {
      if (typeof beta !== 'number' || typeof gamma !== 'number' || !Number.isFinite(beta + gamma)) return;
      clearTimeout(timer);
      setSensor('active');
      const angle = screenAngle();
      const now = screenTilt(beta, gamma, angle);
      if (neutral?.angle !== angle) neutral = { ...now, angle };
      easer.to({
        x: clamp((now.roll - neutral.roll) / FULL_TILT_DEG),
        y: clamp(angleDelta(neutral.pitch, now.pitch) / FULL_TILT_DEG),
      });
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
    };
  }, [listening, output]);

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
        const target = {
          x: DRIFT_X * Math.sin((elapsed / DRIFT_X_PERIOD_MS) * 2 * Math.PI),
          y: DRIFT_Y * Math.sin((elapsed / DRIFT_Y_PERIOD_MS) * 2 * Math.PI),
        };
        output.write(lowPass(output.read(), target));
        frame = requestAnimationFrame(step);
      };
      let frame = requestAnimationFrame(step);
      return () => cancelAnimationFrame(frame);
    });
    return stop;
  }, [drifting, output]);

  return { state, request };
}

/** The one motion source for the UI, including the state and request for its "allow motion" button. */
export function useParallax(tier: Tier) {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const finePointer = useMediaQuery('(pointer: fine)');
  const paused = usePaused();
  const enabled = tier !== 'low' && !reducedMotion;
  const [{ x, y }, output] = useOutput(enabled);
  // No drift next to a mouse: the two would fight. Drift moves by itself, so a pause stops it where it is.
  const tilt = useTiltSource(enabled, !finePointer && !paused, output);
  usePointerSource(enabled && finePointer && tilt.state !== 'active', output);
  return { x, y, tilt };
}
