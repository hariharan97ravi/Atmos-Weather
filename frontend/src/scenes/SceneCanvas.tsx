/** The full-screen weather background. It owns the only useParallax, so motion re-renders stop here. */
import { memo, useEffect, useState, type CSSProperties, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import type { Condition } from '../lib/api';
import { useMediaQuery, useParallax } from '../lib/motion';
import type { Tier } from '../lib/tier';
import { ParticleLayer } from './layers/ParticleLayer';
import { depthStyle, SkyLayer } from './layers/SkyLayer';
import { sceneFor, TWILIGHT_TINTS, type SceneSpec, type Twilight } from './sceneConfig';
import './scene.css';

/** Matches the scene-in animation in scene.css. */
const CROSSFADE_MS = 600;
const PARTICLE_DEPTH = 12;

export interface SceneCanvasProps {
  condition: Condition;
  isDay: boolean;
  tier: Tier;
  /** See twilightPhase; eases in a warm tint. */
  twilight?: Twilight | null;
  /**
   * Where the "Allow motion" button goes, such as a slot in the page's toolbar. The scene itself must stay outside any
   * stacking context (a sticky pane is one), or it would paint over the content beside it.
   */
  motionSlot?: HTMLElement | null;
  /** Also gets --scene-x and --scene-y (-1 to 1), written straight onto it so its owner never re-renders. */
  parallaxTarget?: HTMLElement | null;
}

interface SceneProps {
  spec: SceneSpec;
  /** `low` means the gradient alone. */
  tier: Tier;
  active: boolean;
}

const gradientOf = ({ gradient }: SceneSpec) =>
  `linear-gradient(180deg, ${gradient.map((stop) => `${stop.color} ${stop.at}%`).join(', ')})`;

// Memoized: parallax changes only CSS variables on an ancestor, so nothing in here re-renders per frame.
const Scene = memo(function Scene({ spec, tier, active }: SceneProps) {
  const amount = spec.particle?.count[tier] ?? 0;
  return (
    <>
      {tier !== 'low' && spec.layers.map((layer) => <SkyLayer key={layer.kind} layer={layer} />)}
      {spec.particle && amount > 0 && (
        <div className="scene-depth" data-layer="particles" style={depthStyle(PARTICLE_DEPTH)}>
          <ParticleLayer key={amount} spec={spec.particle} amount={amount} active={active} />
        </div>
      )}
      <div className="scene-scrim" style={{ opacity: spec.scrim }} />
    </>
  );
});

/** The scene on screen, plus the outgoing one beneath it while a change fades in. Never more than two. */
function useCrossfade(spec: SceneSpec) {
  const [stack, setStack] = useState(() => [{ spec, key: 0 }]);
  const top = stack[stack.length - 1]!;
  if (top.spec !== spec) setStack([top, { spec, key: top.key + 1 }]);
  useEffect(() => {
    if (stack.length < 2) return;
    const timer = setTimeout(() => setStack((current) => current.slice(-1)), CROSSFADE_MS);
    return () => clearTimeout(timer);
  }, [stack]);
  return stack;
}

const place = (button: ReactElement, slot: HTMLElement | null) => (slot ? createPortal(button, slot) : button);

export function SceneCanvas({ condition, isDay, tier, twilight = null, motionSlot = null, parallaxTarget = null }: SceneCanvasProps) {
  const { x, y, tilt } = useParallax(tier);
  useEffect(() => {
    if (!parallaxTarget) return;
    parallaxTarget.style.setProperty('--scene-x', String(x));
    parallaxTarget.style.setProperty('--scene-y', String(y));
    return () => {
      parallaxTarget.style.removeProperty('--scene-x');
      parallaxTarget.style.removeProperty('--scene-y');
    };
  }, [parallaxTarget, x, y]);
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)');
  const finePointer = useMediaQuery('(pointer: fine)');
  const effects: Tier = reducedMotion ? 'low' : tier;
  const stack = useCrossfade(sceneFor(condition, isDay));
  return (
    <>
      <div className="scene" aria-hidden="true" style={{ '--scene-x': x, '--scene-y': y } as CSSProperties}>
        {stack.map(({ spec, key }, index) => (
          // The background sits on the wrapper, so each scene is opaque as it fades over the last.
          <div
            key={key}
            // By position: whatever is at the bottom must be opaque, even if its own fade was cut short.
            className={index === 0 ? 'scene-stage' : 'scene-stage scene-enter'}
            data-scene={spec.id}
            style={{ background: gradientOf(spec) }}
          >
            <Scene spec={spec} tier={effects} active={index === stack.length - 1} />
          </div>
        ))}
        {(Object.keys(TWILIGHT_TINTS) as Twilight[]).map((phase) => (
          <div
            key={phase}
            className="scene-tint"
            data-tint={phase}
            data-on={twilight === phase}
            style={{ '--tint': TWILIGHT_TINTS[phase] } as CSSProperties}
          />
        ))}
      </div>
      {/* Desktop Chromium asks for permission too, but there the mouse already drives the parallax. */}
      {tilt.state === 'needs-permission' &&
        !finePointer &&
        place(
          // Called straight from the tap: iOS refuses if anything is awaited first.
          <button type="button" className="scene-motion-button" onClick={() => void tilt.request()}>
            Allow motion
          </button>,
          motionSlot,
        )}
    </>
  );
}
