import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import type { Mood } from '../../characters/moods';
import { PausedContext } from '../../lib/paused';
import type { Tier } from '../../lib/tier';
import { ArtPlayer } from '../ArtPlayer';
import css from '../companion.css?raw';
import type { ArtAsset } from '../manifest';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const reduced = vi.hoisted(() => ({ on: false }));
vi.mock('../../lib/motion', async (original) => ({
  ...(await original<typeof import('../../lib/motion')>()),
  useMediaQuery: (query: string) => query.includes('reduce') && reduced.on,
}));

const asset = (name: string): ArtAsset => ({ poster: `/art/${name}.webp`, mp4: `/art/${name}.mp4`, webm: `/art/${name}.webm` });

let play: Mock<(video: HTMLMediaElement) => Promise<void>>;
let pause: Mock<(video: HTMLMediaElement) => void>;
let fetched: string[];
let signals: AbortSignal[];
let bodiesCancelled: number;
let load: Mock<(video: HTMLMediaElement) => void>;
const MOODS: Mood[] = ['sunny_play', 'rain_splash', 'window_sad', 'night_sleep', 'idle'];
const withServiceWorker = () =>
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { controller: {} } });
let intersect: (visible: boolean) => void = () => {};
beforeEach(() => {
  reduced.on = false;
  fetched = [];
  signals = [];
  bodiesCancelled = 0;
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn();
  load = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function (this: HTMLMediaElement) {
    load(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    return play(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    pause(this);
  });
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    fetched.push(url);
    if (init?.signal) signals.push(init.signal);
    const body = new ReadableStream({ cancel: () => void bodiesCancelled++ });
    return Promise.resolve(new Response(body));
  });
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (isIntersecting) => act(() => callback([{ isIntersecting }]));
      }
      observe() {}
      disconnect() {}
    },
  );
});
afterEach(() => {
  cleanup();
  setHidden(false);
  Reflect.deleteProperty(navigator, 'connection');
  Reflect.deleteProperty(navigator, 'serviceWorker');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}
const flush = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 0)));

const player = (mood: Mood, tier: Tier, art?: ArtAsset) => render(<ArtPlayer mood={mood} tier={tier} asset={art} />);
const q = (c: HTMLElement) => ({
  img: c.querySelector('img'),
  video: c.querySelector('video'),
  placeholder: c.querySelector('[data-placeholder]'),
});

test('shows_placeholder_without_asset', () => {
  const { container } = player('idle', 'high');
  expect(q(container).placeholder?.getAttribute('data-placeholder')).toBe('idle');
  expect(q(container).img).toBeNull();
  expect(q(container).video).toBeNull();
  expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
});

test('poster_comes_before_video', async () => {
  withServiceWorker();
  const { container } = player('sunny_play', 'high', asset('a'));
  const { img } = q(container);
  expect(img?.getAttribute('src')).toBe('/art/a.webp');
  expect(img?.getAttribute('alt')).toBe('');
  expect(img?.style.objectPosition).toBe('50% 60%');
  expect(container.firstElementChild?.getAttribute('aria-hidden')).toBe('true');
  expect(q(container).placeholder).toBeNull();
  // No video until the poster has loaded.
  expect(q(container).video).toBeNull();
  fireEvent.load(img!);
  await flush();
  const video = q(container).video!;
  expect(video).not.toBeNull();
  expect(video.muted).toBe(true);
  expect(video.loop).toBe(true);
  expect(video.hasAttribute('playsinline')).toBe(true);
  expect(video.getAttribute('preload')).toBe('auto');
  expect(video.hasAttribute('controls')).toBe(false);
  // WebM first, the MP4 as the fallback.
  expect([...video.querySelectorAll('source')].map((s) => s.getAttribute('src'))).toEqual(['/art/a.webm', '/art/a.mp4']);
  expect(play).toHaveBeenCalled();
  // Hidden until it is actually playing, then faded in.
  expect(video.dataset.playing).toBe('false');
  Object.defineProperty(video, 'currentSrc', { value: 'http://localhost/art/a.webm' });
  fireEvent.playing(video);
  expect(video.dataset.playing).toBe('true');
  expect(q(container).img).not.toBeNull();
  // The whole file once, so the service worker can keep a full copy (ranged answers are not cached).
  fireEvent.playing(video);
  expect(fetched).toEqual(['http://localhost/art/a.webm']);
  // Only the service worker needs that copy: the page drops the body.
  await flush();
  expect(bodiesCancelled).toBe(1);
});

