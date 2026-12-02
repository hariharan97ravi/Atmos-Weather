// @vitest-environment node
import { readdirSync, statSync } from 'node:fs';
import { expect, test } from 'vitest';
import assetsDoc from '../../../../docs/ASSETS.md?raw';
import { credits, manifest, type ArtAsset } from '../manifest';

const MOODS = ['sunny_play', 'rain_splash', 'window_sad', 'night_sleep', 'idle'];
const HEADER = '| file | mood | made with | terms allowing public use | required credit | owner approval date |';
const VIDEO_BUDGET = 1_500_000;
const POSTER_BUDGET = 150_000;

interface ArtFile {
  name: string;
  size: number;
}

const budgetFor = (name: string) =>
  /\.(mp4|webm)$/i.test(name) ? VIDEO_BUDGET : /\.(webp|jpe?g|png|avif)$/i.test(name) ? POSTER_BUDGET : 0;

/** Every reason the art folder is not ready to ship; empty when it is. */
function artProblems(files: ArtFile[], doc: string, assets: Partial<Record<string, ArtAsset>>): string[] {
  const rows = doc
    .split('\n')
    .filter((line) => line.trim().startsWith('|'))
    .map((line) => line.trim().replace(/^\||\|$/g, '').split('|').map((cell) => cell.trim().replace(/^`|`$/g, '')));
  const complete = (file: string) =>
    rows.some(
      (cells) =>
        cells.length === 6 &&
        cells[0] === file &&
        cells.every((cell) => cell !== '' && !/^(-+|tbd|todo|pending|\?+)$/i.test(cell)) &&
        MOODS.includes(cells[1] ?? '') &&
        /^\d{4}-\d{2}-\d{2}$/.test(cells[5] ?? ''),
    );
  const problems: string[] = [];
  for (const { name, size } of files) {
    if (!complete(name)) problems.push(`undocumented ${name}`);
    const budget = budgetFor(name);
    if (budget === 0) problems.push(`unknown type ${name}`);
    else if (size > budget) problems.push(`oversize ${name}`);
  }
  for (const asset of Object.values(assets)) {
    for (const path of [asset?.poster, asset?.mp4, asset?.webm]) {
      if (path !== undefined && !files.some((file) => `/art/${file.name}` === path)) problems.push(`missing ${path}`);
    }
  }
  return problems;
}

const table = (...lines: string[]) => [HEADER, '|---|---|---|---|---|---|', ...lines].join('\n');
const row = (file: string) => `| \`${file}\` | idle | Tool X, free plan | Public commercial use allowed | None | 2026-01-31 |`;

test('checker_finds_undocumented_files', () => {
  const files = [{ name: 'idle.webp', size: 10 }];
  expect(artProblems(files, table(), {})).toEqual(['undocumented idle.webp']);
  expect(artProblems(files, 'We use idle.webp from somewhere.', {})).toEqual(['undocumented idle.webp']);
  expect(artProblems(files, table(row('idle.webp')), {})).toEqual([]);
  expect(artProblems([...files, { name: 'idle2.webp', size: 1 }], table(row('idle.webp')), {})).toEqual(['undocumented idle2.webp']);
});

test('checker_finds_incomplete_rows', () => {
  const full = row('idle.webp');
  for (const incomplete of [
    full.replace('Tool X, free plan', ''),
    full.replace('Public commercial use allowed', 'TBD'),
    full.replace('2026-01-31', 'pending'),
    full.replace('2026-01-31', 'yes'),
    full.replace('| idle ', '| happy '),
    full.replace(' None |', ''),
  ]) {
    expect(artProblems([{ name: 'idle.webp', size: 10 }], table(incomplete), {}), incomplete).toEqual(['undocumented idle.webp']);
  }
});

test('checker_finds_oversize_and_missing_files', () => {
  const doc = table(row('idle.mp4'), row('idle.webp'), row('idle.txt'));
  expect(artProblems([{ name: 'idle.mp4', size: VIDEO_BUDGET }, { name: 'idle.webp', size: POSTER_BUDGET }], doc, {})).toEqual([]);
  expect(artProblems([{ name: 'idle.mp4', size: VIDEO_BUDGET + 1 }, { name: 'idle.webp', size: POSTER_BUDGET + 1 }], doc, {})).toEqual([
    'oversize idle.mp4',
    'oversize idle.webp',
  ]);
  expect(artProblems([{ name: 'idle.txt', size: 1 }], doc, {})).toEqual(['unknown type idle.txt']);
  const files = [{ name: 'idle.mp4', size: 1 }, { name: 'idle.webp', size: 1 }];
  expect(artProblems(files, doc, { idle: { poster: '/art/idle.webp', mp4: '/art/idle.mp4' } })).toEqual([]);
  expect(artProblems(files, doc, { idle: { poster: '/art/idle.webp', mp4: '/art/idle.mp4', webm: '/art/idle.webm' } })).toEqual([
    'missing /art/idle.webm',
  ]);
  expect(artProblems(files, doc, { idle: { poster: 'idle.webp', mp4: '/art/idle.mp4' } })).toEqual(['missing idle.webp']);
});

test('every_art_file_is_documented_within_budget_and_registered', () => {
  const folder = new URL('../../../public/art/', import.meta.url);
  const files = readdirSync(folder)
    .filter((name) => name !== '.gitkeep')
    .map((name) => ({ name, size: statSync(new URL(name, folder)).size }));
  expect(assetsDoc).toContain(HEADER);
  expect(artProblems(files, assetsDoc, manifest)).toEqual([]);
  // The in-app credits cover exactly the shipped files, and every mapped mood has one.
  expect(credits.map((c) => c.file).sort()).toEqual(files.map((f) => f.name).sort());
  expect(Object.keys(manifest).every((mood) => credits.some((c) => c.mood === mood))).toBe(true);
});
