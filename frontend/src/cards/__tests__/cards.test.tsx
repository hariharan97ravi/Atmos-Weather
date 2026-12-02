import { act, cleanup, render, screen, within } from '@testing-library/react';
import { type ReactElement, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { DayPoint, HourPoint } from '../../lib/api';
import { PausedContext } from '../../lib/paused';
import type { Tier } from '../../lib/tier';
import { sceneFor, TWILIGHT_TINTS } from '../../scenes/sceneConfig';
import type { Condition } from '../../lib/api';
import { AirQualityCard } from '../AirQualityCard';
import css from '../cards.css?raw';
import theme from '../../theme.css?raw';
import shell from '../CardShell.tsx?raw';
import { DailyForecast } from '../DailyForecast';
import { FeelsLikeCard } from '../FeelsLikeCard';
import { aqiLabel, formatHour, formatTime, sunProgress, uvLabel, windDirectionLabel } from '../format';
import { HourlyForecast } from '../HourlyForecast';
import { HumidityCard } from '../HumidityCard';
import { PrecipitationCard } from '../PrecipitationCard';
import { PressureCard } from '../PressureCard';
import { SunArcCard } from '../SunArcCard';
import { UvCard } from '../UvCard';
import { VisibilityCard } from '../VisibilityCard';
import { WindCard } from '../WindCard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

// Records every animated element, so a test can tell whether any motion was asked for.
const animated = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock('framer-motion', async () => {
  const { createElement } = await import('react');
  const element = (tag: string) =>
    function Motion({ initial, animate, transition, ...rest }: Record<string, unknown>) {
      animated.push({ initial, animate, transition });
      return createElement(tag, { ...rest, 'data-animated': '' });
    };
  const tags = { div: element('div'), li: element('li'), span: element('span') };
  return {
    LazyMotion: ({ children }: { children: ReactNode }) => children,
    domAnimation: {},
    m: tags,
    motion: tags,
  };
});

let reduced: boolean;
const mediaListeners = new Set<() => void>();
beforeEach(() => {
  reduced = false;
  animated.length = 0;
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return query === '(prefers-reduced-motion: reduce)' && reduced;
    },
    addEventListener: (_: string, listener: () => void) => mediaListeners.add(listener),
    removeEventListener: (_: string, listener: () => void) => mediaListeners.delete(listener),
  }));
});
afterEach(() => {
  cleanup();
  setHidden(false);
  mediaListeners.clear();
  vi.unstubAllGlobals();
});
function setHidden(hidden: boolean) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
}

const NOW = Date.parse('2026-06-01T12:20:00Z');
const hour = (i: number, over: Partial<HourPoint> = {}): HourPoint => ({
  time: new Date(Date.parse('2026-06-01T12:00:00Z') + i * 3_600_000).toISOString(),
  temp: 18.4 + (i % 5),
  condition: 'rain',
  is_day: true,
  precip_probability: 40,
  ...over,
});
const day = (i: number, over: Partial<DayPoint> = {}): DayPoint => ({
  date: new Date(Date.UTC(2026, 5, 1 + i)).toISOString().slice(0, 10),
  temp_max: 20 + i,
  temp_min: 10 + i,
  condition: 'clear',
  precip_probability: 20,
  precip_sum: 1,
  uv_index_max: 5,
  sunrise: null,
  sunset: null,
  ...over,
});
const HOURS = Array.from({ length: 24 }, (_, i) => hour(i));
const DAYS = Array.from({ length: 10 }, (_, i) => day(i));

