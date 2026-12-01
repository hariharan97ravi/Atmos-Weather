/**
 * The tall picture that leads the screen. Back to front: a painted backdrop for the mood, the girl and puppy,
 * weather effects in front of them, then the page's text on a backing across the top. The lower part stays free
 * of text, so nothing covers the subjects' faces. SceneCanvas writes --scene-x and --scene-y onto the root
 * (see its parallaxTarget), and art.css moves the layers by them.
 */
import type { CSSProperties, ReactNode, Ref } from 'react';
import { useCardMotion, useRunning } from '../cards/CardShell';
import { Companion } from '../characters/Companion';
import type { Mood } from '../characters/moods';
import { Placeholder } from '../characters/Placeholder';
import type { Condition } from '../lib/api';
import type { Tier } from '../lib/tier';
import { ParticleLayer } from '../scenes/layers/ParticleLayer';
import { sceneFor } from '../scenes/sceneConfig';
import './art.css';

export interface ArtPanelProps {
  /** Null before there is a forecast: the backdrop alone. */
  mood: Mood | null;
  condition: Condition;
  isDay: boolean;
  tier: Tier;
  header: ReactNode;
  toolbar: ReactNode;
  ref?: Ref<HTMLDivElement>;
}

/** Weather that falls or blows in front of the subjects. Stars and rays belong to the sky, which is behind them. */
const FRONT_KINDS = new Set(['rain', 'snow', 'wind', 'embers']);
/** The panel is a fraction of the screen the scene's counts were made for. */
const FRONT_SHARE = 0.5;
const PETALS = 12;
/** Moods painted dark: their text takes the dark backing in either theme (theme.css). */
const DARK_MOODS = new Set<Mood | null>(['night_sleep', 'window_sad']);

export function ArtPanel({ mood, condition, isDay, tier, header, toolbar, ref }: ArtPanelProps) {
  const motion = useCardMotion(tier);
  const { ref: front, running } = useRunning<HTMLDivElement>();
  const particle = sceneFor(condition, isDay).particle;
  const amount = motion !== 'none' && particle && FRONT_KINDS.has(particle.kind) ? Math.round(particle.count[motion] * FRONT_SHARE) : 0;
  const petals = motion !== 'none' && mood === 'sunny_play';
  return (
    <div ref={ref} className="atm-art" data-mood={mood ?? 'idle'} data-surface={DARK_MOODS.has(mood) ? 'dark' : undefined}>
      {/* The clip lives on a frame with no text, so the bled layers never count as hidden content. */}
      <div className="atm-art-frame" aria-hidden="true">
        <div className="atm-art-back">
          <div className="atm-art-glow" />
          <div className="atm-art-ground" />
          {mood &&
            // Low tier: the drawing at rest (Companion mounts nothing there).
            (tier === 'low' ? (
              <div className="atm-companion">
                <Placeholder mood={mood} />
              </div>
            ) : (
              <Companion mood={mood} tier={tier} />
            ))}
        </div>
        <div ref={front} className="atm-art-front" data-running={running}>
          {particle && amount > 0 && <ParticleLayer key={`${particle.kind} ${amount}`} spec={particle} amount={amount} active={running} />}
          {petals &&
            Array.from({ length: PETALS }, (_, i) => (
              <span key={i} className="atm-petal" style={{ '--i': i, '--x': `${(i * 37) % 100}%` } as CSSProperties} />
            ))}
        </div>
      </div>
      <div className="atm-art-top">
        {toolbar}
        {header}
      </div>
    </div>
  );
}
