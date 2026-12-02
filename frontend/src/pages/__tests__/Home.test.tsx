import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import {
  ApiError,
  fetchAirQuality,
  fetchWeather,
  searchPlaces,
  type CurrentWeather,
  type WeatherResponse,
} from '../../lib/api';
import { getDeviceLocation, reverseGeocode, type Coords, type GeoError } from '../../lib/geo';
import { loadSettings } from '../../lib/settings';
import type { SceneCanvasProps } from '../../scenes/SceneCanvas';
import { Home } from '../Home';

vi.mock('../../lib/geo', async (original) => ({
  ...(await original<typeof import('../../lib/geo')>()),
  getDeviceLocation: vi.fn(),
  reverseGeocode: vi.fn(),
}));
vi.mock('../../lib/api', async (original) => ({
  ...(await original<typeof import('../../lib/api')>()),
  fetchWeather: vi.fn(),
  fetchAirQuality: vi.fn(),
  searchPlaces: vi.fn(),
}));
// The scene draws to canvases jsdom cannot paint; its inputs are what matter here.
vi.mock('../../scenes/SceneCanvas', () => ({
  SceneCanvas: ({ condition, isDay, twilight }: SceneCanvasProps) => (
    <div data-testid="scene" data-condition={condition} data-day={String(isDay)} data-twilight={twilight ?? ''} />
  ),
}));

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const geoMock = vi.mocked(getDeviceLocation);
const reverseMock = vi.mocked(reverseGeocode);
const weatherMock = vi.mocked(fetchWeather);
const airMock = vi.mocked(fetchAirQuality);
const searchMock = vi.mocked(searchPlaces);

const EIFFEL: Coords = { lat: 48.8584, lon: 2.2945 };
const MIN = 60_000;

function forecast(over: Partial<CurrentWeather> = {}, fetchedAgo = 0): WeatherResponse {
  const now = Date.now();
  const date = new Date(now).toISOString().slice(0, 10);
  return {
    current: {
      temp: 21, feels_like: 20, condition: 'clear', is_day: true, humidity: 50, dew_point: 9, wind_speed: 10,
      wind_gust: 15, wind_dir: 90, pressure: 1010, visibility: 10000, uv_index: 2, precip: 0, ...over,
    },
    hourly: [],
    daily: [
      {
        date, temp_max: 25, temp_min: 12, condition: 'clear', precip_probability: 10, precip_sum: 0, uv_index_max: 5,
        sunrise: new Date(now - 10 * MIN).toISOString(), sunset: new Date(now + 10 * 60 * MIN).toISOString(),
      },
    ],
    sunrise: null,
    sunset: null,
    timezone: 'UTC',
    fetched_at: new Date(now - fetchedAgo).toISOString(),
    stale: false,
  };
}

const PARIS = { name: 'Paris', admin: 'Île-de-France', country: 'France', lat: 48.9, lon: 2.3 };
const LYON = { name: 'Lyon', admin: 'Auvergne-Rhône-Alpes', country: 'France', lat: 45.8, lon: 4.8 };

function remember(place: typeof PARIS, device: boolean) {
  window.localStorage.setItem('atmos.last', JSON.stringify({ place, device }));
}

function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => (resolve = done));
  return { promise, resolve };
}

const place = () => screen.getByRole('heading', { level: 1 }).textContent;
const hero = () => screen.getByRole('heading', { level: 1 }).closest('section')!;

beforeEach(() => {
  window.localStorage.clear();
  // Fixed units, so cache keys do not depend on the test machine's language.
  window.localStorage.setItem('atmos.settings', JSON.stringify({ units: 'metric', motion: 'low' }));
  window.history.replaceState(null, '', '/');
  geoMock.mockResolvedValue(EIFFEL);
  reverseMock.mockResolvedValue('Paris');
  weatherMock.mockResolvedValue(forecast());
  airMock.mockResolvedValue({ aqi: 30, pm2_5: 4, pm10: 8, main_pollutant: 'pm2_5' });
  searchMock.mockResolvedValue([LYON]);
});
afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