function nine(tier: Tier, empty: boolean): ReactElement[] {
  const v = (n: number) => (empty ? null : n);
  const s = (text: string) => (empty ? null : text);
  return [
    <FeelsLikeCard tier={tier} value={v(17)} actual={v(19)} units="metric" />,
    <WindCard tier={tier} value={v(14)} gust={v(29)} direction={v(225)} units="metric" />,
    <HumidityCard tier={tier} value={v(62)} dewPoint={v(11)} />,
    <UvCard tier={tier} value={v(6)} />,
    <AirQualityCard tier={tier} value={v(72)} pollutant={s('pm2_5')} />,
    <SunArcCard
      tier={tier}
      value={v(NOW)}
      sunrise={s('2026-06-01T06:00:00+00:00')}
      sunset={s('2026-06-01T20:00:00+00:00')}
      timeZone="UTC"
    />,
    <VisibilityCard tier={tier} value={v(24140)} units="metric" />,
    <PressureCard tier={tier} value={v(1013)} />,
    <PrecipitationCard tier={tier} value={v(2.4)} chance={v(60)} units="metric" />,
  ];
}
const BROKEN = /NaN|null|undefined|Infinity|Invalid/;

test('test_each_card_renders_dash_for_null', () => {
  const cards = nine('high', true);
  expect(cards).toHaveLength(9);
  for (const card of cards) {
    const { container, unmount } = render(card);
    expect(container.textContent).toContain('—');
    expect(container.innerHTML).not.toMatch(BROKEN);
    // No number is invented, and the graphic is in its empty state.
    expect(container.querySelector('.atm-value')?.textContent).toBe('—');
    expect(container.querySelector('[data-graphic]')?.getAttribute('data-empty')).toBe('true');
    expect(container.querySelector('.is-looping')).toBeNull();
    unmount();
  }
});

test('test_cards_treat_undefined_and_non_finite_as_missing', () => {
  for (const bad of [undefined, NaN, Infinity, -Infinity, '7'] as unknown as number[]) {
    const { container, unmount } = render(
      <>
        <FeelsLikeCard tier="high" value={bad} actual={bad} units="metric" />
        <WindCard tier="high" value={bad} gust={bad} direction={bad} units="imperial" />
        <HumidityCard tier="high" value={bad} dewPoint={bad} />
        <UvCard tier="high" value={bad} />
        <AirQualityCard tier="high" value={bad} pollutant={bad as unknown as string} />
        <SunArcCard tier="high" value={bad} sunrise={bad as unknown as string} sunset="garbage" timeZone="Not/AZone" />
        <VisibilityCard tier="high" value={bad} units="imperial" />
        <PressureCard tier="high" value={bad} />
        <PrecipitationCard tier="high" value={bad} chance={bad} units="imperial" />
      </>,
    );
    expect(container.innerHTML, String(bad)).not.toMatch(BROKEN);
    for (const value of container.querySelectorAll('.atm-value')) expect(value.textContent).toBe('—');
    unmount();
  }
});

test('test_cards_show_values_in_the_chosen_units', () => {
  const text = (card: ReactElement) => {
    const { container, unmount } = render(card);
    const result = container.textContent ?? '';
    unmount();
    return result;
  };
  expect(text(<FeelsLikeCard tier="low" value={-0.4} actual={2.6} units="metric" />)).toContain('0°');
  expect(text(<FeelsLikeCard tier="low" value={16.6} actual={19} units="metric" />)).toMatch(/17°.*19°/);
  expect(text(<WindCard tier="low" value={14.4} gust={29} direction={225} units="metric" />)).toMatch(/14 km\/h.*SW.*29 km\/h/);
  expect(text(<WindCard tier="low" value={9} gust={null} direction={null} units="imperial" />)).toContain('9 mph');
  expect(text(<HumidityCard tier="low" value={62} dewPoint={11} />)).toMatch(/62%.*11°/);
  expect(text(<VisibilityCard tier="low" value={24140} units="metric" />)).toContain('24 km');
  expect(text(<VisibilityCard tier="low" value={850} units="metric" />)).toContain('0.9 km');
  expect(text(<VisibilityCard tier="low" value={26400} units="imperial" />)).toContain('5 mi');
  expect(text(<PressureCard tier="low" value={1013.4} />)).toContain('1013 hPa');
  expect(text(<PrecipitationCard tier="low" value={2.44} chance={60} units="metric" />)).toMatch(/2\.4 mm.*60% chance/);
  expect(text(<PrecipitationCard tier="low" value={0.12} chance={null} units="imperial" />)).toMatch(/0\.12 in.*—/);
  expect(text(<AirQualityCard tier="low" value={72} pollutant="pm2_5" />)).toMatch(/72.*Moderate.*PM2\.5/);
  expect(text(<AirQualityCard tier="low" value={72} pollutant="constructor" />)).not.toContain('function');
});

