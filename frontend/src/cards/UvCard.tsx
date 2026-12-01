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
  return (
    <CardShell title="UV index" icon={ICON} tier={tier}>
      <p className="atm-value">{rounded(uv, '')}</p>
      <p className="atm-note">{uvLabel(uv)}</p>
      <Graphic empty={uv === null}>
        <div className="atm-uv">
          {uv !== null && (
            <Settle
              motion={motion}
              className="atm-uv-glow"
              from={{ transform: 'scale(0.4)', opacity: 0 }}
              to={{ transform: `scale(${0.55 + 0.65 * strength})`, opacity: 0.25 + 0.75 * strength }}
            >
              <span className={`atm-uv-halo${motion === 'high' && uv > 0 ? ' is-looping' : ''}`} />
            </Settle>
          )}
          <span className="atm-uv-disc" />
        </div>
      </Graphic>
    </CardShell>
  );
}
