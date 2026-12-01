/** What the home screen works out from a forecast. Cached data is only checked structurally, so nothing trusts a type. */
import { dateIn, num, parseTime } from '../cards/format';
import type { CurrentWeather, DayPoint, WeatherResponse } from '../lib/api';
import type { UnitSystem } from '../lib/units';

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Today's entry at the location. A stale cache's first day, or its top-level sun times, may be yesterday's. */
export function todayOf(data: WeatherResponse, now: number): DayPoint | null {
  const today = dateIn(now, data.timezone);
  return (today !== null && data.daily.find((day) => day.date === today)) || null;
}

/** The current hour's chance of rain, else today's. */
export function precipChance(data: WeatherResponse, now: number): number | null {
  const hour = data.hourly.find(({ time }) => {
    const start = parseTime(time).getTime();
    return start <= now && now < start + HOUR;
  });
  return num(hour?.precip_probability) ?? num(todayOf(data, now)?.precip_probability);
}

/** The forecast's own day flag, else whether now falls between today's sunrise and sunset, else day. */
export function isDayNow(current: CurrentWeather, today: DayPoint | null, now: number): boolean {
  if (typeof current.is_day === 'boolean') return current.is_day;
  const rise = parseTime(today?.sunrise).getTime();
  const set = parseTime(today?.sunset).getTime();
  if (!(rise < set) || !Number.isFinite(now)) return true;
  return now >= rise && now < set;
}

/** moodFor() wants Celsius and km/h, whatever units are on screen. */
export function moodInput(current: CurrentWeather, units: UnitSystem) {
  const temp = num(current.temp);
  const wind = num(current.wind_speed);
  if (units === 'metric') return { tempC: temp, windKmh: wind };
  return {
    tempC: temp === null ? null : ((temp - 32) * 5) / 9,
    windKmh: wind === null ? null : wind * 1.609344,
  };
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

/** The note for a forecast that is not fresh. `old` is past a day, or of unknown age. */
export function updatedNote(fetchedAt: string, now: number): { text: string; old: boolean } {
  const age = now - parseTime(fetchedAt).getTime();
  if (Number.isNaN(age)) return { text: 'Showing a saved forecast. It may be out of date.', old: true };
  // A device clock behind the server's would give a negative age.
  if (age < MIN) return { text: 'Updated just now', old: false };
  if (age < HOUR) return { text: `Updated ${Math.floor(age / MIN)} min ago`, old: false };
  if (age < DAY) return { text: `Updated ${plural(Math.floor(age / HOUR), 'hour')} ago`, old: false };
  return { text: `Old forecast from ${plural(Math.floor(age / DAY), 'day')} ago. It may be out of date.`, old: true };
}