test('test_each_card_is_a_labelled_section_with_hidden_graphics', () => {
  for (const card of nine('high', false)) {
    const { container, unmount } = render(card);
    const section = container.querySelector('section')!;
    const heading = within(section).getByRole('heading');
    expect(section.getAttribute('aria-labelledby')).toBe(heading.id);
    expect(heading.textContent).not.toBe('');
    expect(container.querySelector('[data-graphic]')?.getAttribute('aria-hidden')).toBe('true');
    expect(container.querySelector('[data-graphic]')?.textContent).toBe('');
    for (const svg of container.querySelectorAll('svg')) expect(svg.closest('[aria-hidden="true"]')).not.toBeNull();
    unmount();
  }
});

test('test_sun_progress_clamps_before_sunrise_and_after_sunset', () => {
  const at = (time: string) => new Date(`2026-06-01T${time}Z`);
  const rise = at('06:00:00');
  const set = at('20:00:00');
  expect(sunProgress(at('03:00:00'), rise, set)).toBe(0);
  expect(sunProgress(rise, rise, set)).toBe(0);
  expect(sunProgress(at('13:00:00'), rise, set)).toBe(0.5);
  expect(sunProgress(set, rise, set)).toBe(1);
  // 0 at night, on both sides of the day.
  expect(sunProgress(at('20:00:01'), rise, set)).toBe(0);
  const bad = new Date('nope');
  expect(sunProgress(bad, rise, set)).toBe(0);
  expect(sunProgress(at('13:00:00'), bad, set)).toBe(0);
  expect(sunProgress(at('13:00:00'), rise, bad)).toBe(0);
  expect(sunProgress(at('13:00:00'), set, rise)).toBe(0);
  expect(sunProgress(rise, rise, rise)).toBe(0);
});

test('test_uv_label_bands', () => {
  const cases: [number, string][] = [
    [0, 'Low'], [2, 'Low'], [2.4, 'Low'], [2.5, 'Moderate'], [3, 'Moderate'], [5, 'Moderate'], [5.5, 'High'],
    [7, 'High'], [8, 'Very high'], [10, 'Very high'], [10.5, 'Extreme'], [14, 'Extreme'],
  ];
  for (const [value, label] of cases) expect(uvLabel(value), String(value)).toBe(label);
  for (const bad of [null, NaN, Infinity, -1]) expect(uvLabel(bad)).toBe('—');
});

test('test_aqi_label_bands', () => {
  const cases: [number, string][] = [
    [0, 'Good'], [50, 'Good'], [51, 'Moderate'], [100, 'Moderate'], [101, 'Unhealthy for sensitive groups'],
    [150, 'Unhealthy for sensitive groups'], [151, 'Unhealthy'], [200, 'Unhealthy'], [201, 'Very unhealthy'],
    [300, 'Very unhealthy'], [301, 'Hazardous'], [900, 'Hazardous'],
  ];
  for (const [value, label] of cases) expect(aqiLabel(value), String(value)).toBe(label);
  for (const bad of [null, NaN, Infinity, -1]) expect(aqiLabel(bad)).toBe('—');
});

test('test_wind_direction_label', () => {
  const cases: [number, string][] = [
    [0, 'N'], [90, 'E'], [225, 'SW'], [360, 'N'], [-90, 'W'], [450, 'E'], [22.5, 'NNE'], [349, 'N'], [-720, 'N'],
  ];
  for (const [value, label] of cases) expect(windDirectionLabel(value), String(value)).toBe(label);
  for (const bad of [null, NaN, Infinity]) expect(windDirectionLabel(bad)).toBe('—');
});

