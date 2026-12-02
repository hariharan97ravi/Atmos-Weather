/** The whole app: the place, its scene and forecast, plus the search sheet and settings on their own addresses. */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AirQualityCard } from '../cards/AirQualityCard';
import { DailyForecast } from '../cards/DailyForecast';
import { FeelsLikeCard } from '../cards/FeelsLikeCard';
import { conditionLabel, parseTime, rounded } from '../cards/format';
import { HourlyForecast } from '../cards/HourlyForecast';
import { HumidityCard } from '../cards/HumidityCard';
import { PrecipitationCard } from '../cards/PrecipitationCard';
import { PressureCard } from '../cards/PressureCard';
import { SunArcCard } from '../cards/SunArcCard';
import { UvCard } from '../cards/UvCard';
import { VisibilityCard } from '../cards/VisibilityCard';
import { WindCard } from '../cards/WindCard';
import { moodFor } from '../characters/moods';
import { ArtPanel } from '../art/ArtPanel';
import { CC_BY_URL, ExternalLink, OPEN_METEO_URL } from '../components/Credits';
import type { WeatherResponse } from '../lib/api';
import { getDeviceLocation, isGeoError, reverseGeocode, type GeoError } from '../lib/geo';
import { useLayout } from '../lib/layout';
import { whileVisible } from '../lib/motion';
import { PausedContext } from '../lib/paused';
import { useRoute } from '../lib/route';
import { useSettings, useTier } from '../lib/settings';
import {
  cellOf,
  forgetPlace,
  loadLastPlace,
  loadPlaces,
  rememberPlace,
  saveLastPlace,
  type LastPlace,
  type Place,
} from '../lib/storage';
import { defaultUnits, roundCoord } from '../lib/units';
import { useWeather, type WeatherStatus } from '../lib/useWeather';
import { SceneCanvas } from '../scenes/SceneCanvas';
import { twilightPhase } from '../scenes/sceneConfig';
import { Dashboard, type TileId } from './Dashboard';
import './home.css';
import { isDayNow, moodInput, precipChance, todayOf, updatedNote } from './homeModel';
import { SearchSheet } from './SearchSheet';
import { Settings } from './Settings';

const LOCATION_MESSAGES: Record<GeoError['error'], string> = {
  denied: 'Location is off for Atmos. Search for a place, or allow location in your browser settings.',
  timeout: 'Finding your location took too long. Try again, or search for a place.',
  unavailable: 'Your location is not available right now. Try again, or search for a place.',
  unsupported: 'This browser cannot share your location. Search for a place instead.',
};

type Located = 'found' | 'failed' | 'cancelled';

