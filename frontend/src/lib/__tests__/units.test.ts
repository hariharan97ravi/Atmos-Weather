import { expect, test } from 'vitest';
import { defaultUnits, formatValue, roundCoord } from '../units';

test('test_default_units_us_is_imperial', () => {
  for (const locale of ['en-US', 'en-LR', 'my-MM', 'en_US', 'EN-us', 'my-Mymr-MM']) {
    expect(defaultUnits(locale), locale).toBe('imperial');
  }
});

test('test_default_units_india_is_metric', () => {
  for (const locale of ['en-IN', 'hi_IN', 'es-US', 'en-GB', 'en', 'my', '', 'not a locale', 'US']) {
    expect(defaultUnits(locale), locale).toBe('metric');
  }
});

test('test_format_value_null_is_dash', () => {
  expect(formatValue(null, '°')).toBe('—');
  for (const bad of [undefined, NaN, Infinity, -Infinity]) {
    expect(formatValue(bad as number, '°'), String(bad)).toBe('—');
  }
});

test('test_format_value_rounds_to_two_decimals_and_appends_unit', () => {
  expect(formatValue(0, ' mm')).toBe('0 mm');
  expect(formatValue(21.456, '°')).toBe('21.46°');
  expect(formatValue(55, '%')).toBe('55%');
  expect(formatValue(-0.001, '°')).toBe('0°');
  expect(formatValue(-0, '°')).toBe('0°');
});

test('test_round_coord_snaps_to_grid_without_negative_zero', () => {
  expect(roundCoord(12.9716)).toBe(13);
  expect(roundCoord(-77.5946)).toBe(-77.6);
  expect(roundCoord(179.96)).toBe(180);
  expect(Object.is(roundCoord(-0.04), 0)).toBe(true);
  expect(Object.is(roundCoord(-0), 0)).toBe(true);
});