test('test_wind_streaks_flow_away_from_where_the_wind_comes', () => {
  // Streaks travel along +x (east). A north wind blows south, which is 90 degrees clockwise from east.
  const turn = (direction: number) => {
    const { container, unmount } = render(<WindCard tier="low" value={10} gust={null} direction={direction} units="metric" />);
    const transform = container.querySelector<HTMLElement>('.atm-flow')!.style.transform;
    unmount();
    return transform;
  };
  expect(turn(0)).toBe('rotate(90deg)');
  expect(turn(90)).toBe('rotate(180deg)');
  expect(turn(270)).toBe('rotate(0deg)');
});

test('test_low_tier_renders_static_without_animation_props', () => {
  const all = (tier: Tier) => (
    <>
      {nine(tier, false)}
      <HourlyForecast tier={tier} hours={HOURS} timeZone="UTC" now={NOW} />
      <DailyForecast tier={tier} days={DAYS} timeZone="UTC" now={NOW} units="metric" />
    </>
  );
  const view = render(all('low'));
  expect(animated).toEqual([]);
  expect(view.container.querySelector('[data-animated]')).toBeNull();
  expect(view.container.querySelector('.is-looping')).toBeNull();
  for (const card of view.container.querySelectorAll('section')) expect(card.getAttribute('data-motion')).toBe('none');
  // The final state is there without any motion.
  expect(view.container.querySelector<HTMLElement>('.atm-liquid')!.style.transform).toBe('translateY(38%)');
  view.rerender(all('high'));
  expect(animated.length).toBeGreaterThan(30);
  expect(view.container.querySelector('.is-looping')).not.toBeNull();
});

test('test_reduced_motion_wins_over_a_high_tier_and_is_live', () => {
  const view = render(<>{nine('high', false)}</>);
  expect(view.container.querySelector('.is-looping')).not.toBeNull();
  reduced = true;
  act(() => mediaListeners.forEach((listener) => listener()));
  expect(view.container.querySelector('.is-looping')).toBeNull();
  expect(view.container.querySelector('[data-animated]')).toBeNull();
});

test('test_medium_tier_is_shorter_and_drops_decorative_loops', () => {
  const longest = (tier: Tier) => {
    animated.length = 0;
    const view = render(<>{nine(tier, false)}</>);
    const result = {
      duration: Math.max(...animated.map((a) => (a.transition as { duration: number }).duration)),
      loops: view.container.querySelectorAll('.is-looping').length,
    };
    view.unmount();
    return result;
  };
  const high = longest('high');
  const medium = longest('medium');
  expect(medium.duration).toBeLessThan(high.duration);
  expect(medium.loops).toBeGreaterThan(0);
  expect(medium.loops).toBeLessThan(high.loops);
});

test('test_loops_pause_off_screen_and_when_the_tab_is_hidden', () => {
  let report: (visible: boolean) => void = () => {};
  const disconnect = vi.fn();
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        report = (isIntersecting) => act(() => callback([{ isIntersecting }]));
      }
      observe() {}
      disconnect = disconnect;
    },
  );
  const view = render(<UvCard tier="high" value={6} />);
  const running = () => view.container.querySelector('section')!.getAttribute('data-running');
  expect(running()).toBe('true');
  report(false);
  expect(running()).toBe('false');
  report(true);
  setHidden(true);
  expect(running()).toBe('false');
  setHidden(false);
  expect(running()).toBe('true');
  view.unmount();
  expect(disconnect).toHaveBeenCalled();
  expect(css).toMatch(/\[data-running='false'\][^{]*\{[^}]*animation-play-state: paused/);
});

test('paused_cards_rest_and_settle_straight_to_the_end', () => {
  const card = (paused: boolean) => (
    <PausedContext value={paused}>
      <UvCard tier="high" value={6} />
    </PausedContext>
  );
  const view = render(card(true));
  expect(view.container.querySelector('section')!.getAttribute('data-running')).toBe('false');
  expect(animated).toHaveLength(0);
  // Playing again does not replay an entrance that already ended.
  view.rerender(card(false));
  expect(view.container.querySelector('section')!.getAttribute('data-running')).toBe('true');
  expect(animated).toHaveLength(0);
  expect(view.container.querySelector('.is-looping')).not.toBeNull();
});

