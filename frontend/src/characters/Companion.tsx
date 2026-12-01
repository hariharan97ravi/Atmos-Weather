/**
 * The kid and puppy. A fixed-size block that takes no taps; the page layout decides where there is room.
 * Hidden from screen readers: it only restates the weather, which the page already gives as text.
 */
import { useEffect, useRef, useState } from 'react';
import type { AnimationItem } from 'lottie-web';
import { useCardMotion, useRunning, type CardMotion } from '../cards/CardShell';
import type { Tier } from '../lib/tier';
import './companion.css';
import { manifest, type AssetLoader } from './manifest';
import type { Mood } from './moods';
import { Placeholder } from './Placeholder';

export interface CompanionProps {
  mood: Mood;
  tier: Tier;
}

export function Companion(props: CompanionProps) {
  // Low tier mounts nothing, so it also downloads nothing.
  return props.tier === 'low' ? null : <Block {...props} />;
}

function Block({ mood, tier }: CompanionProps) {
  const motion = useCardMotion(tier);
  const { ref, running } = useRunning<HTMLDivElement>();
  return (
    <div ref={ref} className="atm-companion" aria-hidden="true" data-motion={motion} data-running={running}>
      {/* A new key starts afresh, so one animation can never show up under another mood. */}
      <Figure key={`${mood} ${motion}`} mood={mood} motion={motion} running={running} />
    </div>
  );
}

function Figure({ mood, motion, running }: { mood: Mood; motion: CardMotion; running: boolean }) {
  const load = manifest[mood];
  const host = useRef<HTMLDivElement>(null);
  const [animation, setAnimation] = useState<AnimationItem>();

  useEffect(() => {
    if (!load || !host.current) return;
    return playLottie(host.current, load, motion, setAnimation);
  }, [load, motion]);

  useEffect(() => {
    if (!animation || motion === 'none') return;
    if (running) animation.play();
    else animation.pause();
  }, [animation, motion, running]);

  return (
    <>
      {!animation && <Placeholder mood={mood} />}
      {load && <div ref={host} className="atm-companion-lottie" data-lottie="" data-ready={!!animation} />}
    </>
  );
}

/** Enough to rule out a file that is not an animation, which the player would draw as a blank. */
function isLottie(data: unknown): data is object {
  if (typeof data !== 'object' || data === null) return false;
  const { w, h, fr, ip, op, layers } = data as Record<string, unknown>;
  return [w, h, fr, ip, op].every(Number.isFinite) && Array.isArray(layers) && layers.length > 0;
}

/**
 * Loads the player and the file, and reports the animation once it has drawn, or undefined if it fails.
 * Until then, and after any failure, the placeholder stays. Returns the cleanup.
 */
function playLottie(
  container: HTMLElement,
  load: AssetLoader,
  motion: CardMotion,
  report: (animation?: AnimationItem) => void,
): () => void {
  let cancelled = false;
  let animation: AnimationItem | undefined;
  const drop = () => {
    const old = animation;
    animation = undefined;
    old?.destroy();
  };
  const fail = () => {
    if (cancelled) return;
    report(undefined);
    // Not inside the player's own event: it is still using the animation.
    queueMicrotask(drop);
  };
  const start = async () => {
    // The light build draws SVG and has no expressions, so it needs no eval.
    const [{ default: player }, { default: data }] = await Promise.all([
      import('lottie-web/build/player/lottie_light'),
      load(),
    ]);
    if (cancelled) return;
    if (!isLottie(data)) return;
    const made = player.loadAnimation({
      container,
      renderer: 'svg',
      loop: motion === 'high' ? true : motion === 'medium' ? 2 : false,
      autoplay: false,
      // The player writes into its data, and the imported module is cached for next time.
      animationData: structuredClone(data),
    });
    animation = made;
    made.addEventListener('data_failed', fail);
    made.addEventListener('error', fail);
    made.addEventListener('DOMLoaded', () => {
      if (cancelled) return;
      report(made);
      // The middle, because many animations start on an empty frame.
      if (motion === 'none') made.goToAndStop(Math.floor(made.getDuration(true) / 2), true);
    });
  };
  start().catch(fail);
  return () => {
    cancelled = true;
    drop();
  };
}
