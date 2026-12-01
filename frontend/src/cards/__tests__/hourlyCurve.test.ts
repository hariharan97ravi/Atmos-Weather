import { expect, test } from 'vitest';
import { curvePath, curvePoints } from '../hourlyCurve';

test('curve_puts_highest_temp_at_top', () => {
  const points = curvePoints([10, 20, 15], 100, 50);
  expect(points).toEqual([
    { x: 25, y: 92 },
    { x: 75, y: 8 },
    { x: 125, y: 50 },
  ]);
});

test('curve_flat_day_is_centred', () => {
  expect(curvePoints([7, 7], 60, 40)).toEqual([
    { x: 20, y: 30 },
    { x: 60, y: 30 },
  ]);
  // One reading alone is also centred.
  expect(curvePoints([null, 4], 60, 40)).toEqual([null, { x: 60, y: 30 }]);
});

test('curve_breaks_at_missing_values', () => {
  const path = curvePath(curvePoints([1, 2, null, 3, 4], 100, 10));
  // Two separate runs, each starting with a move.
  expect(path.match(/M/g)).toHaveLength(2);
  expect(path).toMatch(/^M5 92C/);
  const junk = [1, NaN, Infinity, '3', undefined] as unknown as (number | null)[];
  for (const temps of [[1, null, 3], [null], [], junk, [2, 2]]) {
    for (const [height, step] of [[100, 10], [NaN, 10], [0, 0], [100, Infinity]]) {
      expect(curvePath(curvePoints(temps, height!, step!))).not.toMatch(/NaN|Infinity|undefined/);
    }
  }
  // The shading closes each run down to the floor.
  expect(curvePath(curvePoints([1, 2, null, 3, 4], 100, 10), 100).match(/L5 100Z/g)).toHaveLength(1);
  expect(curvePath(curvePoints([1, 2], 100, 10), NaN)).not.toMatch(/NaN|Z/);
  // No two neighbours, no line.
  expect(curvePath(curvePoints([1, null, 3], 100, 10))).toBe('');
  expect(curvePath(curvePoints([null], 100, 10))).toBe('');
  expect(curvePath(curvePoints([], 100, 10))).toBe('');
});
