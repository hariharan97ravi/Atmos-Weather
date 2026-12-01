import type { Tier } from '../lib/tier';
import { CardShell, Graphic, Settle, useCardMotion } from './CardShell';
import { clamp01, positive, rounded, uvLabel } from './format';

export interface UvCardProps {
  value: number | null;
  tier: Tier;
}

const ICON =
  'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5 19 19M19 5l-1.5 1.5M6.5 17.5 5 19';

export function UvCard({ value, tier }: UvCardProps) {
  const motion = useCardMotion(tier);
  const uv = positive(value);
  const strength = clamp01((uv ?? 0) / 11);
  // Percent of the ring, to one decimal.
  const share = Math.round(strength * 1000) / 10;
  return (
    <CardShell title="UV index" icon={ICON} tier={tier} shape="round">
      <p className="atm-value">{rounded(uv, '')}</p>
      <p className="atm-note">{uvLabel(uv)}</p>
      <Graphic empty={uv === null}>
        {/* A ring that fills clockwise with the UV level; its glow strengthens with the level too. */}
        <div className="atm-uv">
          <svg viewBox="0 0 100 100" focusable="false">
            <circle className="atm-uv-track" cx="50" cy="50" r="46" />
          </svg>
          {uv !== null && share > 0 && (
            <Settle
              motion={motion}
              className="atm-uv-glow"
              from={{ transform: 'scale(0.86)', opacity: 0 }}
              to={{ transform: 'scale(1)', opacity: 1 }}
            >
              <svg viewBox="0 0 100 100" focusable="false">
                {/* Turned so the ring fills clockwise from the top. */}
                <g transform="rotate(-90 50 50)">
                  <g opacity={(0.3 + 0.7 * strength).toFixed(2)}>
                    <circle
                      className={`atm-uv-halo${motion === 'high' ? ' is-looping' : ''}`}
                      cx="50"
                      cy="50"
                      r="46"
                      pathLength={100}
                      strokeDasharray={`${share} 100`}
                    />
                  </g>
                  <circle className="atm-uv-arc" cx="50" cy="50" r="46" pathLength={100} strokeDasharray={`${share} 100`} />
                </g>
              </svg>
            </Settle>
          )}
        </div>
      </Graphic>
    </CardShell>
  );
}
