/** The person's choices for units, motion and pausing, kept on this device. */
import { useCallback, useEffect, useState } from 'react';
import { useMediaQuery } from './motion';
import { detectTier, measureFps, type Tier } from './tier';
import type { UnitSystem } from './units';

export type UnitsSetting = 'auto' | UnitSystem;
export type MotionSetting = 'auto' | Tier;

export interface Settings {
  units: UnitsSetting;
  motion: MotionSetting;
  /** Stops everything that moves by itself (lib/paused.ts). */
  paused: boolean;
}

const KEY = 'atmos.settings';
const UNITS: readonly UnitsSetting[] = ['auto', 'metric', 'imperial'];
const MOTION: readonly MotionSetting[] = ['auto', 'high', 'medium', 'low'];
const DEFAULTS: Settings = { units: 'auto', motion: 'auto', paused: false };

const pick = <T extends string>(allowed: readonly T[], value: unknown): T =>
  allowed.includes(value as T) ? (value as T) : allowed[0]!;

export function loadSettings(): Settings {
  try {
    const stored = JSON.parse(window.localStorage.getItem(KEY) ?? 'null') as Partial<Record<keyof Settings, unknown>> | null;
    return { units: pick(UNITS, stored?.units), motion: pick(MOTION, stored?.motion), paused: stored?.paused === true };
  } catch {
    return DEFAULTS;
  }
}

export function saveSettings(settings: Settings): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // Storage blocked or full: the choice still holds until the page closes.
  }
}

export function useSettings() {
  const [settings, setSettings] = useState(loadSettings);
  const update = useCallback((patch: Partial<Settings>) => {
    setSettings((current) => ({ ...current, ...patch }));
  }, []);
  useEffect(() => saveSettings(settings), [settings]);
  return [settings, update] as const;
}

/** Reduced motion always wins, even over a manual choice. */
export function resolveTier(choice: MotionSetting, auto: Tier, reducedMotion: boolean): Tier {
  if (reducedMotion) return 'low';
  return choice === 'auto' ? auto : choice;
}

// Not in every browser's types: Chromium only.
type DeviceNavigator = Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } };

/** The tier in use and the one "auto" would pick. Frame rate is measured once, after the first paint. */
export function useTier(choice: MotionSetting) {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const [fps, setFps] = useState<number>();
  const measure = choice === 'auto';
  useEffect(() => {
    if (!measure || fps !== undefined) return;
    let alive = true;
    const frame = requestAnimationFrame(() => {
      void measureFps().then((value) => {
        if (alive && value !== undefined) setFps(value);
      });
    });
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
    };
  }, [measure, fps]);
  const nav = navigator as DeviceNavigator;
  const auto = detectTier({
    cores: nav.hardwareConcurrency,
    memoryGb: nav.deviceMemory,
    reducedMotion,
    saveData: nav.connection?.saveData === true,
    fps,
  });
  return { tier: resolveTier(choice, auto, reducedMotion), auto, reducedMotion };
}
