import { expect, test } from 'vitest';
import type { Condition } from '../../lib/api';
import assetsDoc from '../../../../docs/ASSETS.md?raw';
import { credits, manifest } from '../manifest';
import { moodFor, type Mood } from '../moods';

type Row = [Condition, boolean, number | null, number | null | undefined, Mood];

test('test_mood_mapping_table', () => {
  const rows: Row[] = [
    // Severe weather, day or night.
    ['extreme_heat', true, 38, 5, 'window_sad'],
    ['thunderstorm', true, 20, 5, 'window_sad'],
    ['thunderstorm', false, 20, 5, 'window_sad'],
    ['heavy_rain', true, 15, 5, 'window_sad'],
    ['snow', true, -2, 40, 'window_sad'],
    ['clear', true, -10.1, 0, 'window_sad'],
    ['clear', true, 40.1, 0, 'window_sad'],
    ['rain', false, -11, 0, 'window_sad'],
    // The limits themselves are not extreme.
    ['clear', true, -10, 0, 'sunny_play'],
    ['clear', true, 40, 0, 'sunny_play'],
    ['snow', true, -2, 39.9, 'idle'],
    // Wind alone is not snow.
    ['wind', true, 12, 90, 'idle'],
    ['rain', true, 12, 90, 'rain_splash'],
    // Mild rain, day or night.
    ['drizzle', true, 12, 5, 'rain_splash'],
    ['rain', false, 12, 5, 'rain_splash'],
    // Night.
    ['clear', false, 12, 5, 'night_sleep'],
    ['cloudy', false, 12, 5, 'night_sleep'],
    ['snow', false, -2, 5, 'night_sleep'],
    // Fair day.
    ['clear', true, 22, 5, 'sunny_play'],
    ['partly_cloudy', true, 22, 5, 'sunny_play'],
    // Everything else.
    ['cloudy', true, 18, 5, 'idle'],
    ['fog', true, 8, 5, 'idle'],
    ['snow', true, -2, 5, 'idle'],
    // Missing or broken readings are ignored.
    ['clear', true, null, null, 'sunny_play'],
    ['snow', true, -2, undefined, 'idle'],
    ['snow', true, -2, Infinity, 'idle'],
    ['snow', true, -2, NaN, 'idle'],
    ['clear', true, NaN, 0, 'sunny_play'],
    ['clear', true, Infinity, 0, 'sunny_play'],
    ['clear', true, -Infinity, 0, 'sunny_play'],
  ];
  for (const [condition, isDay, temp, wind, mood] of rows) {
    expect(moodFor(condition, isDay, temp, wind), `${condition} ${isDay} ${temp} ${wind}`).toBe(mood);
  }
  expect(moodFor('clear', true, 22)).toBe('sunny_play');
});

const MOODS = ['sunny_play', 'rain_splash', 'window_sad', 'night_sleep', 'idle'];

/**
 * The files with no complete row in the docs table:
 * | file | mood | source | author | licence | required credit | owner approval date |
 */
function undocumentedAssets(files: string[], doc: string): string[] {
  const rows = doc
    .split('\n')
    .filter((line) => line.trim().startsWith('|'))
    .map((line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim().replace(/^`|`$/g, '')));
  return files.filter(
    (file) =>
      !rows.some(
        (cells) =>
          cells.length === 7 &&
          cells[0] === file &&
          cells.every((cell) => cell !== '' && !/^(-+|tbd|todo|pending|\?+)$/i.test(cell)) &&
          MOODS.includes(cells[1] ?? '') &&
          /^\d{4}-\d{2}-\d{2}$/.test(cells[6] ?? ''),
      ),
  );
}

const HEADER = '| file | mood | source | author | licence | required credit | owner approval date |';

test('test_every_asset_has_docs_entry', () => {
  // The check itself, on made-up rows, so it means something while the folder is empty.
  const row = '| `a.json` | idle | https://example.com/a | A. Artist | Some licence | None | 2026-01-31 |';
  const table = (line: string) => `${HEADER}\n|---|---|---|---|---|---|---|\n${line}\n`;
  expect(undocumentedAssets(['a.json'], table(''))).toEqual(['a.json']);
  expect(undocumentedAssets(['a.json'], 'We use a.json from somewhere.')).toEqual(['a.json']);
  expect(undocumentedAssets(['a.json'], table(row))).toEqual([]);
  expect(undocumentedAssets(['a.json', 'aa.json'], table(row))).toEqual(['aa.json']);
  for (const incomplete of [
    row.replace('A. Artist', ''),
    row.replace('Some licence', 'TBD'),
    row.replace('2026-01-31', 'pending'),
    row.replace('2026-01-31', 'yes'),
    row.replace('| idle ', '| happy '),
    row.replace(' None |', ''),
  ]) {
    expect(undocumentedAssets(['a.json'], table(incomplete)), incomplete).toEqual(['a.json']);
  }

  // The real folder. Keys only: nothing is loaded.
  const files = Object.keys(import.meta.glob('../assets/**/*')).map((path) => path.replace('../assets/', ''));
  expect(assetsDoc).toContain(HEADER);
  expect(undocumentedAssets(files, assetsDoc)).toEqual([]);
  // The in-app credits cover exactly the shipped files, and every mapped mood has one.
  expect(credits.map((c) => c.file).sort()).toEqual([...files].sort());
  expect(Object.keys(manifest).every((mood) => credits.some((c) => c.mood === mood))).toBe(true);
});
