import type { Tier } from '../lib/tier';
import { CardShell, Graphic, Settle, useCardMotion } from './CardShell';
import { formatTime, num, parseTime, sunProgress } from './format';

export interface SunArcCardProps {
  /** The current time in epoch milliseconds. */
  value: number | null;
  sunrise: string | null;
  sunset: string | null;
  timeZone: string;
  tier: Tier;
}

export function SunArcCard({ value, sunrise, sunset, timeZone, tier }: SunArcCardProps) {
  const motion = useCardMotion(tier);
  const now = new Date(num(value) ?? NaN);
  const rise = parseTime(sunrise);
  const set = parseTime(sunset);
  const known = !Number.isNaN(now.getTime()) && set > rise;
  const progress = sunProgress(now, rise, set);
  const up = known && now >= rise && now <= set;
  const times = [
    ['Sunrise', sunrise],
    ['Sunset', sunset],
  ] as const;
  return (
    <CardShell title="Sun" icon="M3 18h18M7 18a5 5 0 0 1 10 0M12 4v5M9.5 6.5 12 4l2.5 2.5" tier={tier}>
      <dl>
        {times.map(([label, time]) => (
          <div key={label} className="flex flex-wrap items-baseline justify-between gap-x-2">
            <dt className="atm-note">{label}</dt>
            <dd className="atm-value atm-value-small">{formatTime(time, timeZone)}</dd>
          </div>
        ))}
      </dl>
      <Graphic empty={!known}>
        <div className="atm-sky">
          <div className="atm-arc" />
          {known && (
            // The arm turns about the middle of the arc, carrying the sun from the left end to the right.
            <Settle
              motion={motion}
              className="atm-sun-arm"
              from={{ transform: 'rotate(0deg)' }}
              to={{ transform: `rotate(${Math.round(progress * 180)}deg)` }}
            >
              <span className="atm-sun-dot" data-up={up} />
            </Settle>
          )}
          <div className="atm-horizon" />
        </div>
      </Graphic>
    </CardShell>
  );
}
