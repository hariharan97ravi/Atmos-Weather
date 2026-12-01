import type { Tier } from '../lib/tier';
import type { UnitSystem } from '../lib/units';
import { CardShell, Graphic, Settle, useCardMotion } from './CardShell';
import { clamp01, DASH, positive, rounded } from './format';

export interface PrecipitationCardProps {
  /** Amount in mm if metric, inches if imperial. */
  value: number | null;
  /** Percent. */
  chance: number | null;
  units: UnitSystem;
  tier: Tier;
}

/** Drops are at their largest, and the gauge full, from this many millimetres. */
const HEAVY_MM = 8;

export function PrecipitationCard({ value, chance, units, tier }: PrecipitationCardProps) {
  const motion = useCardMotion(tier);
  const amount = positive(value);
  const mm = (amount ?? 0) * (units === 'imperial' ? 25.4 : 1);
  const size = 5 + 7 * clamp01(mm / HEAVY_MM);
  const drops = mm > 0 ? (motion === 'medium' ? 4 : 7) : 0;
  const percent = rounded(positive(chance), '%');
  return (
    <CardShell title="Precipitation" icon="M7 15a5 5 0 1 1 1-9.9A6 6 0 0 1 19 9a3 3 0 0 1-1 6ZM8 18l-1 3M13 18l-1 3M18 18l-1 3" tier={tier}>
      <p className="atm-value">
        {rounded(amount, units === 'metric' ? ' mm' : ' in', units === 'metric' ? 1 : 2)}
      </p>
      <p className="atm-note">{percent === DASH ? `Chance ${DASH}` : `${percent} chance`}</p>
      <Graphic empty={amount === null}>
        <div className="atm-fall">
          {Array.from({ length: drops }, (_, i) => (
            <span
              key={i}
              className={`atm-drop${motion !== 'none' ? ' is-looping' : ''}`}
              style={{
                // Over the mouth of the gauge.
                left: `${30 + i * (36 / drops)}%`,
                // Where the drop rests when nothing moves.
                top: `${(((i * 0.618) % 1) * 60).toFixed(1)}%`,
                width: size,
                height: size,
                animationDelay: `${(-((i * 0.618) % 1) * 1.4).toFixed(2)}s`,
              }}
            />
          ))}
          {/* A rain gauge: it fills toward the brim as the amount nears a heavy fall. */}
          <div className="atm-beaker">
            {amount !== null && (
              <Settle
                motion={motion}
                className="atm-beaker-fill"
                from={{ transform: 'scaleY(0)' }}
                to={{ transform: `scaleY(${clamp01(mm / HEAVY_MM).toFixed(3)})` }}
              />
            )}
          </div>
        </div>
      </Graphic>
    </CardShell>
  );
}
