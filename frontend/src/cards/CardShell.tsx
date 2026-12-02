/** The tile every reading sits on, in one of four shapes, and the two rules for motion: how much, and when it runs. */
import { domAnimation, LazyMotion, m } from 'framer-motion';
import { useEffect, useId, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';
import { useMediaQuery } from '../lib/motion';
import { usePaused } from '../lib/paused';
import type { Tier } from '../lib/tier';
import './cards.css';

export type CardMotion = 'none' | 'medium' | 'high';

/** Reduced motion wins over any tier. */
export function useCardMotion(tier: Tier): CardMotion {
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  return reduced || tier === 'low' ? 'none' : tier;
}

const SECONDS = { high: 1.2, medium: 0.6 };

type Frame = { transform?: string; opacity?: number };

interface SettleProps {
  motion: CardMotion;
  from: Frame;
  to: Frame;
  as?: 'div' | 'li';
  delay?: number;
  /** Overshoots a little before resting, like a needle. */
  springy?: boolean;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

/** Eases from `from` to `to`. With no motion, or once paused, it is a plain element already at `to`. */
export function Settle({ motion, from, to, as: Tag = 'div', delay = 0, springy, style, ...rest }: SettleProps) {
  const paused = usePaused();
  // Sticky: a pause ends the entrance for good, so playing again never replays it.
  const [still, setStill] = useState(paused);
  if (paused && !still) setStill(true);
  if (motion === 'none' || paused || still) return <Tag {...rest} style={{ ...style, ...to }} />;
  const Animated = m[Tag];
  return (
    <Animated
      {...rest}
      style={style}
      initial={from}
      animate={to}
      transition={{
        duration: SECONDS[motion],
        delay: motion === 'medium' ? delay / 2 : delay,
        ease: springy ? [0.34, 1.45, 0.64, 1] : [0.22, 1, 0.36, 1],
      }}
    />
  );
}

const subscribeVisibility = (onChange: () => void) => {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
};

/** False while the element is off screen, the tab is hidden or the person paused animations, so its loops can rest. */
export function useRunning<T extends Element = HTMLElement>() {
  const ref = useRef<T>(null);
  const [onScreen, setOnScreen] = useState(true);
  const hidden = useSyncExternalStore(subscribeVisibility, () => document.hidden);
  const paused = usePaused();
  useEffect(() => {
    if (typeof IntersectionObserver !== 'function' || !ref.current) return;
    const observer = new IntersectionObserver((entries) => {
      // The last entry is the newest.
      const latest = entries[entries.length - 1];
      if (latest) setOnScreen(latest.isIntersecting);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  return { ref, running: onScreen && !hidden && !paused };
}

export type CardShape = 'rect' | 'round' | 'wide' | 'pill';
export type CardTone = 'sky' | 'lime' | 'navy';

export interface CardShellProps {
  title: string;
  /** Path data for a 24x24 line icon. */
  icon: string;
  tier: Tier;
  /** The outline. Round and pill keep their text inside the curve; wide puts the picture beside the text. */
  shape?: CardShape;
  /** One of the few accent surfaces; plain when left out. */
  tone?: CardTone;
  children: ReactNode;
}

export function CardShell({ title, icon, tier, shape = 'rect', tone, children }: CardShellProps) {
  const motion = useCardMotion(tier);
  const { ref, running } = useRunning();
  const headingId = useId();
  return (
    <section
      ref={ref}
      className="atm-card flex min-w-0 flex-col gap-1 p-3.5"
      aria-labelledby={headingId}
      data-shape={shape}
      data-tone={tone}
      data-tier={tier}
      data-motion={motion}
      data-running={running}
    >
      <h2 id={headingId} className="atm-soft flex items-center gap-1.5 text-sm font-semibold">
        <svg className="atm-icon size-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <path d={icon} />
        </svg>
        {title}
      </h2>
      <LazyMotion features={domAnimation}>{children}</LazyMotion>
    </section>
  );
}

/** The picture at the foot of a card. Decorative: the same reading is always there as text. */
export function Graphic({ empty, children }: { empty: boolean; children: ReactNode }) {
  return (
    <div className="atm-graphic mt-auto" data-graphic="" data-empty={empty} aria-hidden="true">
      {children}
    </div>
  );
}