test('test_times_use_the_location_timezone_and_never_throw', () => {
  const expected = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  expect(formatTime('2026-06-01T00:30:00+00:00', 'Asia/Kolkata')).toBe(expected.format(new Date('2026-06-01T00:30:00Z')));
  expect(formatTime('2026-06-01T00:30:00+00:00', 'Asia/Kolkata')).not.toBe(formatTime('2026-06-01T00:30:00+00:00', 'UTC'));
  const bad = [null, undefined, '', 'soon', 5, {}, '2026-06-01', '2026-06-01T25:99:00Z', '2026-06-01T10:00:00'];
  for (const time of bad as string[]) {
    expect(formatTime(time, 'UTC'), String(time)).toBe('—');
    expect(formatHour(time, 'UTC'), String(time)).toBe('—');
  }
  for (const zone of [null, undefined, '', 'Mars/Base', 3] as unknown as string[]) {
    expect(formatTime('2026-06-01T00:30:00Z', zone), String(zone)).toBe('—');
    expect(formatHour('2026-06-01T00:30:00Z', zone), String(zone)).toBe('—');
  }
});

test('test_hourly_shows_24_hours_starting_now_in_a_keyboard_scrollable_region', () => {
  const many = Array.from({ length: 30 }, (_, i) => hour(i - 3));
  const { container } = render(<HourlyForecast tier="low" hours={many} timeZone="UTC" now={NOW} />);
  const items = container.querySelectorAll('li');
  expect(items).toHaveLength(24);
  // Hours already over (old cached data) are dropped, so "Now" is the current hour.
  expect(items[0]!.textContent).toContain('Now');
  expect(items[1]!.textContent).toContain(formatHour(hour(1).time, 'UTC'));
  expect(items[0]!.textContent).toContain('18°');
  expect(items[0]!.textContent).toContain('Rain');
  expect(items[0]!.textContent).toContain('40%');
  const region = screen.getByRole('region', { name: /scrolls sideways/i });
  expect(region.tabIndex).toBe(0);
});

test('hourly_keeps_24_items_with_time_icon_temp_and_rain_label', () => {
  const { container } = render(<HourlyForecast tier="high" hours={HOURS} timeZone="UTC" now={NOW} />);
  const items = container.querySelectorAll('li');
  expect(items).toHaveLength(24);
  for (const [i, item] of items.entries()) {
    expect(item.textContent, `hour ${i}`).toMatch(i === 0 ? /^Now/ : new RegExp(`^${formatHour(hour(i).time, 'UTC')}`));
    expect(item.querySelector('.atm-condition svg[aria-hidden="true"]'), `hour ${i}`).not.toBeNull();
    expect(item.textContent, `hour ${i}`).toContain('Rain');
    expect(item.textContent, `hour ${i}`).toContain('Chance of rain 40%');
    expect(item.querySelector('.atm-temp')!.textContent, `hour ${i}`).toBe(`${Math.round(18.4 + (i % 5))}°`);
  }
  // The curve never holds text.
  for (const curve of container.querySelectorAll('.atm-curve')) {
    expect(curve.getAttribute('aria-hidden')).toBe('true');
    expect(curve.textContent).toBe('');
  }
});

test('hourly_missing_values_show_dashes_and_an_old_forecast_says_so', () => {
  const blank = { time: null, temp: null, condition: null, is_day: null, precip_probability: null } as unknown as HourPoint;
  const view = render(<HourlyForecast tier="high" hours={Array.from({ length: 24 }, () => blank)} timeZone="UTC" now={NOW} />);
  expect(view.container.querySelectorAll('li')).toHaveLength(24);
  expect(view.container.innerHTML).not.toMatch(BROKEN);
  for (const temp of view.container.querySelectorAll('.atm-temp')) expect(temp.textContent).toBe('—');
  view.unmount();
  // Every hour is over: a dash and what to do about it.
  const old = render(<HourlyForecast tier="high" hours={HOURS} timeZone="UTC" now={NOW + 3 * 86_400_000} />);
  expect(old.container.querySelector('.atm-value')!.textContent).toBe('—');
  expect(old.container.textContent).toMatch(/Hourly forecast unavailable.*refresh to update/i);
});

