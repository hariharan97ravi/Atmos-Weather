/** City search, shown as a modal sheet, with the device location and saved places before anything is typed. */
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, searchPlaces, type PlaceResult } from '../lib/api';
import type { Place } from '../lib/storage';
import './sheet.css';

const DEBOUNCE_MS = 300;
const MIN_QUERY = 2;
const MAX_QUERY = 80;

interface Outcome {
  query: string;
  results: PlaceResult[];
  /** null if the search worked. */
  failure: string | null;
}

interface Props {
  onSelect: (place: Place) => void;
  onClose: () => void;
  saved?: Place[];
  onRemove?: (place: Place) => void;
  /** Shows the "Use my location" button. */
  onUseLocation?: () => void;
  locating?: boolean;
  /** Why the device location is not in use, if it failed. */
  locationMessage?: string | null;
}

function waitWording(seconds: number | null): string {
  // Under a second (or a nonsense value) is "shortly", never "in 0 seconds".
  if (seconds === null || !(seconds >= 1)) return 'shortly';
  const whole = Math.ceil(seconds);
  if (whole < 60) return `in ${whole} ${whole === 1 ? 'second' : 'seconds'}`;
  const minutes = Math.ceil(whole / 60);
  if (minutes < 60) return `in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  return 'later';
}

function failureMessage(error: unknown): string {
  if (error instanceof ApiError && (error.status === 429 || error.status === 503)) {
    return `Search is busy. Try again ${waitWording(error.retryAfter)}.`;
  }
  return 'Search failed. Check your connection and try again.';
}

function statusMessage(query: string, outcome: Outcome | null): string {
  if (query.length < MIN_QUERY) return '';
  if (!outcome) return 'Searching…';
  if (outcome.failure) return outcome.failure;
  const count = outcome.results.length;
  if (count === 0) return 'No places found.';
  return `${count} ${count === 1 ? 'place' : 'places'} found.`;
}

const describe = (place: Place) => [place.admin, place.country].filter(Boolean).join(', ');

function PlaceButton({ place, onSelect }: { place: Place; onSelect: (place: Place) => void }) {
  const detail = describe(place);
  return (
    <button type="button" className="atm-sheet-place" onClick={() => onSelect(place)}>
      <span className="atm-sheet-name">{place.name}</span>
      {/* The comma keeps the accessible name readable: "Paris, Île-de-France, France". */}
      {detail && <span className="atm-sheet-detail">, {detail}</span>}
    </button>
  );
}

export function SearchSheet({ onSelect, onClose, saved = [], onRemove, onUseLocation, locating, locationMessage }: Props) {
  const [text, setText] = useState('');
  const [latest, setLatest] = useState<Outcome | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const inputId = useId();
  const savedId = useId();

  const query = text.trim();
  // An answer to an earlier query is never shown.
  const outcome = query.length >= MIN_QUERY && latest?.query === query ? latest : null;

  useEffect(() => {
    const dialog = dialogRef.current;
    const opener = document.activeElement;
    // showModal() keeps focus inside the sheet; very old browsers only get it opened.
    if (dialog?.showModal) dialog.showModal();
    else dialog?.setAttribute('open', '');
    inputRef.current?.focus();
    return () => {
      dialog?.close?.();
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, []);

  useEffect(() => {
    if (query.length < MIN_QUERY) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchPlaces(query, controller.signal).then(
        (results) => {
          if (!controller.signal.aborted) setLatest({ query, results, failure: null });
        },
        (error: unknown) => {
          if (!controller.signal.aborted) setLatest({ query, results: [], failure: failureMessage(error) });
        },
      );
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query]);

  return (
    <dialog
      ref={dialogRef}
      className="atm-sheet"
      aria-labelledby={titleId}
      // The Android back gesture and other platform ways of dismissing a dialog.
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        onClose();
      }}
    >
      <div className="atm-sheet-head">
        <h2 id={titleId}>Search places</h2>
        <button type="button" className="atm-sheet-close" onClick={onClose}>
          Close
        </button>
      </div>
      <label htmlFor={inputId} className="sr-only">
        Search for a city
      </label>
      <input
        ref={inputRef}
        id={inputId}
        className="atm-sheet-input"
        type="search"
        placeholder="Search for a city"
        autoComplete="off"
        enterKeyHint="search"
        maxLength={MAX_QUERY}
        value={text}
        onChange={(event) => setText(event.target.value.slice(0, MAX_QUERY))}
      />
      <p role="status" className="atm-sheet-status">
        {statusMessage(query, outcome)}
      </p>
      {query.length < MIN_QUERY ? (
        <>
          {onUseLocation && (
            <div className="atm-sheet-location">
              <button type="button" className="atm-sheet-locate" onClick={onUseLocation} disabled={locating}>
                <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M12 2v3M12 19v3M2 12h3M19 12h3M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10Z" />
                </svg>
                {locating ? 'Finding your location…' : 'Use my location'}
              </button>
              {locationMessage && <p className="atm-sheet-note">{locationMessage}</p>}
            </div>
          )}
          {saved.length > 0 && (
            <>
              <h3 id={savedId} className="atm-sheet-subhead">
                Saved places
              </h3>
              <ul aria-labelledby={savedId} className="atm-sheet-list">
                {saved.map((place) => (
                  <li key={`${place.lat},${place.lon}`} className="atm-sheet-row">
                    <PlaceButton place={place} onSelect={onSelect} />
                    {onRemove && (
                      <button
                        type="button"
                        className="atm-sheet-remove"
                        aria-label={`Remove ${place.name}`}
                        onClick={() => onRemove(place)}
                      >
                        <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                          <path d="M6 6l12 12M18 6 6 18" />
                        </svg>
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      ) : (
        <ul className="atm-sheet-list">
          {outcome?.results.map((place, i) => (
            // The index makes keys unique even when the geocoder returns two identical entries.
            <li key={`${i}:${place.lat},${place.lon}`} className="atm-sheet-row">
              <PlaceButton place={place} onSelect={onSelect} />
            </li>
          ))}
        </ul>
      )}
    </dialog>
  );
}