/** The time, refreshed every minute while the page is visible. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(
    () =>
      whileVisible(() => {
        setNow(Date.now());
        const timer = setInterval(() => setNow(Date.now()), 60_000);
        return () => clearInterval(timer);
      }),
    [],
  );
  return now;
}

const Icon = ({ d }: { d: string }) => (
  <svg className="atm-chip-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <path d={d} />
  </svg>
);

const SEARCH_ICON = 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14ZM20 20l-4-4';
const SETTINGS_ICON = 'M4 7h10M18 7h2M4 17h2M10 17h10M14 5v4M6 15v4';
const PAUSE_ICON = 'M9 6v12M15 6v12';
const PLAY_ICON = 'M8 5.5v13l10.5-6.5Z';

interface HeroProps {
  place: Place | null;
  data: WeatherResponse | null;
  status: WeatherStatus;
  now: number;
  locating: boolean;
  locationMessage: string | null;
  onRetry: () => void;
  onSearch: () => void;
  onLocate: () => void;
}

function Hero({ place, data, status, now, locating, locationMessage, onRetry, onSearch, onLocate }: HeroProps) {
  const today = data ? todayOf(data, now) : null;
  const note = data && status === 'stale' ? updatedNote(data.fetched_at, now) : null;
  return (
    <section className="atm-hero" aria-labelledby="atm-place">
      {/* A long name ends in an ellipsis after two lines; the title and the heading text keep all of it. */}
      <h1 id="atm-place" className="atm-hero-place" title={place?.name}>
        {place?.name ?? (locating ? 'Finding your location…' : 'Atmos')}
      </h1>
      {data ? (
        <>
          <p className="atm-hero-temp">{rounded(data.current.temp, '°')}</p>
          <div className="atm-hero-summary">
            <p className="atm-hero-condition">{conditionLabel(data.current.condition)}</p>
            <p className="atm-hero-range">
              <span>
                <span aria-hidden="true">H </span>
                <span className="sr-only">High </span>
                {rounded(today?.temp_max, '°')}
              </span>
              <span>
                <span aria-hidden="true">L </span>
                <span className="sr-only">Low </span>
                {rounded(today?.temp_min, '°')}
              </span>
            </p>
          </div>
          {note && (
            <p className="atm-hero-note" data-old={note.old}>
              {note.text}{' '}
              <button type="button" className="atm-link-button" onClick={onRetry}>
                Refresh
              </button>
            </p>
          )}
        </>
      ) : place ? (
        status === 'error' ? (
          <div className="atm-hero-message">
            <p>The forecast could not load. Check your connection and try again.</p>
            <button type="button" className="atm-hero-action" onClick={onRetry}>
              Try again
            </button>
          </div>
        ) : (
          <p className="atm-hero-message" role="status">
            Loading the forecast…
          </p>
        )
      ) : locating ? (
        <p className="atm-hero-message" role="status">
          Allow location to see the weather where you are.
        </p>
      ) : (
        <div className="atm-hero-message">
          <p>{locationMessage ?? 'Choose a place to see its weather.'}</p>
          <div className="atm-hero-actions">
            <button type="button" className="atm-hero-action" onClick={onSearch}>
              Search for a place
            </button>
            <button type="button" className="atm-hero-action is-quiet" onClick={onLocate}>
              Use my location
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

export function Home() {
  const { route, go, close } = useRoute();
  const [settings, updateSettings] = useSettings();
  const { tier, auto: autoTier, reducedMotion } = useTier(settings.motion);
  const autoUnits = defaultUnits(navigator.language);
  const units = settings.units === 'auto' ? autoUnits : settings.units;
  const layout = useLayout();
  const now = useNow();
  const { paused } = settings;

  // The CSS backstop (index.css, scene.css) reads this, so anything a component misses rests too.
  useEffect(() => {
    document.documentElement.dataset.paused = String(paused);
    return () => void delete document.documentElement.dataset.paused;
  }, [paused]);

  const [last, setLast] = useState<LastPlace | null>(loadLastPlace);
  const [saved, setSaved] = useState(loadPlaces);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState<GeoError['error'] | null>(null);
  // Bumped by every new attempt and every manual choice, so a late location fix never overrides either.
  const attempt = useRef(0);
  const firstPlace = useRef(last);

  const place = last?.place ?? null;
  const { data, airQuality, status, refresh } = useWeather(place, units);

  useEffect(() => {
    if (last) saveLastPlace(last);
  }, [last]);

  const locate = useCallback(async (): Promise<Located> => {
    const id = ++attempt.current;
    setLocating(true);
    const result = await getDeviceLocation();
    if (id !== attempt.current) return 'cancelled';
    setLocating(false);
    if (isGeoError(result)) {
      setLocateError(result.error);
      return 'failed';
    }
    setLocateError(null);
    const cell = { lat: roundCoord(result.lat), lon: roundCoord(result.lon) };
    const here = (prev: LastPlace | null): prev is LastPlace => !!prev?.device && cellOf(prev.place) === cellOf(cell);
    // Same cell as before: keep its name instead of flashing "My location".
    setLast((prev) => ({
      device: true,
      place: { name: here(prev) ? prev.place.name : 'My location', admin: null, country: null, ...cell },
    }));
    // The exact device position goes from the browser to BigDataCloud only; it is never stored.
    void reverseGeocode(result).then((name) => {
      if (name && id === attempt.current) {
        setLast((prev) => (here(prev) ? { device: true, place: { ...prev.place, name } } : prev));
      }
    });
    return 'found';
  }, []);

  useEffect(() => {
    const remembered = firstPlace.current;
    // A searched place stays put; a device place follows the device, with its cached forecast shown meanwhile.
    if (remembered && !remembered.device) return;
    let active = true;
    void locate().then((result) => {
      if (active && result === 'failed' && !remembered && window.location.pathname === '/') go('/search');
    });
    return () => {
      active = false;
    };
  }, [locate, go]);

  const select = (chosen: Place) => {
    attempt.current++;
    setLocating(false);
    setLocateError(null);
    rememberPlace(chosen);
    setSaved(loadPlaces());
    setLast({ place: chosen, device: false });
    close();
  };

  const remove = (gone: Place) => {
    forgetPlace(gone);
    setSaved(loadPlaces());
  };

  const followDevice = () => {
    void locate().then((result) => {
      if (result === 'found' && window.location.pathname === '/search') close();
    });
  };

  const locationMessage = locateError ? LOCATION_MESSAGES[locateError] : null;

  // Leaving settings puts focus back on the button that opens it.
  const settingsButton = useRef<HTMLButtonElement>(null);
  const previousRoute = useRef(route);
  useEffect(() => {
    if (previousRoute.current === '/settings' && route === '/') settingsButton.current?.focus();
    previousRoute.current = route;
  }, [route]);

  const [motionSlot, setMotionSlot] = useState<HTMLDivElement | null>(null);
  const [artPanel, setArtPanel] = useState<HTMLDivElement | null>(null);

  if (route === '/settings') {
    return (
      <Settings
        settings={settings}
        onChange={updateSettings}
        autoUnits={autoUnits}
        autoTier={autoTier}
        reducedMotion={reducedMotion}
        onClose={close}
      />
    );
  }

  const today = data ? todayOf(data, now) : null;
  const isDay = data ? isDayNow(data.current, today, now) : true;
  const condition = data?.current.condition ?? 'partly_cloudy';
  const twilight = today ? twilightPhase(new Date(now), parseTime(today.sunrise), parseTime(today.sunset)) : null;
  const { tempC, windKmh } = data ? moodInput(data.current, units) : { tempC: null, windKmh: null };

  const art = (
    <ArtPanel
      ref={setArtPanel}
      mood={data ? moodFor(condition, isDay, tempC, windKmh) : null}
      condition={condition}
      isDay={isDay}
      tier={tier}
      toolbar={
        <header className="atm-toolbar">
          <button type="button" className="atm-chip" aria-label="Search places" onClick={() => go('/search')}>
            <Icon d={SEARCH_ICON} />
            <span aria-hidden="true">Search</span>
          </button>
          <div className="atm-toolbar-end">
            {/* The scene's "Allow motion" button lands here, in the page flow, so it covers nothing. */}
            <div ref={setMotionSlot} className="atm-motion-slot" />
            <button
              type="button"
              className="atm-chip is-round"
              // One fixed name: "pressed" alone says paused. Only the icon turns into play.
              aria-label="Pause animations"
              aria-pressed={paused}
              onClick={() => updateSettings({ paused: !paused })}
            >
              <Icon d={paused ? PLAY_ICON : PAUSE_ICON} />
            </button>
            <button
              ref={settingsButton}
              type="button"
              className="atm-chip is-round"
              aria-label="Settings"
              onClick={() => go('/settings')}
            >
              <Icon d={SETTINGS_ICON} />
            </button>
          </div>
        </header>
      }
      header={
        <Hero
          place={place}
          data={data}
          status={status}
          now={now}
          locating={locating}
          locationMessage={locationMessage}
          onRetry={refresh}
          onSearch={() => go('/search')}
          onLocate={followDevice}
        />
      }
    />
  );

  const current = data?.current;
  // Every reading tile waits for the forecast; the art tile always shows.
  const tiles: Record<TileId, ReactNode> = {
    art,
    hourly: data && <HourlyForecast hours={data.hourly} timeZone={data.timezone} now={now} tier={tier} />,
    daily: data && <DailyForecast days={data.daily} timeZone={data.timezone} now={now} units={units} tier={tier} />,
    uv: current && <UvCard value={current.uv_index} tier={tier} />,
    wind: current && (
      <WindCard value={current.wind_speed} gust={current.wind_gust} direction={current.wind_dir} units={units} tier={tier} />
    ),
    humidity: current && <HumidityCard value={current.humidity} dewPoint={current.dew_point} tier={tier} />,
    air: data && <AirQualityCard value={airQuality?.aqi ?? null} pollutant={airQuality?.main_pollutant ?? null} tier={tier} />,
    sun: data && (
      <SunArcCard value={now} sunrise={today?.sunrise ?? null} sunset={today?.sunset ?? null} timeZone={data.timezone} tier={tier} />
    ),
    rainFeels: data && current && (
      <>
        <PrecipitationCard value={current.precip} chance={precipChance(data, now)} units={units} tier={tier} />
        <FeelsLikeCard value={current.feels_like} actual={current.temp} units={units} tier={tier} />
      </>
    ),
    visPressure: current && (
      <>
        <VisibilityCard value={current.visibility} units={units} tier={tier} />
        <PressureCard value={current.pressure} tier={tier} />
      </>
    ),
  };

  return (
    <PausedContext value={paused}>
      {/* Outside the dashboard: a stacking context there would let the fixed scene paint over tiles or the footer. */}
      <SceneCanvas
        condition={condition} isDay={isDay} tier={tier} twilight={twilight} motionSlot={motionSlot}
        parallaxTarget={artPanel}
      />
      <Dashboard
        layout={layout}
        tiles={tiles}
        footer={
          <footer className="atm-footer">
            <p>
              <ExternalLink href={OPEN_METEO_URL}>Weather data by Open-Meteo.com</ExternalLink> under{' '}
              <ExternalLink href={CC_BY_URL}>CC BY 4.0</ExternalLink>
            </p>
            <button type="button" className="atm-link-button" onClick={() => go('/settings')}>
              Credits and privacy
            </button>
          </footer>
        }
      />
      {route === '/search' && (
        <SearchSheet
          onSelect={select}
          onClose={close}
          saved={saved}
          onRemove={remove}
          onUseLocation={followDevice}
          locating={locating}
          locationMessage={locationMessage}
        />
      )}
    </PausedContext>
  );
}