test('icons_do_not_animate_in_low_tier', () => {
  const both = (tier: Tier) => (
    <>
      <HourlyForecast tier={tier} hours={HOURS} timeZone="UTC" now={NOW} />
      <DailyForecast tier={tier} days={DAYS} timeZone="UTC" now={NOW} units="metric" />
    </>
  );
  const view = render(both('low'));
  expect(view.container.querySelector('.atm-icon.is-looping')).toBeNull();
  view.rerender(both('high'));
  const [hourly, daily] = view.container.querySelectorAll('section');
  // Only the first six hours and today move.
  const moving = [...hourly!.querySelectorAll('li')].map((li) => !!li.querySelector('.atm-icon.is-looping'));
  expect(moving).toEqual(Array.from({ length: 24 }, (_, i) => i < 6));
  const days = [...daily!.querySelectorAll('li')].map((li) => !!li.querySelector('.atm-icon.is-looping'));
  expect(days).toEqual(Array.from({ length: 10 }, (_, i) => i === 0));
  reduced = true;
  act(() => mediaListeners.forEach((listener) => listener()));
  expect(view.container.querySelector('.atm-icon.is-looping')).toBeNull();
});

test('test_rain_chance_has_a_screen_reader_label', () => {
  const { container } = render(
    <>
      <HourlyForecast tier="low" hours={[hour(0)]} timeZone="UTC" now={NOW} />
      <DailyForecast tier="low" days={[day(0, { precip_probability: 60 })]} timeZone="UTC" now={NOW} units="metric" />
    </>,
  );
  const items = container.querySelectorAll('li');
  expect(items[0]!.textContent).toContain('Chance of rain 40%');
  expect(items[1]!.textContent).toContain('Chance of rain 60%');
  expect(container.querySelectorAll('.sr-only')).not.toHaveLength(0);
});

test('test_now_label_only_for_an_hour_that_has_started', () => {
  const label = (hours: HourPoint[]) => {
    const { container, unmount } = render(<HourlyForecast tier="low" hours={hours} timeZone="UTC" now={NOW} />);
    const text = container.querySelector('li span')!.textContent;
    unmount();
    return text;
  };
  expect(label([hour(0)])).toBe('Now');
  // The first hour is still ahead, so it shows its time.
  expect(label([hour(1)])).toBe(formatHour(hour(1).time, 'UTC'));
  expect(label([hour(0, { time: 'soon' })])).toBe('—');
});

test('test_forecasts_survive_bad_cached_data', () => {
  const junkHour = { time: 7, temp: 'x', condition: 'volcano', is_day: null, precip_probability: NaN } as unknown as HourPoint;
  const junkDay = { date: null, temp_max: undefined, temp_min: NaN, condition: 5 } as unknown as DayPoint;
  for (const zone of ['UTC', 'Bad/Zone', undefined as unknown as string]) {
    const { container, unmount } = render(
      <>
        <HourlyForecast tier="high" hours={[junkHour, junkHour]} timeZone={zone} now={NaN} />
        <DailyForecast tier="high" days={[junkDay]} timeZone={zone} now={NOW} units="metric" />
      </>,
    );
    expect(container.textContent).toContain('—');
    expect(container.innerHTML).not.toMatch(BROKEN);
    unmount();
  }
  const empty = render(
    <>
      <HourlyForecast tier="high" hours={[]} timeZone="UTC" now={NOW} />
      <DailyForecast tier="high" days={[]} timeZone="UTC" now={NOW} units="metric" />
    </>,
  );
  expect(empty.container.querySelectorAll('.atm-value')).toHaveLength(2);
});

