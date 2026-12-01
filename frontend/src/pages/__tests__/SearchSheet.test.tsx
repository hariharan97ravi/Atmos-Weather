import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { ApiError, searchPlaces, type PlaceResult } from '../../lib/api';
import { SearchSheet } from '../SearchSheet';

vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  searchPlaces: vi.fn(),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const searchMock = vi.mocked(searchPlaces);
const paris: PlaceResult = { name: '<b>Paris</b>', admin: 'Region', country: 'France', lat: 48.9, lon: 2.4 };

const onSelect = vi.fn();
const onClose = vi.fn();
const mount = () => render(<SearchSheet onSelect={onSelect} onClose={onClose} />);
const input = () => screen.getByLabelText<HTMLInputElement>('Search for a city');
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const advance = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const status = () => screen.getByRole('status').textContent;

beforeEach(() => {
  vi.useFakeTimers();
  searchMock.mockResolvedValue([paris]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.useRealTimers();
});

test('test_busy_wording_never_says_zero_or_huge_seconds', async () => {
  mount();
  const cases: [number | null, string][] = [
    [null, 'Search is busy. Try again shortly.'],
    [0, 'Search is busy. Try again shortly.'],
    [0.4, 'Search is busy. Try again shortly.'],
    [1, 'Search is busy. Try again in 1 second.'],
    [42.2, 'Search is busy. Try again in 43 seconds.'],
    [90, 'Search is busy. Try again in 2 minutes.'],
    [86_400, 'Search is busy. Try again later.'],
  ];
  for (const [i, [retryAfter, message]] of cases.entries()) {
    searchMock.mockRejectedValueOnce(new ApiError(429, retryAfter));
    type(`query ${i}`);
    await advance(300);
    expect(status()).toBe(message);
  }
});

test('test_duplicate_results_get_unique_keys', async () => {
  const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
  searchMock.mockResolvedValue([paris, paris]);
  mount();
  type('Paris');
  await advance(300);
  expect(screen.getAllByRole('button', { name: /Paris/ })).toHaveLength(2);
  expect(errors.mock.calls.flat().join(' ')).not.toMatch(/same key/);
});

test('test_saved_places_and_location_shown_before_typing', () => {
  const onRemove = vi.fn();
  const onUseLocation = vi.fn();
  render(
    <SearchSheet
      onSelect={onSelect}
      onClose={onClose}
      saved={[{ name: 'Lyon', admin: null, country: 'France', lat: 45.8, lon: 4.8 }]}
      onRemove={onRemove}
      onUseLocation={onUseLocation}
      locationMessage="Location is off for this site."
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Use my location' }));
  expect(onUseLocation).toHaveBeenCalled();
  expect(screen.getByText('Location is off for this site.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Lyon' }));
  expect(onRemove).toHaveBeenCalledWith(expect.objectContaining({ name: 'Lyon' }));
  fireEvent.click(screen.getByRole('button', { name: /^Lyon/ }));
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ name: 'Lyon' }));
  // Typing replaces the saved list with results.
  type('Pa');
  expect(screen.queryByRole('list', { name: 'Saved places' })).toBeNull();
});

test('test_search_debounces_300ms', async () => {
  mount();
  type('Pa');
  await advance(200);
  type('Par');
  await advance(299);
  expect(searchMock).not.toHaveBeenCalled();
  await advance(1);
  expect(searchMock).toHaveBeenCalledTimes(1);
  expect(searchMock).toHaveBeenCalledWith('Par', expect.any(AbortSignal));
});

test('test_short_query_sends_nothing_and_input_is_trimmed_and_capped', async () => {
  mount();
  type('  p  ');
  await advance(1_000);
  expect(searchMock).not.toHaveBeenCalled();
  expect(input().maxLength).toBe(80);
  type(`  ${'x'.repeat(100)}`);
  await advance(300);
  expect(searchMock.mock.lastCall?.[0]).toBe('x'.repeat(78));
});

test('test_results_are_plain_text_buttons_and_selectable', async () => {
  mount();
  type('Paris');
  expect(status()).toBe('Searching…');
  await advance(300);
  expect(status()).toBe('1 place found.');
  fireEvent.click(screen.getByRole('button', { name: '<b>Paris</b>, Region, France' }));
  expect(onSelect).toHaveBeenCalledWith(paris);
});

test.each([
  [() => Promise.resolve([]), 'No places found.'],
  [() => Promise.reject(new ApiError(429, 20)), 'Search is busy. Try again in 20 seconds.'],
  [() => Promise.reject(new ApiError(503, null)), 'Search is busy. Try again shortly.'],
  [() => Promise.reject(new ApiError(0, null)), 'Search failed. Check your connection and try again.'],
])('test_search_status_message %#', async (answer, message) => {
  searchMock.mockImplementation(answer);
  mount();
  type('Paris');
  await advance(300);
  expect(status()).toBe(message);
});

test('test_outdated_search_is_aborted_and_ignored', async () => {
  let finish!: (value: PlaceResult[]) => void;
  searchMock.mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
  searchMock.mockResolvedValue([]);
  mount();
  type('Paris');
  await advance(300);
  type('Oslo');
  expect(searchMock.mock.calls[0]?.[1]?.aborted).toBe(true);
  await advance(300);
  await act(async () => finish([paris]));
  expect(status()).toBe('No places found.');
});

test('test_dialog_takes_focus_closes_on_escape_and_returns_focus', () => {
  const opener = document.body.appendChild(document.createElement('button'));
  opener.focus();
  const view = mount();
  expect(screen.getByRole('dialog', { name: 'Search places' })).toBeTruthy();
  expect(document.activeElement).toBe(input());
  fireEvent.keyDown(input(), { key: 'Escape' });
  expect(onClose).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(document.activeElement).toBe(opener);
  opener.remove();
});
