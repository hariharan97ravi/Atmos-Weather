/** Which page layout fits the screen. pages/dashboard.css styles each one by its data-layout. */
import { useSyncExternalStore } from 'react';

export type Layout = 'pages' | 'grid' | 'fold';

/** The height does not change the layout yet: a grid shorter than 620px simply scrolls. */
export function layoutFor(width: number, _height: number, segments: number): Layout {
  // Two segments side by side: a foldable opened flat, or a dual-screen device.
  if (segments >= 2) return 'fold';
  return width >= 1024 ? 'grid' : 'pages';
}

const SPLIT = '(horizontal-viewport-segments: 2)';

const split = () => typeof window.matchMedia === 'function' && window.matchMedia(SPLIT).matches;

function subscribe(onChange: () => void) {
  // Folding and unfolding fires both, depending on the browser.
  const list = typeof window.matchMedia === 'function' ? window.matchMedia(SPLIT) : undefined;
  window.addEventListener('resize', onChange);
  list?.addEventListener('change', onChange);
  return () => {
    window.removeEventListener('resize', onChange);
    list?.removeEventListener('change', onChange);
  };
}

/** The live layout: follows resizing, rotation, folding and unfolding. */
export function useLayout(): Layout {
  return useSyncExternalStore(subscribe, () => layoutFor(window.innerWidth, window.innerHeight, split() ? 2 : 1));
}
