/**
 * Keeps an open app on the newest version. The service worker takes over as soon as a new one installs
 * (skipWaiting + clientsClaim), but the open page still runs the old code: it reloads the next time it is hidden,
 * so nobody sees it happen, and each return to the app asks the browser to look for a newer version.
 */
export function keepFresh(
  workers: ServiceWorkerContainer | undefined = navigator.serviceWorker,
  reload: () => void = () => window.location.reload(),
): () => void {
  if (!workers) return () => {};
  // The first install also changes the controller; only a replacement is a new version. Mutable, so a page open
  // since the first install still counts every later update.
  let controlled = workers.controller !== null;
  let updated = false;
  const onControllerChange = () => {
    if (controlled) updated = true;
    controlled = true;
  };
  const onVisibility = () => {
    if (document.hidden) {
      if (updated) reload();
      return;
    }
    workers
      .getRegistration()
      .then((registration) => registration?.update())
      .catch(() => {
        // Offline or blocked: the browser checks again on its own.
      });
  };
  workers.addEventListener('controllerchange', onControllerChange);
  document.addEventListener('visibilitychange', onVisibility);
  return () => {
    workers.removeEventListener('controllerchange', onControllerChange);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}
