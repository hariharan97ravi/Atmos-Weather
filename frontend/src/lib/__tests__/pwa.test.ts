import { afterEach, expect, test, vi } from 'vitest';
import { keepFresh } from '../pwa';

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

function fakeWorkers(controlled: boolean) {
  const events = new EventTarget();
  const update = vi.fn(() => Promise.resolve());
  const container = {
    controller: controlled ? {} : null,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
    getRegistration: vi.fn(() => Promise.resolve({ update })),
  };
  return { container: container as unknown as ServiceWorkerContainer, events, update };
}

afterEach(() => {
  setHidden(false);
  vi.restoreAllMocks();
});

test('test_new_version_reloads_while_hidden_and_checks_on_return', async () => {
  const reload = vi.fn();
  const { container, events, update } = fakeWorkers(true);
  const stop = keepFresh(container, reload);
  // A new version takes control of a page that already had one: it reloads the next time nobody is looking.
  events.dispatchEvent(new Event('controllerchange'));
  expect(reload).not.toHaveBeenCalled();
  setHidden(true);
  expect(reload).toHaveBeenCalledTimes(1);
  // Coming back to the app asks for a newer version.
  setHidden(false);
  await Promise.resolve();
  expect(update).toHaveBeenCalled();
  stop();
});

test('test_first_install_does_not_reload', () => {
  const reload = vi.fn();
  const { container, events } = fakeWorkers(false);
  const stop = keepFresh(container, reload);
  events.dispatchEvent(new Event('controllerchange'));
  setHidden(true);
  expect(reload).not.toHaveBeenCalled();
  stop();
});

test('page_open_since_first_install_reloads_on_later_update', () => {
  const reload = vi.fn();
  const { container, events } = fakeWorkers(false);
  const stop = keepFresh(container, reload);
  // The first install takes control: not a new version.
  events.dispatchEvent(new Event('controllerchange'));
  setHidden(true);
  expect(reload).not.toHaveBeenCalled();
  setHidden(false);
  // A later version replaces it while the same page is still open.
  events.dispatchEvent(new Event('controllerchange'));
  setHidden(true);
  expect(reload).toHaveBeenCalledTimes(1);
  stop();
});

test('test_no_service_worker_support_is_fine', () => {
  expect(() => keepFresh(undefined, vi.fn())()).not.toThrow();
});