test('test_daily_today_comes_from_the_location_timezone', () => {
  const days = Array.from({ length: 11 }, (_, i) => day(i - 1));
  const first = (timeZone: string) => {
    const { container, unmount } = render(
      <DailyForecast tier="low" days={days} timeZone={timeZone} now={Date.parse('2026-06-01T20:00:00Z')} units="metric" />,
    );
    const rows = container.querySelectorAll('li');
    const result = { count: rows.length, first: rows[0]!.textContent ?? '' };
    unmount();
    return result;
  };
  // 20:00 UTC is still 1 June in London and already 2 June in Tokyo.
  expect(first('Europe/London').first).toMatch(/^Today.*10°.*20°/);
  expect(first('Europe/London').count).toBe(10);
  expect(first('Asia/Tokyo').first).toMatch(/^Today.*11°.*21°/);
});

test('test_daily_range_bars_share_one_scale', () => {
  const days = [day(0, { temp_min: 10, temp_max: 20 }), day(1, { temp_min: 15, temp_max: 30 }), day(2, { temp_min: null })];
  const { container } = render(<DailyForecast tier="low" days={days} timeZone="UTC" now={NOW} units="metric" />);
  const bars = [...container.querySelectorAll('li')].map((li) => {
    const bar = li.querySelector<HTMLElement>('.atm-range-bar');
    return bar && [bar.style.left, bar.style.width];
  });
  expect(bars).toEqual([['0%', '50%'], ['25%', '75%'], null]);
});

test('test_card_text_passes_contrast_over_every_scene_in_both_themes', () => {
  type Rgb = number[];
  const hex = (value: string) => [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16));
  const triple = (value: string) => value.split(' ').map(Number);
  const luminance = (colour: Rgb) => {
    const [r, g, b] = colour.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  };
  const contrast = (a: Rgb, b: Rgb) => {
    const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y);
    return (high! + 0.05) / (low! + 0.05);
  };

  // Everything a scene can put behind a tile, including its brightest parts. The canvas overlay is left out,
  // so this holds even where the sky shows through at full strength.
  const behind: Rgb[] = [[255, 255, 255], [0, 0, 0], ...Object.values(TWILIGHT_TINTS).map(hex)];
  const conditions: Condition[] = [
    'clear', 'partly_cloudy', 'cloudy', 'fog', 'drizzle', 'rain', 'heavy_rain', 'thunderstorm', 'snow', 'wind', 'extreme_heat',
  ];
  for (const spec of conditions.flatMap((c) => [sceneFor(c, true), sceneFor(c, false)])) {
    behind.push(...spec.gradient.map((stop) => hex(stop.color)));
    for (const layer of spec.layers) if ('color' in layer) behind.push(triple(layer.color));
  }
  expect(behind.length).toBeGreaterThan(80);

  // Each tile surface and the inks drawn on it.
  const SURFACES: Record<string, string[]> = {
    'atm-tile': ['atm-ink', 'atm-ink-soft'],
    'atm-tile-sky': ['atm-ink', 'atm-ink-soft'],
    'atm-tile-lime': ['atm-ink', 'atm-ink-soft'],
    'atm-liquid': ['atm-ink', 'atm-ink-soft'],
    'atm-tile-navy': ['atm-navy-ink', 'atm-navy-ink-soft'],
  };
  const light = theme.match(/^:root \{([^}]*)\}/m)![1]!;
  const dark = theme.match(/prefers-color-scheme: dark\) \{\s*:root \{([^}]*)\}/)![1]!;
  let checked = 0;
  for (const block of [light, dark]) {
    const read = (name: string) => {
      const found = block.match(new RegExp(`--${name}: ([^;]+);`))?.[1];
      if (!found) throw new Error(`--${name} is missing`);
      return found;
    };
    for (const [surface, inks] of Object.entries(SURFACES)) {
      const [rgb, alpha] = read(surface).split(' / ');
      expect(Number(alpha), surface).toBeGreaterThanOrEqual(0.9);
      for (const under of behind) {
        const composited = triple(rgb!).map((v, i) => v * Number(alpha) + under[i]! * (1 - Number(alpha)));
        for (const ink of inks) {
          const ratio = contrast(hex(read(ink)), composited);
          expect(ratio, `${ink} on ${surface}`).toBeGreaterThanOrEqual(4.5);
          checked++;
        }
      }
    }
  }
  expect(checked).toBeGreaterThan(800);
  // Cards take their colours from these tokens only.
  expect(css).not.toMatch(/--atm-(tint|alpha)/);
  for (const surface of Object.keys(SURFACES)) expect(css).toContain(`rgb(var(--${surface}))`);
});

