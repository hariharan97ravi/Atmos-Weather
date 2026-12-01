/** City search, shown as a modal sheet. */
import { useEffect, useId, useRef, useState } from 'react';
import { ApiError, searchPlaces, type PlaceResult } from '../lib/api';
import type { Place } from '../lib/storage';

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
}

function failureMessage(error: unknown): string {
  if (error instanceof ApiError && (error.status === 429 || error.status === 503)) {
    const wait = error.retryAfter === null ? 'shortly' : `in ${Math.ceil(error.retryAfter)} seconds`;
    return `Search is busy. Try again ${wait}.`;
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

export function SearchSheet({ onSelect, onClose }: Props) {
  const [text, setText] = useState('');
  const [latest, setLatest] = useState<Outcome | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const inputId = useId();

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
      <h2 id={titleId}>Search places</h2>
      <button type="button" onClick={onClose}>
        Close
      </button>
      <label htmlFor={inputId}>Search for a city</label>
      <input
        ref={inputRef}
        id={inputId}
        type="search"
        autoComplete="off"
        maxLength={MAX_QUERY}
        value={text}
        onChange={(event) => setText(event.target.value.slice(0, MAX_QUERY))}
      />
      <p role="status">{statusMessage(query, outcome)}</p>
      <ul>
        {outcome?.results.map((place) => (
          <li key={`${place.lat},${place.lon},${place.name}`}>
            <button type="button" onClick={() => onSelect(place)}>
              {[place.name, place.admin, place.country].filter(Boolean).join(', ')}
            </button>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
