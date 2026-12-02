/**
 * Places the tiles for each layout. dashboard.css names the grid areas; each tile sits in the area of its id.
 * Below 1024px wide ('pages') and on a foldable ('fold') the tiles are split into pages that swipe sideways with
 * CSS scroll snap, with page dots and Previous and Next buttons. One footer sits under the pages, so the
 * attribution is on screen whichever page is showing.
 */
import { useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type ReactNode } from 'react';
import type { Layout } from '../lib/layout';
import { useMediaQuery } from '../lib/motion';
import './dashboard.css';

export const TILE_IDS = ['art', 'hourly', 'daily', 'uv', 'wind', 'humidity', 'air', 'sun', 'rainFeels', 'visPressure'] as const;

export type TileId = (typeof TILE_IDS)[number];

/** The phone's pages, in order. A portrait tablet and a foldable show the art apart and swipe the other three. */
export const PHONE_PAGES: readonly (readonly TileId[])[] = [
  ['art'],
  ['hourly', 'wind', 'uv', 'humidity'],
  ['daily'],
  ['air', 'sun', 'rainFeels', 'visPressure'],
];

const PAGE_NAMES = ['Now', 'Hourly, wind, UV and humidity', '10 days', 'Air, sun, rain, feels like, visibility and pressure'];

/** Portrait tablets keep the art on top. Same test in dashboard.css, through data-art. */
const TALL_TABLET = '(min-width: 600px) and (orientation: portrait)';

const CHEVRON_LEFT = 'M15 5l-7 7 7 7';
const CHEVRON_RIGHT = 'M9 5l7 7-7 7';

export interface DashboardProps {
  layout: Layout;
  /** A null or undefined tile is left out, for example before the forecast arrives. */
  tiles: Record<TileId, ReactNode>;
  footer: ReactNode;
}

