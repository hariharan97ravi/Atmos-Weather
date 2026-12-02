import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi, type Mock } from 'vitest';
import type { Mood } from '../../characters/moods';
import type { Tier } from '../../lib/tier';
import { ArtPlayer } from '../ArtPlayer';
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
let intersect: (visible: boolean) => void = () => {};
beforeEach(() => {
  reduced.on = false;
  fetched = [];
  play = vi.fn(() => Promise.resolve());
  pause = vi.fn();
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function (this: HTMLMediaElement) {
    return play(this);
  });
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function (this: HTMLMediaElement) {
    pause(this);
  });
  vi.stubGlobal('fetch', (url: string) => {
    fetched.push(url);
    return Promise.resolve(new Response(''));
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
