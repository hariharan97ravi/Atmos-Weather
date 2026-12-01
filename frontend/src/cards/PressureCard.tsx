import type { Tier } from '../lib/tier';
import { CardShell, Graphic, Settle, useCardMotion } from './CardShell';
import { clamp01, positive, rounded } from './format';

export interface PressureCardProps {
  /** hPa in both unit systems. */
  value: number | null;
  tier: Tier;
}

// shortcut: this is surface pressure, so high places rest at the low end; use sea-level pressure if the API adds it.
const LOW_HPA = 960;
const HIGH_HPA = 1060;

export function PressureCard({ value, tier }: PressureCardProps) {
  const motion = useCardMotion(tier);
  const pressure = positive(value);
  // From -90 degrees (lying left) to 90 (lying right).
  const angle = clamp01(((pressure ?? 0) - LOW_HPA) / (HIGH_HPA - LOW_HPA)) * 180 - 90;
  return (
    <CardShell title="Pressure" icon="M4 17a8 8 0 1 1 16 0M12 17l4-6" tier={tier}>
      <p className="atm-value">{rounded(pressure, ' hPa')}</p>
      <Graphic empty={pressure === null}>
        <div className="atm-gauge">
          <svg viewBox="0 0 120 62" focusable="false">
            <path className="atm-gauge-track" d="M8 60a52 52 0 0 1 104 0" />
            <path className="atm-gauge-ticks" d="M8 60a52 52 0 0 1 104 0" />
          </svg>
          {pressure !== null && (
            <Settle
              motion={motion}
              springy
              className="atm-needle"
              from={{ transform: 'rotate(-90deg)' }}
              to={{ transform: `rotate(${Math.round(angle)}deg)` }}
            />
          )}
          <span className="atm-hub" />
        </div>
      </Graphic>
    </CardShell>
  );
}