test('whole_video_fetch_needs_a_service_worker_and_stops_on_unmount', async () => {
  // No service worker in control: nothing would keep the copy, so it is not downloaded twice.
  const first = player('idle', 'high', asset('a'));
  fireEvent.load(q(first.container).img!);
  await flush();
  const video = q(first.container).video!;
  Object.defineProperty(video, 'currentSrc', { value: 'http://localhost/art/a.webm' });
  fireEvent.playing(video);
  expect(fetched).toEqual([]);
  first.unmount();

  withServiceWorker();
  const view = player('idle', 'high', asset('b'));
  fireEvent.load(q(view.container).img!);
  await flush();
  const second = q(view.container).video!;
  Object.defineProperty(second, 'currentSrc', { value: 'http://localhost/art/b.webm' });
  fireEvent.playing(second);
  expect(fetched).toEqual(['http://localhost/art/b.webm']);
  expect(signals[0]?.aborted).toBe(false);
  // A new mood ends the old player, and its download with it.
  view.rerender(<ArtPlayer mood="sunny_play" tier="high" asset={asset('c')} />);
  await flush();
  expect(signals[0]?.aborted).toBe(true);
});

test('removed_video_stops_downloading', async () => {
  const view = player('idle', 'high', asset('a'));
  fireEvent.load(q(view.container).img!);
  await flush();
  const video = q(view.container).video!;
  load.mockClear();
  // A failure removes the video: its sources go and load() drops the download.
  fireEvent.error(video);
  await flush();
  expect(q(view.container).video).toBeNull();
  expect(video.querySelectorAll('source')).toHaveLength(0);
  expect(load).toHaveBeenCalledWith(video);

  const other = player('rain_splash', 'high', asset('b'));
  fireEvent.load(q(other.container).img!);
  await flush();
  const kept = q(other.container).video!;
  load.mockClear();
  other.unmount();
  expect(kept.querySelectorAll('source')).toHaveLength(0);
  expect(load).toHaveBeenCalledWith(kept);

  // Development runs effects twice on mount; a video still in the page keeps its sources.
  const strict = render(
    <StrictMode>
      <ArtPlayer mood="idle" tier="high" asset={asset('d')} />
    </StrictMode>,
  );
  fireEvent.load(q(strict.container).img!);
  await flush();
  const live = q(strict.container).video!;
  expect(live.querySelectorAll('source')).toHaveLength(2);
  load.mockClear();
  strict.unmount();
  expect(live.querySelectorAll('source')).toHaveLength(0);
  expect(load).toHaveBeenCalledWith(live);
});

test('focus_sets_the_crop', () => {
  const { container } = player('idle', 'high', { ...asset('a'), focus: '30% 20%' });
  expect(q(container).img?.style.objectPosition).toBe('30% 20%');
});

test('no_video_for_reduced_motion_low_tier_or_save_data', async () => {
  const cases: [string, () => void, Tier][] = [
    ['low tier', () => {}, 'low'],
    ['reduced motion', () => (reduced.on = true), 'high'],
    ['data saver', () => Object.defineProperty(navigator, 'connection', { configurable: true, value: { saveData: true } }), 'high'],
  ];
  for (const [name, setup, tier] of cases) {
    setup();
    const { container, unmount } = player('idle', tier, asset('a'));
    fireEvent.load(q(container).img!);
    await flush();
    expect(q(container).img, name).not.toBeNull();
    expect(q(container).video, name).toBeNull();
    unmount();
    reduced.on = false;
    Reflect.deleteProperty(navigator, 'connection');
  }
  // Low tier without an asset: the drawing, at rest.
  const { container } = player('idle', 'low');
  expect(q(container).placeholder).not.toBeNull();
  expect((container.firstElementChild as HTMLElement).dataset.motion).toBe('none');
});

test('play_refusal_keeps_poster', async () => {
  play.mockImplementation(() => Promise.reject(new DOMException('power saving', 'NotAllowedError')));
  const { container } = player('idle', 'high', asset('a'));
  fireEvent.load(q(container).img!);
  await flush();
  expect(q(container).video).toBeNull();
  expect(q(container).img).not.toBeNull();
  expect(q(container).placeholder).toBeNull();
});

test('video_error_keeps_poster', async () => {
  for (const target of ['video', 'source:last-child'] as const) {
    const { container, unmount } = player('idle', 'high', asset('a'));
    fireEvent.load(q(container).img!);
    await flush();
    fireEvent.error(container.querySelector(target)!);
    expect(q(container).video, target).toBeNull();
    expect(q(container).img, target).not.toBeNull();
    unmount();
  }
});

test('poster_error_shows_placeholder', async () => {
  const { container } = player('rain_splash', 'high', asset('a'));
  fireEvent.error(q(container).img!);
  await flush();
  expect(q(container).img).toBeNull();
  expect(q(container).video).toBeNull();
  expect(q(container).placeholder?.getAttribute('data-placeholder')).toBe('rain_splash');
});