test('test_first_open_uses_device_location_and_names_it', async () => {
  render(<Home />);
  await waitFor(() => expect(place()).toBe('Paris'));
  // Only the device's own location goes to the reverse geocoder; our API gets the rounded cell.
  expect(reverseMock).toHaveBeenCalledWith(EIFFEL);
  await waitFor(() => expect(weatherMock).toHaveBeenCalledWith(48.9, 2.3, 'metric', expect.any(AbortSignal)));
  await screen.findByText('21°');
  expect(within(hero()).getByText('Clear')).toBeTruthy();
  expect(window.localStorage.getItem('atmos.last')).not.toMatch(/48\.85|2\.29/);
  expect(JSON.parse(window.localStorage.getItem('atmos.last')!)).toMatchObject({ device: true });
  // Attribution sits next to the data.
  expect(screen.getByRole('link', { name: 'Weather data by Open-Meteo.com' })).toBeTruthy();
});

test('test_unnamed_location_falls_back_to_my_location', async () => {
  reverseMock.mockResolvedValue(null);
  render(<Home />);
  await waitFor(() => expect(place()).toBe('My location'));
});

test('test_location_denied_opens_search_and_app_stays_usable', async () => {
  geoMock.mockResolvedValue({ error: 'denied' });
  render(<Home />);
  await waitFor(() => expect(window.location.pathname).toBe('/search'));
  // The address changes before React renders the sheet.
  await screen.findByRole('dialog', { name: 'Search places' });
  const sheet = screen.getByRole('dialog', { name: 'Search places' });
  expect(within(sheet).getByText(/Location is off/)).toBeTruthy();
  expect(within(sheet).getByRole('button', { name: 'Use my location' })).toBeTruthy();
  expect(reverseMock).not.toHaveBeenCalled();

  fireEvent.change(within(sheet).getByLabelText('Search for a city'), { target: { value: 'Lyon' } });
  fireEvent.click(await within(sheet).findByRole('button', { name: /^Lyon/ }));
  await waitFor(() => expect(window.location.pathname).toBe('/'));
  await waitFor(() => expect(place()).toBe('Lyon'));
  expect(JSON.parse(window.localStorage.getItem('atmos.places')!)[0]).toMatchObject({ name: 'Lyon' });
  expect(JSON.parse(window.localStorage.getItem('atmos.last')!)).toMatchObject({ device: false });
});

test('test_retry_use_my_location_from_search', async () => {
  geoMock.mockResolvedValueOnce({ error: 'timeout' });
  render(<Home />);
  await waitFor(() => expect(window.location.pathname).toBe('/search'));
  // The address changes before React renders the sheet.
  await screen.findByRole('dialog', { name: 'Search places' });
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Use my location' }));
  await waitFor(() => expect(window.location.pathname).toBe('/'));
  await waitFor(() => expect(place()).toBe('Paris'));
});

test('test_remembered_device_place_shows_cache_then_follows_device', async () => {
  remember(PARIS, true);
  const cached = forecast({ temp: 5 }, 30 * MIN);
  window.localStorage.setItem('atmos.forecasts.v1', JSON.stringify([{ key: '48.9,2.3,metric', data: cached, airQuality: null }]));
  weatherMock.mockReturnValue(new Promise(() => {}));
  const location = pending<Coords | GeoError>();
  geoMock.mockReturnValue(location.promise);
  render(<Home />);
  // The cached forecast shows at once, clearly marked.
  expect(place()).toBe('Paris');
  expect(screen.getByText('5°')).toBeTruthy();
  expect(screen.getByText('Updated 30 min ago')).toBeTruthy();
  expect(geoMock).toHaveBeenCalled();
  // A failed fix keeps the remembered place.
  await act(async () => location.resolve({ error: 'timeout' }));
  expect(place()).toBe('Paris');
  expect(window.location.pathname).toBe('/');
});

