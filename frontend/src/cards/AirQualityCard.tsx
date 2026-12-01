import type { Tier } from '../lib/tier';
import { CardShell, Graphic, Settle, useCardMotion } from './CardShell';
import { aqiLabel, DASH, pollutantName, positive, rounded } from './format';

export interface AirQualityCardProps {
  /** US AQI. */
  value: number | null;
  pollutant: string | null;
  tier: Tier;
}

const MAX_SPECKS = 40;

export function AirQualityCard({ value, pollutant, tier }: AirQualityCardProps) {
  const motion = useCardMotion(tier);
  const aqi = positive(value);
  const density = aqi === null ? 0 : Math.min(MAX_SPECKS, Math.round(5 + aqi / 6));
  const specks = motion === 'medium' ? Math.ceil(density / 2) : density;
  const main = pollutantName(pollutant);
  return (
    <CardShell title="Air quality" icon="M4 9h9M4 15h13M17 6h.01M20 11h.01M7 19h.01M9 5h.01" tier={tier} tone="lime">
      <p className="atm-value">{rounded(aqi, '')}</p>
      <p className="atm-note">{aqiLabel(aqi)}</p>
      <p className="atm-note">{main === DASH ? `Main pollutant ${DASH}` : `Mostly ${main}`}</p>
      <Graphic empty={aqi === null}>
        <Settle motion={motion} className="atm-haze" from={{ opacity: 0 }} to={{ opacity: 1 }}>
          {Array.from({ length: specks }, (_, i) => (
            // Spread by fixed steps, not at random, so the haze is the same on every render.
            <span
              key={i}
              className={`atm-speck${motion !== 'none' ? ' is-looping' : ''}`}
              style={{
                left: `${((i * 0.618) % 1) * 94}%`,
                top: `${((i * 0.414 + 0.2) % 1) * 88}%`,
                width: 3 + (i % 3) * 2,
                height: 3 + (i % 3) * 2,
                animationDuration: `${5 + (i % 5)}s`,
                animationDelay: `${-(i % 7)}s`,
              }}
            />
          ))}
        </Settle>
      </Graphic>
    </CardShell>
  );
}
