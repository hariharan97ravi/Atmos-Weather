import type { Tier } from '../lib/tier';
import type { UnitSystem } from '../lib/units';
import { CardShell, Graphic, Settle, useCardMotion } from './CardShell';
import { clamp01, num, rounded } from './format';

export interface FeelsLikeCardProps {
  /** Feels-like temperature in the chosen units. */
  value: number | null;
  actual: number | null;
  units: UnitSystem;
  tier: Tier;
}

/** The ends of the thermometer. */
const SCALE = { metric: [-20, 45], imperial: [-4, 113] } as const;

export function FeelsLikeCard({ value, actual, units, tier }: FeelsLikeCardProps) {
  const motion = useCardMotion(tier);
  const reading = num(value);
  const [min, max] = SCALE[units];
  return (
    <CardShell title="Feels like" icon="M10 14V5a2 2 0 1 1 4 0v9a4 4 0 1 1-4 0ZM12 10v7" tier={tier}>
      <p className="atm-value">{rounded(value, '°')}</p>
      <p className="atm-note">Actual {rounded(actual, '°')}</p>
      <Graphic empty={reading === null}>
        <div className="atm-thermo">
          <div className="atm-thermo-tube">
            {reading !== null && (
              <Settle
                motion={motion}
                className="atm-thermo-fill"
                from={{ transform: 'scaleY(0)' }}
                to={{ transform: `scaleY(${0.08 + 0.92 * clamp01((reading - min) / (max - min))})` }}
              />
            )}
          </div>
          <div className="atm-thermo-bulb" data-on={reading !== null} />
        </div>
      </Graphic>
    </CardShell>
  );
}