test('test_tiles_are_solid_and_the_sky_is_muted_in_both_themes', () => {
  // The frosted glass is gone: no blur anywhere on a tile.
  expect(css).not.toMatch(/backdrop-filter/);
  expect(css).toMatch(/\.atm-card \{[^}]*background: rgb\(var\(--atm-tile\)\)/);
  const light = theme.match(/^:root \{([^}]*)\}/m)![1]!;
  const dark = theme.match(/prefers-color-scheme: dark\) \{\s*:root \{([^}]*)\}/)![1]!;
  for (const block of [light, dark]) {
    const canvas = block.match(/--atm-canvas: [\d ]+ \/ ([\d.]+);/);
    expect(Number(canvas?.[1])).toBeGreaterThanOrEqual(0.35);
  }
});

test('test_low_tier_and_reduced_motion_pay_for_no_blur', () => {
  // Blur is the costly part of a glow: only a high or medium tier that is also allowed to move draws it.
  expect(css).not.toMatch(/\[data-motion='none'\][^{]*\{[^}]*blur\(/);
  const { container } = render(<UvCard tier="low" value={3} />);
  expect(container.querySelector('section')!.getAttribute('data-tier')).toBe('low');
  const blurred = [...css.matchAll(/([^{}]+)\{[^{}]*blur\(\d+px\)/g)].map((match) => match[1]!);
  expect(blurred.length).toBeGreaterThan(0);
  for (const selector of blurred) {
    expect(selector).toMatch(/\[data-tier='(high|medium)'\]/);
    expect(selector).toMatch(/\[data-motion='(high|medium)'\]/);
  }
});

test('test_uv_ring_fills_by_its_share_and_draws_nothing_at_zero', () => {
  const arc = (value: number) => {
    const { container, unmount } = render(<UvCard tier="low" value={value} />);
    const found = container.querySelector('.atm-uv-arc');
    const result = found && { dash: found.getAttribute('stroke-dasharray'), length: found.getAttribute('pathLength') };
    unmount();
    return result;
  };
  expect(arc(4)).toEqual({ dash: '36.4 100', length: '100' });
  expect(arc(14)).toEqual({ dash: '100 100', length: '100' });
  // A zero-length dash with round caps would still paint a dot.
  expect(arc(0)).toBeNull();
  // Drawn in its own square, so the dash is never measured in screen pixels.
  expect(css).not.toMatch(/vector-effect/);
  expect(css).toMatch(/\.atm-uv \{[^}]*aspect-ratio: 1/);
});

test('test_each_card_reports_its_shape', () => {
  const view = render(
    <>
      {nine('high', false)}
      <HourlyForecast tier="high" hours={HOURS} timeZone="UTC" now={NOW} />
      <DailyForecast tier="high" days={DAYS} timeZone="UTC" now={NOW} units="metric" />
    </>,
  );
  const shapes = Object.fromEntries(
    [...view.container.querySelectorAll('section')].map((card) => [
      card.querySelector('h2')!.textContent,
      `${card.getAttribute('data-shape')}${card.hasAttribute('data-tone') ? ` ${card.getAttribute('data-tone')}` : ''}`,
    ]),
  );
  expect(shapes).toEqual({
    'Feels like': 'rect',
    Wind: 'wide navy',
    Humidity: 'pill sky',
    'UV index': 'round',
    'Air quality': 'rect lime',
    Sun: 'rect',
    Visibility: 'rect',
    Pressure: 'rect',
    Precipitation: 'rect',
    'Hourly forecast': 'rect',
    '10-day forecast': 'rect',
  });
});

test('test_tailwind_can_read_every_card_class', () => {
  // Tailwind scans the source as text: a class glued to "${" is never generated, with no warning.
  expect(shell).toContain('p-3.5"');
  expect(shell).not.toMatch(/[\w.-]\$\{/);
});