test('test_remembered_device_place_moves_with_the_device', async () => {
  remember(PARIS, true);
  geoMock.mockResolvedValue({ lat: 51.5072, lon: -0.1276 });
  reverseMock.mockResolvedValue('London');
  render(<Home />);
  await waitFor(() => expect(place()).toBe('London'));
  await waitFor(() => expect(weatherMock).toHaveBeenLastCalledWith(51.5, -0.1, 'metric', expect.any(AbortSignal)));
});

test('test_searched_place_does_not_ask_for_location', async () => {
  remember(LYON, false);
  render(<Home />);
  expect(place()).toBe('Lyon');
  await screen.findByText('21°');
  expect(geoMock).not.toHaveBeenCalled();
});

test('test_saved_places_are_listed_selectable_and_removable', async () => {
  remember(PARIS, false);
  window.localStorage.setItem('atmos.places', JSON.stringify([PARIS, LYON]));
  render(<Home />);
  fireEvent.click(screen.getByRole('button', { name: 'Search places' }));
  expect(window.location.pathname).toBe('/search');
  const sheet = screen.getByRole('dialog');
  const saved = within(sheet).getByRole('list', { name: 'Saved places' });
  expect(within(saved).getAllByRole('listitem')).toHaveLength(2);
  fireEvent.click(within(saved).getByRole('button', { name: 'Remove Paris' }));
  expect(within(saved).getAllByRole('listitem')).toHaveLength(1);
  expect(window.localStorage.getItem('atmos.places')).not.toMatch(/Paris/);
  fireEvent.click(within(saved).getByRole('button', { name: /^Lyon/ }));
  await waitFor(() => expect(place()).toBe('Lyon'));
});

test('test_settings_persist_and_back_button_returns_home', async () => {
  remember(LYON, false);
  render(<Home />);
  await screen.findByText('21°');
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  expect(window.location.pathname).toBe('/settings');
  fireEvent.click(screen.getByRole('radio', { name: /^Imperial/ }));
  expect(loadSettings().units).toBe('imperial');
  await waitFor(() => expect(weatherMock).toHaveBeenLastCalledWith(45.8, 4.8, 'imperial', expect.any(AbortSignal)));
  fireEvent.click(screen.getByRole('radio', { name: /^High/ }));
  expect(loadSettings().motion).toBe('high');
  await act(async () => {
    window.history.back();
    await new Promise((done) => setTimeout(done, 50));
  });
  await waitFor(() => expect(window.location.pathname).toBe('/'));
  expect(place()).toBe('Lyon');
  // Keyboard and screen reader users land back where they left.
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Settings' }));
});

test('pause_button_and_settings_share_one_saved_setting', async () => {
  remember(LYON, false);
  render(<Home />);
  await screen.findByText('21°');
  const button = screen.getByRole('button', { name: 'Pause animations' });
  expect(button.getAttribute('aria-pressed')).toBe('false');
  fireEvent.click(button);
  // One fixed name; the pressed state alone says it is paused.
  expect(screen.queryByRole('button', { name: /Play animations/ })).toBeNull();
  expect(screen.getByRole('button', { name: 'Pause animations' }).getAttribute('aria-pressed')).toBe('true');
  expect(loadSettings().paused).toBe(true);
  expect(document.documentElement.dataset.paused).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: 'Settings' }));
  const box = screen.getByRole('checkbox', { name: /^Pause animations/ });
  expect((box as HTMLInputElement).checked).toBe(true);
  fireEvent.click(box);
  expect(loadSettings().paused).toBe(false);
  await act(async () => {
    window.history.back();
    await new Promise((done) => setTimeout(done, 50));
  });
  expect(screen.getByRole('button', { name: 'Pause animations' }).getAttribute('aria-pressed')).toBe('false');
  expect(document.documentElement.dataset.paused).toBe('false');
});

