export type UnitSystem = 'metric' | 'imperial';

const IMPERIAL_LOCALES = ['en-US', 'en-LR', 'my-MM'];

export function defaultUnits(locale: string): UnitSystem {
  try {
    // Normalizes case and drops script subtags; throws on a malformed tag.
    const { language, region } = new Intl.Locale(locale.replaceAll('_', '-'));
    return IMPERIAL_LOCALES.includes(`${language}-${region}`) ? 'imperial' : 'metric';
  } catch {
    return 'metric';
  }
}

export function formatValue(value: number | null, unit: string): string {
  if (value === null || !Number.isFinite(value)) return '—';
  // String(-0) is "0", so a value that rounds to -0 shows without the sign.
  return `${Number(value.toFixed(2))}${unit}`;
}

/** Snaps a coordinate to the 0.1 degree grid, so precise positions are never sent or stored. */
export function roundCoord(value: number): number {
  // Adding 0 turns -0 into 0.
  return Math.round(value * 10) / 10 + 0;
}
