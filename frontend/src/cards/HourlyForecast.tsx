import type { HourPoint } from '../lib/api';
import type { Tier } from '../lib/tier';
import { CardShell, Settle, useCardMotion } from './CardShell';
import { ConditionIcon } from './ConditionIcon';
import { DASH, formatHour, num, parseTime, rounded } from './format';

export interface HourlyForecastProps {
  hours: HourPoint[];
  timeZone: string;
  /** The current time in epoch milliseconds. */
  now: number;
  tier: Tier;
}

const HOUR_MS = 3_600_000;
const SHOWN = 24;

export function HourlyForecast({ hours, timeZone, now, tier }: HourlyForecastProps) {
  const motion = useCardMotion(tier);
  // An old cached forecast starts in the past. An unreadable time is kept, and shows a dash.
  const upcoming = hours.filter(({ time }) => !(parseTime(time).getTime() <= now - HOUR_MS)).slice(0, SHOWN);
  return (
    <CardShell title="Hourly forecast" icon="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2" tier={tier} wide>
      {upcoming.length === 0 ? (
        <p className="atm-value">{DASH}</p>
      ) : (
        // Focusable, so the arrow keys scroll it.
        <div className="atm-hours" role="region" aria-label="Next 24 hours, scrolls sideways" tabIndex={0}>
          <ol className="flex w-max gap-1">
            {upcoming.map((hour, i) => (
              <Settle
                key={i}
                as="li"
                motion={motion}
                delay={Math.min(i, 8) * 0.05}
                from={{ opacity: 0, transform: 'translateY(8px)' }}
                to={{ opacity: 1, transform: 'translateY(0px)' }}
                // relative keeps the hidden text inside the scrolling strip, or it widens the page.
                className="relative flex min-w-14 flex-col items-center gap-1.5 py-1"
              >
                <span className="atm-note whitespace-nowrap">
                  {i === 0 && parseTime(hour.time).getTime() <= now ? 'Now' : formatHour(hour.time, timeZone)}
                </span>
                <ConditionIcon condition={hour.condition} night={hour.is_day === false} />
                <span className="atm-chance">
                  {(num(hour.precip_probability) ?? 0) >= 10 && (
                    <>
                      <span className="sr-only">Chance of rain </span>
                      {rounded(hour.precip_probability, '%')}
                    </>
                  )}
                </span>
                <span className="atm-temp">{rounded(hour.temp, '°')}</span>
              </Settle>
            ))}
          </ol>
        </div>
      )}
    </CardShell>
  );
}
