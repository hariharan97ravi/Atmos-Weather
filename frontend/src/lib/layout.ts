/** Which page layout fits the screen. The CSS in pages/home.css uses the same breakpoints. */
import { useSyncExternalStore } from 'react';

export type Layout = 'phone' | 'tablet' | 'foldable-split' | 'desktop';

export function layoutFor(width: number, segments: number): Layout {
  // Two segments side by side: a foldable opened flat, or a dual-screen device.
  if (segments >= 2) return 'foldable-split';
  if (!(width >= 600)) return 'phone';
  return width < 1024 ? 'tablet' : 'desktop';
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
  return useSyncExternalStore(subscribe, () => layoutFor(window.innerWidth, split() ? 2 : 1));
}
