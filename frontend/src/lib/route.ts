/** The app's three addresses, on the History API, so the back button and links work without a router. */
import { useCallback, useEffect, useState } from 'react';

export type Route = '/' | '/search' | '/settings';

const ROUTES: readonly string[] = ['/', '/search', '/settings'];

const current = (): Route => (ROUTES.includes(window.location.pathname) ? (window.location.pathname as Route) : '/');

export function useRoute() {
  const [route, setRoute] = useState(current);

  useEffect(() => {
    // An unknown address shows home, and says so in the address bar.
    if (window.location.pathname !== current()) window.history.replaceState(null, '', '/');
    const onPop = () => setRoute(current());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const go = useCallback((to: Route) => {
    if (to === current()) return;
    // Marked, so close() knows a back step stays inside the app.
    window.history.pushState({ atmos: true }, '', to);
    setRoute(to);
  }, []);

  /** Leaves a sheet or page: back if the app opened it, else straight home (it was the first page loaded). */
  const close = useCallback(() => {
    if ((window.history.state as { atmos?: unknown } | null)?.atmos === true) window.history.back();
    else {
      window.history.replaceState(null, '', '/');
      setRoute('/');
    }
  }, []);

  return { route, go, close };
}
