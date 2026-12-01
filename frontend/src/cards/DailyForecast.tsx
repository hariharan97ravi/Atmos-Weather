import type { DayPoint } from '../lib/api';
import type { Tier } from '../lib/tier';
import type { UnitSystem } from '../lib/units';
import { CardShell, Settle, useCardMotion } from './CardShell';
import { ConditionIcon } from './ConditionIcon';
import { clamp01, DASH, dateIn, isDate, num, rounded, weekday } from './format';

export interface DailyForecastProps {
  days: DayPoint[];
  timeZone: string;
  /** The current time in epoch milliseconds. */
  now: number;
  units: UnitSystem;
  tier: Tier;
}

const SHOWN = 10;

/** A colour for a temperature, from cold blue to hot red. */
function warmth(value: number, units: UnitSystem): string {
  const celsius = units === 'imperial' ? ((value - 32) * 5) / 9 : value;
  return `hsl(${Math.round(215 - 207 * clamp01((celsius + 10) / 45))} 82% 52%)`;
}

const percent = (share: number) => `${Math.round(share * 1000) / 10}%`;

export function DailyForecast({ days, timeZone, now, units, tier }: DailyForecastProps) {
  const motion = useCardMotion(tier);
  const today = dateIn(now, timeZone);
  // YYYY-MM-DD sorts as text. Without today's date every row is kept and named by weekday.
  const shown = days.filter(({ date }) => !(today !== null && isDate(date) && date < today)).slice(0, SHOWN);
  const temps = shown.flatMap((day) => [num(day.temp_min), num(day.temp_max)]).filter((t) => t !== null);
  const coldest = Math.min(...temps);
  const span = Math.max(...temps) - coldest;
  return (
    <CardShell title="10-day forecast" icon="M5 5h14v15H5ZM5 10h14M9 3v4M15 3v4" tier={tier}>
      {shown.length === 0 ? (
        <p className="atm-value">{DASH}</p>
      ) : (
        <ol>
          {shown.map((day, i) => {
            const low = num(day.temp_min);
            const high = num(day.temp_max);
            const isToday = today !== null && day.date === today;
            return (
              <Settle
                key={i}
                as="li"
                motion={motion}
                delay={i * 0.05}
                from={{ opacity: 0, transform: 'translateY(8px)' }}
                to={{ opacity: 1, transform: 'translateY(0px)' }}
                className="atm-day relative"
              >
                <span className="font-semibold">{isToday ? 'Today' : weekday(day.date)}</span>
                <span className="flex flex-col items-center">
                  <ConditionIcon condition={day.condition} animate={motion !== 'none' && isToday} />
                  {(num(day.precip_probability) ?? 0) >= 10 && (
                    <span className="atm-chance">
                      <span className="sr-only">Chance of rain </span>
                      {rounded(day.precip_probability, '%')}
                    </span>
                  )}
                </span>
                <span className="atm-soft text-right tabular-nums">
                  <span className="sr-only">Low </span>
                  {rounded(low, '°')}
                </span>
                <span className="atm-range" aria-hidden="true">
                  {low !== null && high !== null && (
                    <Settle
                      motion={motion}
                      delay={0.15 + i * 0.05}
                      className="atm-range-bar"
                      style={{
                        left: percent(span > 0 ? (Math.min(low, high) - coldest) / span : 0),
                        width: percent(span > 0 ? Math.abs(high - low) / span : 1),
                        background: `linear-gradient(90deg, ${warmth(low, units)}, ${warmth(high, units)})`,
                      }}
                      from={{ transform: 'scaleX(0)' }}
                      to={{ transform: 'scaleX(1)' }}
                    />
                  )}
                </span>
                <span className="atm-temp text-right">
                  <span className="sr-only">High </span>
                  {rounded(high, '°')}
                </span>
              </Settle>
            );
          })}
        </ol>
      )}
    </CardShell>
  );
}
