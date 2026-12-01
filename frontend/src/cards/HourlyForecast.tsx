import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { HourPoint } from '../lib/api';
import type { Tier } from '../lib/tier';
import { CardShell, Settle, useCardMotion } from './CardShell';
import { ConditionIcon } from './ConditionIcon';
import { DASH, formatHour, num, parseTime, rounded } from './format';
import { curvePath, curvePoints } from './hourlyCurve';

export interface HourlyForecastProps {
  hours: HourPoint[];
  timeZone: string;
  /** The current time in epoch milliseconds. */
  now: number;
  tier: Tier;
}

const HOUR_MS = 3_600_000;
const SHOWN = 24;
/** Only the nearest hours' icons move, so a long strip stays light. */
const MOVING = 6;

/** Where the curve's band sits in the strip, in CSS pixels. */
interface Band {
  top: number;
  height: number;
  step: number;
}

/** Measures the band every hour leaves for the curve, again whenever the strip changes size. */
function useBand(count: number) {
  const ref = useRef<HTMLOListElement>(null);
  const [band, setBand] = useState<Band | null>(null);
  useLayoutEffect(() => {
    const list = ref.current;
    if (!list || typeof ResizeObserver !== 'function') return;
    const measure = () => {
      const item = list.firstElementChild as HTMLElement | null;
      const gap = item?.querySelector<HTMLElement>('.atm-hour-band');
      // Offsets ignore the hours' entrance slide; the width is exact, as every column is the same.
      if (item && gap) setBand({ top: item.offsetTop + gap.offsetTop, height: gap.offsetHeight, step: list.getBoundingClientRect().width / count });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [count]);
  return { ref, band };
}

export function HourlyForecast({ hours, timeZone, now, tier }: HourlyForecastProps) {
  const motion = useCardMotion(tier);
  // An old cached forecast starts in the past. An unreadable time is kept, and shows a dash.
  const upcoming = hours.filter(({ time }) => !(parseTime(time).getTime() <= now - HOUR_MS)).slice(0, SHOWN);
  const { ref, band } = useBand(upcoming.length);
  const started = upcoming.length > 0 && parseTime(upcoming[0]!.time).getTime() <= now;
  const points = band ? curvePoints(upcoming.map((hour) => num(hour.temp)), band.height, band.step) : [];
  const dot = started ? points[0] : null;
  // Only letters, digits and dashes, so the id is safe inside url().
  const shade = `atm-shade${useId().replace(/[^\w-]/g, '')}`;
  return (
    <CardShell title="Hourly forecast" icon="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18ZM12 7v5l3 2" tier={tier}>
      {upcoming.length === 0 ? (
        <div className="atm-hours-empty">
          <p className="atm-value">{DASH}</p>
          <p className="atm-note">Hourly forecast unavailable, refresh to update.</p>
        </div>
      ) : (
        // Focusable, so the arrow keys scroll it.
        <div className="atm-hours" role="region" aria-label="Next 24 hours, scrolls sideways" tabIndex={0}>
          <div className="atm-hours-track">
            {band && (
              <svg
                className="atm-curve"
                style={{ top: band.top, height: band.height }}
                width={band.step * upcoming.length}
                height={band.height}
                aria-hidden="true"
                focusable="false"
              >
                <defs>
                  <linearGradient id={shade} x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" className="atm-curve-shade-top" />
                    <stop offset="1" className="atm-curve-shade-end" />
                  </linearGradient>
                </defs>
                <path fill={`url(#${shade})`} d={curvePath(points, band.height)} />
                <path className="atm-curve-line" d={curvePath(points)} />
                {dot && <circle className="atm-curve-now" cx={dot.x} cy={dot.y} r="4" />}
              </svg>
            )}
            <ol ref={ref} className="atm-hour-list">
              {upcoming.map((hour, i) => (
                <Settle
                  key={i}
                  as="li"
                  motion={motion}
                  delay={Math.min(i, 8) * 0.05}
                  from={{ opacity: 0, transform: 'translateY(8px)' }}
                  to={{ opacity: 1, transform: 'translateY(0px)' }}
                  // relative keeps the hidden text inside the scrolling strip, or it widens the page.
                  className="atm-hour relative"
                >
                  <span className="atm-hour-time atm-note whitespace-nowrap">
                    {i === 0 && started ? 'Now' : formatHour(hour.time, timeZone)}
                  </span>
                  <ConditionIcon condition={hour.condition} night={hour.is_day === false} animate={motion !== 'none' && i < MOVING} />
                  <span className="atm-chance">
                    {(num(hour.precip_probability) ?? 0) >= 10 && (
                      <>
                        <span className="sr-only">Chance of rain </span>
                        {rounded(hour.precip_probability, '%')}
                      </>
                    )}
                  </span>
                  <span className="atm-temp">{rounded(hour.temp, '°')}</span>
                  <span className="atm-hour-band" aria-hidden="true" />
                </Settle>
              ))}
            </ol>
          </div>
        </div>
      )}
    </CardShell>
  );
}
