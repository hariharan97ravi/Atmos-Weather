import type { Tier } from '../lib/tier';
import { CardShell, Graphic, Settle, useCardMotion } from './CardShell';
import { clamp01, num, positive, rounded } from './format';

export interface HumidityCardProps {
  /** Percent. */
  value: number | null;
  dewPoint: number | null;
  tier: Tier;
}

export function HumidityCard({ value, dewPoint, tier }: HumidityCardProps) {
  const motion = useCardMotion(tier);
  const humidity = positive(value);
  return (
    <CardShell title="Humidity" icon="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11Z" tier={tier} shape="pill" tone="sky">
      <p className="atm-value">{rounded(humidity, '%')}</p>
      <p className="atm-note">Dew point {rounded(num(dewPoint), '°')}</p>
      <Graphic empty={humidity === null}>
        <div className="atm-tank">
          {humidity !== null && (
            <Settle
              motion={motion}
              className="atm-liquid"
              from={{ transform: 'translateY(100%)' }}
              to={{ transform: `translateY(${Math.round(100 * (1 - clamp01(humidity / 100)))}%)` }}
            >
              <span className={`atm-wave${motion === 'high' ? ' is-looping' : ''}`} />
            </Settle>
          )}
        </div>
      </Graphic>
    </CardShell>
  );
}