export function Dashboard({ layout, tiles, footer }: DashboardProps) {
  const tallTablet = useMediaQuery(TALL_TABLET);
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)');
  // An index into PHONE_PAGES. It lives here, so it survives a trip to the grid and back.
  const [page, setPage] = useState(0);
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  const apart = layout === 'fold' || tallTablet;
  // Pages with nothing on them yet (before the forecast) are left out, so there is nothing empty to swipe to.
  const shown = PHONE_PAGES.flatMap((ids, n) => ((apart && n === 0) || !ids.some((id) => tiles[id] != null) ? [] : [n]));
  // The page shown: the chosen one, or the nearest shown one before it. Only the view is clamped; the choice
  // stays, so a trip to a tablet, a fold or the grid (or a reload with fewer pages) comes back to it.
  let at = 0;
  shown.forEach((n, k) => {
    if (n <= page) at = k;
  });

  const atRef = useRef(at);
  useLayoutEffect(() => {
    atRef.current = at;
  });

  // The dots follow the scroller once it comes to rest. Reading the position only then also ignores the
  // in-between positions of a swipe, or while the screen turns.
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const settleAfter = (ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const width = scroller?.clientWidth ?? 0;
      const child = scroller && width > 0 ? scroller.children[Math.round(scroller.scrollLeft / width)] : undefined;
      if (child instanceof HTMLElement && child.dataset.page) setPage(Number(child.dataset.page));
    }, ms);
  };
  // After a page button: makes sure the scroll got there (see go). A touch or wheel on the pages cancels it.
  const finish = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    const timers = [timer, finish];
    return () => timers.forEach((t) => clearTimeout(t.current));
  }, []);

  // On mount and whenever the width changes (rotation, resizing, folding), the current page goes back in place.
  useEffect(() => {
    if (!scroller || typeof ResizeObserver !== 'function') return;
    const observer = new ResizeObserver(() => scroller.scrollTo({ left: atRef.current * scroller.clientWidth, behavior: 'auto' }));
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scroller]);

  const tile = (id: TileId) =>
    tiles[id] == null ? null : (
      <div key={id} className="atm-tile" data-tile={id} style={{ gridArea: id }}>
        {tiles[id]}
      </div>
    );
  const foot = (
    <div className="atm-tile-footer" style={{ gridArea: 'footer' }}>
      {footer}
    </div>
  );

  // The art comes first in every layout but the phone's, so turning a tablet or folding keeps it (and its video) in place.
  if (layout === 'grid') {
    return (
      <main className="atm-home" data-layout="grid">
        {tile('art')}
        {TILE_IDS.filter((id) => id !== 'art').map(tile)}
        {foot}
      </main>
    );
  }

  const go = (k: number) => {
    if (!scroller || k < 0 || k >= shown.length || k === at) return;
    setPage(shown[k]!);
    // A settle still pending from an earlier swipe must not undo this.
    clearTimeout(timer.current);
    scroller.scrollTo({ left: k * scroller.clientWidth, behavior: reduced ? 'auto' : 'smooth' });
    // The browser can drop a smooth scroll (while content is still settling after load): then jump there.
    clearTimeout(finish.current);
    finish.current = setTimeout(() => {
      const left = k * scroller.clientWidth;
      if (scroller.isConnected && Math.abs(scroller.scrollLeft - left) >= 1) scroller.scrollTo({ left, behavior: 'auto' });
    }, 1000);
  };

  // Keyboard focus moving onto another page brings that page into view.
  const follow = (event: FocusEvent<HTMLDivElement>) => {
    const holder = event.target instanceof Element ? event.target.closest<HTMLElement>('.atm-page') : null;
    const k = holder ? shown.indexOf(Number(holder.dataset.page)) : -1;
    if (k < 0 || !scroller) return;
    if (k !== at) setPage(shown[k]!);
    scroller.scrollTo({ left: k * scroller.clientWidth, behavior: 'auto' });
  };

  const count = shown.length;
  const label = (k: number) => `Page ${k + 1} of ${count}: ${PAGE_NAMES[shown[k]!]}`;
  const icon = (d: string) => (
    <svg className="atm-chip-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path d={d} />
    </svg>
  );

  return (
    <main className="atm-home" data-layout={layout} data-art={apart ? 'apart' : 'page'}>
      {apart ? tile('art') : null}
      {count > 0 && (
        <div
          key={apart ? 'apart' : 'page'}
          ref={setScroller}
          className="atm-pages"
          style={{ gridArea: 'pages' }}
          onFocus={follow}
          onScroll={() => settleAfter(120)}
          onPointerDown={() => clearTimeout(finish.current)}
          onWheel={() => clearTimeout(finish.current)}
        >
          {shown.map((n, k) => (
            <div key={n} className="atm-page" data-page={n} role="group" aria-label={label(k)}>
              {PHONE_PAGES[n]!.map(tile)}
            </div>
          ))}
        </div>
      )}
      {count > 1 && (
        <nav className="atm-pager" aria-label="Pages" style={{ gridArea: 'pager' }}>
          {/* aria-disabled rather than disabled, so focus is not dropped at either end. */}
          <button type="button" className="atm-chip is-round" aria-label="Previous page" aria-disabled={at === 0} onClick={() => go(at - 1)}>
            {icon(CHEVRON_LEFT)}
          </button>
          <div className="atm-dots">
            {shown.map((n, k) => (
              <button
                key={n}
                type="button"
                className="atm-dot"
                aria-label={label(k)}
                aria-current={k === at ? 'true' : undefined}
                onClick={() => go(k)}
              />
            ))}
          </div>
          <button
            type="button"
            className="atm-chip is-round"
            aria-label="Next page"
            aria-disabled={at === count - 1}
            onClick={() => go(at + 1)}
          >
            {icon(CHEVRON_RIGHT)}
          </button>
          <p className="sr-only" aria-live="polite">
            {label(at)}
          </p>
        </nav>
      )}
      {foot}
    </main>
  );
}
