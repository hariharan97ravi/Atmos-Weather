import type { Tier } from '../lib/tier';
import type { UnitSystem } from '../lib/units';
import { CardShell, Graphic, useCardMotion } from './CardShell';
import { normalizeDegrees, num, positive, rounded, speedUnit, windDirectionLabel } from './format';

export interface WindCardProps {
  /** Wind speed in the chosen units. */
  value: number | null;
  gust: number | null;
  /** Degrees the wind comes from. */
  direction: number | null;
  units: UnitSystem;
  tier: Tier;
}

const KMH_PER_MPH = 1.609344;

export function WindCard({ value, gust, direction, units, tier }: WindCardProps) {
  const motion = useCardMotion(tier);
  const speed = positive(value);
  const from = num(direction);
  const kmh = (speed ?? 0) * (units === 'imperial' ? KMH_PER_MPH : 1);
  const flowing = motion !== 'none' && kmh >= 1;
  // Faster wind, shorter trip across the dial.
  const seconds = Math.min(4, Math.max(0.7, 40 / Math.max(kmh, 1)));
  const streaks = motion === 'medium' ? 3 : 6;
  return (
    <CardShell title="Wind" icon="M3 8h10a3 3 0 1 0-3-3M3 13h15a3 3 0 1 1-3 3M3 18h6" tier={tier} shape="wide" tone="navy">
      <p className="atm-value">{rounded(speed, speedUnit(units))}</p>
      <p className="atm-note">From {windDirectionLabel(direction)}</p>
      <p className="atm-note">Gusts {rounded(positive(gust), speedUnit(units))}</p>
      <Graphic empty={speed === null || from === null}>
        <div className="atm-dial">
          <span className="atm-north" />
          {from !== null && (
            // Streaks travel along +x (east). The wind blows toward from + 180, which is from + 90 turned from east.
            <div className="atm-flow" style={{ transform: `rotate(${normalizeDegrees(from + 90)}deg)` }}>
              {Array.from({ length: streaks }, (_, i) => (
                <span
                  key={i}
                  className={`atm-streak${flowing ? ' is-looping' : ''}`}
                  style={{
                    top: `${18 + (i * 64) / streaks + (i % 2) * 7}%`,
                    animationDuration: `${seconds}s`,
                    animationDelay: `${-seconds * ((i * 0.618) % 1)}s`,
                  }}
                />
              ))}
              <span className="atm-arrow" />
            </div>
          )}
        </div>
      </Graphic>
    </CardShell>
  );
}
