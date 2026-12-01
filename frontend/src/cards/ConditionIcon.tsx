/** A small line icon for a forecast hour or day, with the condition as hidden text. */
import { conditionLabel } from './format';

const LOW_CLOUD = 'M7 14a4 4 0 0 1-.5-7.9A5.5 5.5 0 0 1 17 6.5a3.8 3.8 0 0 1 0 7.5Z';
const SUN = 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2';
const MOON = 'M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5Z';
const BEHIND_CLOUD = 'M9 20a3.5 3.5 0 0 1-.4-7A5 5 0 0 1 18 14a3 3 0 0 1 0 6Z';
const SMALL_SUN = 'M5.5 9.5a3.5 3.5 0 0 1 6-3M7 1.5v1.5M1.5 8H3M3 4l1 1M12 3l-1 1';
const SMALL_MOON = 'M11 3a5 5 0 0 0-6 7 5 5 0 0 1 6-7Z';

const PATHS = new Map<string, string>([
  ['cloudy', 'M7 18a4 4 0 0 1-.5-8A5.5 5.5 0 0 1 17 9.5a4.3 4.3 0 0 1 0 8.5Z'],
  ['fog', `${LOW_CLOUD}M4 18h16M7 21h10`],
  ['drizzle', `${LOW_CLOUD}M8 18v1M12 20v1M16 18v1`],
  ['rain', `${LOW_CLOUD}M9 17l-1 4M15 17l-1 4`],
  ['heavy_rain', `${LOW_CLOUD}M7 17l-1.5 5M12 17l-1.5 5M17 17l-1.5 5`],
  ['thunderstorm', `${LOW_CLOUD}M13 15l-3 4h4l-3 4`],
  ['snow', `${LOW_CLOUD}M8 18h.01M12 21h.01M16 18h.01`],
  ['wind', 'M3 8h10a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 18h6'],
  ['extreme_heat', 'M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0ZM18 5h3M18 9h3'],
]);

function pathFor(condition: string, night: boolean): string {
  if (condition === 'clear') return night ? MOON : SUN;
  if (condition === 'partly_cloudy') return BEHIND_CLOUD + (night ? SMALL_MOON : SMALL_SUN);
  // An unknown condition draws a dash.
  return PATHS.get(condition) ?? 'M7 12h10';
}

export function ConditionIcon({ condition, night = false }: { condition: string; night?: boolean }) {
  return (
    <span className="atm-condition">
      <svg className="atm-icon size-6" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d={pathFor(condition, night)} />
      </svg>
      <span className="sr-only">{conditionLabel(condition)}</span>
    </span>
  );
}