test('test_late_location_does_not_override_a_chosen_city', async () => {
  const location = pending<Coords | GeoError>();
  geoMock.mockReturnValue(location.promise);
  render(<Home />);
  fireEvent.click(screen.getByRole('button', { name: 'Search places' }));
  fireEvent.change(screen.getByLabelText('Search for a city'), { target: { value: 'Lyon' } });
  fireEvent.click(await screen.findByRole('button', { name: /^Lyon/ }));
  await waitFor(() => expect(place()).toBe('Lyon'));
  await act(async () => location.resolve(EIFFEL));
  await act(async () => new Promise((done) => setTimeout(done, 20)));
  expect(place()).toBe('Lyon');
  expect(reverseMock).not.toHaveBeenCalled();
  expect(JSON.parse(window.localStorage.getItem('atmos.last')!)).toMatchObject({ place: { name: 'Lyon' }, device: false });
});

test('test_choosing_a_place_clears_the_location_message', async () => {
  geoMock.mockResolvedValue({ error: 'denied' });
  render(<Home />);
  await waitFor(() => expect(window.location.pathname).toBe('/search'));
  // The address changes before React renders the sheet.
  await screen.findByRole('dialog', { name: 'Search places' });
  expect(within(screen.getByRole('dialog')).getByText(/Location is off/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText('Search for a city'), { target: { value: 'Lyon' } });
  fireEvent.click(await screen.findByRole('button', { name: /^Lyon/ }));
  await waitFor(() => expect(place()).toBe('Lyon'));
  fireEvent.click(screen.getByRole('button', { name: 'Search places' }));
  expect(screen.queryByText(/Location is off/)).toBeNull();
});

test('test_scene_is_outside_the_dashboard', async () => {
  // A stacking context around the fixed scene would let it paint over tiles or the footer.
  remember(LYON, false);
  render(<Home />);
  await screen.findByText('21°');
  expect(screen.getByRole('main').querySelector('[data-tile="hourly"]')).not.toBeNull();
  expect(screen.getByTestId('scene').closest('main, [data-tile]')).toBeNull();
});

test('test_phone_swipes_pages_with_one_attribution', async () => {
  remember(LYON, false);
  const width = window.innerWidth;
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
  try {
    render(<Home />);
    await screen.findByText('21°');
    expect(screen.getByRole('main').getAttribute('data-layout')).toBe('pages');
    expect(within(screen.getByRole('navigation', { name: 'Pages' })).getAllByRole('button', { name: /^Page / })).toHaveLength(4);
    // One footer serves every page.
    expect(screen.getAllByRole('link', { name: 'Weather data by Open-Meteo.com' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Credits and privacy' })).toHaveLength(1);
  } finally {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width });
  }
});

test('test_unknown_path_shows_home', () => {
  remember(LYON, false);
  window.history.replaceState(null, '', '/nowhere');
  render(<Home />);
  expect(window.location.pathname).toBe('/');
  expect(place()).toBe('Lyon');
});

test('test_error_state_offers_retry', async () => {
  remember(LYON, false);
  weatherMock.mockRejectedValue(new ApiError(0, null));
  render(<Home />);
  const retry = await screen.findByRole('button', { name: 'Try again' });
  weatherMock.mockResolvedValue(forecast());
  fireEvent.click(retry);
  await screen.findByText('21°');
});

test('test_scene_gets_today_twilight_and_day_from_the_forecast', async () => {
  remember(LYON, false);
  weatherMock.mockResolvedValue(forecast({ condition: 'snow', is_day: null }));
  render(<Home />);
  await within(hero()).findByText('Snow');
  const scene = screen.getByTestId('scene');
  expect(scene.dataset.condition).toBe('snow');
  // Sunrise was 10 minutes ago in this forecast, so it is day, at dawn.
  expect(scene.dataset.day).toBe('true');
  expect(scene.dataset.twilight).toBe('dawn');
});
