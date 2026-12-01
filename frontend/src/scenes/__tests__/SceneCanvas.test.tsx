import { cleanup, render } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { SceneCanvas } from '../SceneCanvas';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const motion = vi.hoisted(() => ({ x: 0.5, y: -0.25 }));
vi.mock('../../lib/motion', async (original) => ({
  ...(await original<typeof import('../../lib/motion')>()),
  useParallax: () => ({ x: motion.x, y: motion.y, tilt: { state: 'idle', request: async () => {} } }),
}));

afterEach(cleanup);

test('scene_writes_parallax_to_the_target_and_cleans_up', () => {
  const target = document.createElement('div');
  const other = document.createElement('div');
  const { rerender, unmount, container } = render(<SceneCanvas condition="cloudy" isDay tier="low" parallaxTarget={target} />);
  expect(target.style.getPropertyValue('--scene-x')).toBe('0.5');
  expect(target.style.getPropertyValue('--scene-y')).toBe('-0.25');
  // The scene itself still gets them.
  expect((container.querySelector('.scene') as HTMLElement).style.getPropertyValue('--scene-x')).toBe('0.5');

  motion.x = -1;
  rerender(<SceneCanvas condition="cloudy" isDay tier="low" parallaxTarget={target} />);
  expect(target.style.getPropertyValue('--scene-x')).toBe('-1');

  // A new target takes over; the old one is left clean.
  rerender(<SceneCanvas condition="cloudy" isDay tier="low" parallaxTarget={other} />);
  expect(target.style.getPropertyValue('--scene-x')).toBe('');
  expect(target.style.getPropertyValue('--scene-y')).toBe('');
  expect(other.style.getPropertyValue('--scene-x')).toBe('-1');

  unmount();
  expect(other.style.getPropertyValue('--scene-x')).toBe('');
  expect(other.style.getPropertyValue('--scene-y')).toBe('');
});

test('use_parallax_is_called_in_exactly_one_source_file', () => {
  const sources = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  const callers = Object.entries(sources)
    .filter(([path, text]) => !path.includes('__tests__') && /\buseParallax\(/.test(text.replace(/export function useParallax\(/, '')))
    .map(([path]) => path);
  expect(callers).toEqual(['/src/scenes/SceneCanvas.tsx']);
});