test('late_video_of_old_mood_never_appears', async () => {
  const view = player('sunny_play', 'high', asset('old'));
  fireEvent.load(q(view.container).img!);
  await flush();
  const old = q(view.container).video!;
  view.rerender(<ArtPlayer mood="rain_splash" tier="high" asset={asset('new')} />);
  // The old video finishes loading after the mood changed.
  fireEvent.playing(old);
  await flush();
  expect(q(view.container).video).toBeNull();
  expect(q(view.container).img?.getAttribute('src')).toBe('/art/new.webp');
  expect(view.container.querySelector('[data-playing="true"]')).toBeNull();
  expect(fetched).toEqual([]);
});

test('pauses_when_hidden', async () => {
  const { container } = player('idle', 'high', asset('a'));
  fireEvent.load(q(container).img!);
  await flush();
  const video = q(container).video!;
  pause.mockClear();
  play.mockClear();
  setHidden(true);
  expect(pause).toHaveBeenCalledWith(video);
  setHidden(false);
  expect(play).toHaveBeenCalledWith(video);
  pause.mockClear();
  intersect(false);
  expect(pause).toHaveBeenCalledWith(video);
});

test('pause_freezes_the_video_without_reloading_it_and_adds_none_while_paused', async () => {
  const view = (paused: boolean) => (
    <PausedContext value={paused}>
      <ArtPlayer mood="idle" tier="high" asset={asset('a')} />
    </PausedContext>
  );
  // Paused before the video was added: the poster stays alone.
  const first = render(view(true));
  fireEvent.load(q(first.container).img!);
  await flush();
  expect(q(first.container).video).toBeNull();
  expect(play).not.toHaveBeenCalled();
  first.rerender(view(false));
  await flush();
  const video = q(first.container).video!;
  expect(play).toHaveBeenCalledWith(video);

  // Pausing a playing video keeps the same element on its frame: no reload, no flash.
  load.mockClear();
  pause.mockClear();
  play.mockClear();
  first.rerender(view(true));
  expect(pause).toHaveBeenCalledWith(video);
  expect(q(first.container).video).toBe(video);
  first.rerender(view(false));
  expect(play).toHaveBeenCalledWith(video);
  expect(q(first.container).video).toBe(video);
  expect(load).not.toHaveBeenCalled();
});

// The drawn placeholder, until a mood has approved art.

test('placeholder_has_a_distinct_drawing_per_mood', () => {
  const drawings = new Set<string>();
  for (const mood of MOODS) {
    const { container, unmount } = player(mood, 'high');
    const drawing = q(container).placeholder!;
    expect(drawing.getAttribute('data-placeholder')).toBe(mood);
    expect(drawing.innerHTML.length).toBeGreaterThan(100);
    drawings.add(drawing.innerHTML);
    unmount();
  }
  expect(drawings.size).toBe(MOODS.length);
});

test('placeholder_is_decorative_and_takes_no_taps', () => {
  const { container } = player('idle', 'high');
  const root = container.firstElementChild as HTMLElement;
  expect(root.className).toBe('atm-companion');
  expect(root.getAttribute('aria-hidden')).toBe('true');
  expect(container.querySelector('a, button, input, select, textarea, [tabindex]')).toBeNull();
  expect(css).toMatch(/\.atm-companion\s*\{[^}]*pointer-events:\s*none/);
});

test('placeholder_motion_follows_tier_and_reduced_motion', () => {
  for (const [tier, motion] of [['high', 'high'], ['medium', 'medium'], ['low', 'none']] as [Tier, string][]) {
    const { container, unmount } = player('idle', tier);
    expect((container.firstElementChild as HTMLElement).dataset.motion, tier).toBe(motion);
    unmount();
  }
  reduced.on = true;
  const { container } = player('idle', 'high');
  expect((container.firstElementChild as HTMLElement).dataset.motion).toBe('none');
  // Every animation is switched on only for a motion level, settles on medium, and rests when not running.
  const animating = css.split('}').filter((rule) => /\banimation(-name)?:/.test(rule));
  expect(animating.length).toBeGreaterThan(0);
  for (const rule of animating) expect(rule).toMatch(/data-motion='(high|medium)'/);
  expect(css).toMatch(/data-motion='medium'[^{]*\{[^}]*animation-iteration-count:\s*\d/);
  expect(css).toMatch(/data-running='false'[^{]*\{[^}]*animation-play-state:\s*paused/);
});

test('placeholder_rests_off_screen_and_when_hidden', () => {
  const { container } = player('idle', 'high');
  const running = () => (container.firstElementChild as HTMLElement).dataset.running;
  expect(running()).toBe('true');
  intersect(false);
  expect(running()).toBe('false');
  intersect(true);
  expect(running()).toBe('true');
  setHidden(true);
  expect(running()).toBe('false');
  setHidden(false);
  expect(running()).toBe('true');
});
