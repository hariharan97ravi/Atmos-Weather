/** Picks how heavy the scene may be on this device. */
export type Tier = 'high' | 'medium' | 'low';

export interface TierEnv {
  cores: number;
  memoryGb?: number;
  reducedMotion: boolean;
  saveData: boolean;
  fps?: number;
}

const MIN_FPS = 40;
// Extra time before giving up on frames that stop arriving without the page being hidden.
const FPS_GRACE_MS = 1000;

const isPositive = (value: number | undefined): value is number =>
  value !== undefined && Number.isFinite(value) && value > 0;

export function detectTier({ cores, memoryGb, reducedMotion, saveData, fps }: TierEnv): Tier {
  if (reducedMotion || saveData) return 'low';
  const usableCores = isPositive(cores) ? cores : 4;
  const memory = isPositive(memoryGb) ? memoryGb : Infinity;
  const base: Tier =
    usableCores <= 2 || memory <= 2 ? 'low' : usableCores <= 4 || memory <= 4 ? 'medium' : 'high';
  if (fps === undefined || !(fps < MIN_FPS)) return base;
  return base === 'high' ? 'medium' : 'low';
}

/** Average frame rate (a low estimate if frames stall), or undefined when it cannot be measured (hidden page, no frames). */
export function measureFps(durationMs = 1000): Promise<number | undefined> {
  if (typeof requestAnimationFrame !== 'function' || document.hidden) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    let start: number | undefined;
    let frames = 0;
    let frame = 0;
    const finish = (fps?: number) => {
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      resolve(fps);
    };
    const onVisibilityChange = () => {
      if (document.hidden) finish();
    };
    const tick = (now: number) => {
      if (start === undefined) start = now;
      else frames++;
      const elapsed = now - start;
      if (elapsed >= durationMs && elapsed > 0) finish((frames * 1000) / elapsed);
      else frame = requestAnimationFrame(tick);
    };
    const waitMs = durationMs + FPS_GRACE_MS;
    // Frames that started and then stalled on a visible page mean a slow device, not an unknown one.
    const timeout = setTimeout(
      () => finish(start === undefined || document.hidden ? undefined : (frames * 1000) / waitMs),
      waitMs,
    );
    document.addEventListener('visibilitychange', onVisibilityChange);
    frame = requestAnimationFrame(tick);
  });
}
