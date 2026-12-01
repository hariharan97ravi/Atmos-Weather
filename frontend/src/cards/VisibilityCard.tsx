import type { Tier } from '../lib/tier';
import type { UnitSystem } from '../lib/units';
import { CardShell, Graphic, useCardMotion } from './CardShell';
import { clamp01, positive, rounded } from './format';

export interface VisibilityCardProps {
  /** Metres if metric, feet if imperial. */
  value: number | null;
  units: UnitSystem;
  tier: Tier;
}

const PER_UNIT = { metric: 1000, imperial: 5280 };
/** At this distance and beyond the picture is as clear as it gets. */
const CLEAR_KM = 20;

export function VisibilityCard({ value, units, tier }: VisibilityCardProps) {
  const motion = useCardMotion(tier);
  const raw = positive(value);
  const distance = raw === null ? null : raw / PER_UNIT[units];
  const km = (distance ?? 0) * (units === 'imperial' ? 1.609344 : 1);
  const fog = 0.1 + 0.9 * (1 - clamp01(km / CLEAR_KM));
  return (
    <CardShell title="Visibility" icon="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12ZM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z" tier={tier}>
      <p className="atm-value">
        {rounded(distance, units === 'metric' ? ' km' : ' mi', distance !== null && distance < 10 ? 1 : 0)}
      </p>
      <Graphic empty={distance === null}>
        <div className="atm-view">
          <svg viewBox="0 0 120 56" preserveAspectRatio="none" focusable="false">
            <path className="atm-hill-far" d="M0 40 28 14l22 22 24-28 46 40v8H0Z" />
            <path className="atm-hill-near" d="M0 50c20-12 38-12 56-2s40 4 64-8v16H0Z" />
          </svg>
          {distance !== null && (
            <div style={{ opacity: fog }}>
              <span className={`atm-mist${motion !== 'none' ? ' is-looping' : ''}`} />
            </div>
          )}
        </div>
      </Graphic>
    </CardShell>
  );
}
