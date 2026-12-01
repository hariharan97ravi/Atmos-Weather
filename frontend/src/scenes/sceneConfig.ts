/** What each weather scene looks like. Data only, so it can be tested without a screen. */
import type { Condition } from '../lib/api';
import type { Tier } from '../lib/tier';

export type ParticleCount = Record<Tier, number>;

export type ParticleSpec = { count: ParticleCount } & (
  | { kind: 'stars' | 'rays' | 'snow' | 'wind' | 'embers' }
  /** Speed and length in CSS pixels (per second); slant is sideways travel per unit of fall. */
  | { kind: 'rain'; speed: number; length: number; slant: number }
);

/** `depth` is how far the layer travels with parallax, in pixels. */
export type LayerSpec = { depth: number } & (
  | { kind: 'sun' | 'moon' | 'haze' | 'lightning' }
  /** `color` is "r g b"; `seconds` is one trip across the screen. */
  | { kind: 'clouds'; color: string; count: number; seconds: number; opacity: number }
  | { kind: 'fog'; color: string }
  | { kind: 'ridges'; color: string }
);

export interface GradientStop {
  /** #rrggbb */
  color: string;
  /** Percent from the top. */
  at: number;
}

export interface SceneSpec {
  id: `${Condition}-${'day' | 'night'}`;
  /** `light` is a bright daytime sky, where text on top needs the most help. */
  sky: 'light' | 'dark';
  gradient: GradientStop[];
  /** Opacity of the navy veil over the whole scene that keeps white text readable. */
  scrim: number;
  /** Back to front. */
  layers: LayerSpec[];
  particle: ParticleSpec | null;
}

// Every colour here is dark enough for white text on it (enforced by a test).
export const TWILIGHT_TINTS = { dawn: '#9c4a66', dusk: '#96402a' } as const;
export type Twilight = keyof typeof TWILIGHT_TINTS;

const TWILIGHT_MS = 40 * 60 * 1000;

/** Whether `now` is within 40 minutes of sunrise or sunset; the nearer one wins. */
export function twilightPhase(now: Date, sunrise: Date | null, sunset: Date | null): Twilight | null {
  // An invalid or missing date gives NaN, which fails the comparison.
  const away = (event: Date | null) => Math.abs(now.getTime() - (event?.getTime() ?? NaN));
  const dawn = away(sunrise);
  const dusk = away(sunset);
  if (dawn <= TWILIGHT_MS && !(dusk <= TWILIGHT_MS && dusk < dawn)) return 'dawn';
  return dusk <= TWILIGHT_MS ? 'dusk' : null;
}

const count = (high: number, medium: number): ParticleCount => ({ high, medium, low: 0 });

const rays = (high: number, medium: number): ParticleSpec => ({ kind: 'rays', count: count(high, medium) });
const stars = (high: number, medium: number): ParticleSpec => ({ kind: 'stars', count: count(high, medium) });
const snow: ParticleSpec = { kind: 'snow', count: count(190, 90) };
const wind: ParticleSpec = { kind: 'wind', count: count(46, 24) };
const embers: ParticleSpec = { kind: 'embers', count: count(54, 26) };
const rain = (high: number, medium: number, speed: number, length: number, slant: number): ParticleSpec => ({
  kind: 'rain',
  count: count(high, medium),
  speed,
  length,
  slant,
});
const drizzle = rain(150, 75, 380, 7, 0.06);
const steadyRain = rain(240, 120, 850, 17, 0.14);
const heavyRain = rain(460, 220, 1200, 26, 0.22);
const stormRain = rain(360, 180, 1050, 22, 0.3);

const sun: LayerSpec = { kind: 'sun', depth: 6 };
const moon: LayerSpec = { kind: 'moon', depth: 6 };
const haze: LayerSpec = { kind: 'haze', depth: 10 };
const lightning: LayerSpec = { kind: 'lightning', depth: 0 };
const clouds = (color: string, amount: number, opacity: number, seconds = 150): LayerSpec => ({
  kind: 'clouds',
  depth: 16,
  color,
  count: amount,
  opacity,
  seconds,
});
const fog = (color: string): LayerSpec => ({ kind: 'fog', depth: 20, color });
const ridges = (color = '4 14 32'): LayerSpec => ({ kind: 'ridges', depth: 26, color });

type Look = [sky: SceneSpec['sky'], colors: [string, string, string], layers: LayerSpec[], particle: ParticleSpec | null];

const LOOKS: Record<Condition, { day: Look; night: Look }> = {
  clear: {
    day: ['light', ['#12498a', '#2269ad', '#4283b4'], [sun, ridges()], rays(12, 7)],
    night: ['dark', ['#040819', '#0e1a40', '#2a3568'], [moon, ridges()], stars(180, 90)],
  },
  partly_cloudy: {
    day: ['light', ['#1c5088', '#3b73a3', '#5f87a1'], [sun, clouds('232 240 248', 4, 0.5), ridges()], rays(8, 5)],
    night: ['dark', ['#080f26', '#192544', '#344063'], [moon, clouds('120 136 172', 4, 0.4), ridges()], stars(100, 50)],
  },
  cloudy: {
    day: ['light', ['#3d5265', '#587081', '#72848d'], [clouds('205 216 224', 8, 0.5, 170), ridges()], null],
    night: ['dark', ['#10161f', '#212b37', '#374250'], [clouds('104 118 138', 8, 0.35, 170), ridges()], null],
  },
  fog: {
    day: ['light', ['#56616c', '#6f787f', '#7f8587'], [ridges('34 44 54'), fog('206 213 216')], null],
    night: ['dark', ['#181d23', '#2d333a', '#464c52'], [moon, ridges(), fog('128 140 154')], null],
  },
  drizzle: {
    day: ['light', ['#38536a', '#507181', '#66808a'], [clouds('186 202 212', 6, 0.42), ridges()], drizzle],
    night: ['dark', ['#0d1925', '#1d303e', '#324552'], [clouds('86 106 124', 6, 0.38), ridges()], drizzle],
  },
  rain: {
    day: ['dark', ['#253850', '#3b5269', '#52697a'], [clouds('150 170 188', 7, 0.4, 120), ridges()], steadyRain],
    night: ['dark', ['#091019', '#152335', '#263749'], [clouds('64 82 104', 7, 0.45, 120), ridges()], steadyRain],
  },
  heavy_rain: {
    day: ['dark', ['#17212d', '#2a3a49', '#3f505d'], [clouds('112 130 146', 9, 0.45, 90), fog('120 140 156'), ridges()], heavyRain],
    night: ['dark', ['#04080e', '#0d1621', '#1b2833'], [clouds('48 62 80', 9, 0.5, 90), fog('52 68 84'), ridges()], heavyRain],
  },
  thunderstorm: {
    day: ['dark', ['#1c1d37', '#353351', '#4d4b63'], [lightning, clouds('118 116 148', 9, 0.45, 80), ridges()], stormRain],
    night: ['dark', ['#06050e', '#151229', '#2a2541'], [lightning, clouds('66 58 96', 9, 0.45, 80), ridges()], stormRain],
  },
  snow: {
    day: ['light', ['#466079', '#647d96', '#7b8b9f'], [clouds('228 236 246', 5, 0.45), ridges('214 228 244')], snow],
    night: ['dark', ['#111a31', '#26335a', '#48557a'], [moon, clouds('132 148 188', 4, 0.3), ridges('150 172 214')], snow],
  },
  wind: {
    day: ['light', ['#14566c', '#297884', '#4a8987'], [clouds('222 240 238', 5, 0.42, 38), ridges()], wind],
    night: ['dark', ['#07181f', '#11313f', '#244b56'], [moon, clouds('90 132 142', 5, 0.38, 38), ridges()], wind],
  },
  extreme_heat: {
    day: ['light', ['#732a1d', '#a8481c', '#b56d27'], [sun, haze, ridges('48 12 8')], embers],
    night: ['dark', ['#1d0c1c', '#44172a', '#76301f'], [moon, haze, ridges('20 4 10')], embers],
  },
};

function build(condition: Condition, time: 'day' | 'night'): SceneSpec {
  const [sky, [top, middle, bottom], layers, particle] = LOOKS[condition][time];
  return {
    id: `${condition}-${time}`,
    sky,
    gradient: [
      { color: top, at: 0 },
      { color: middle, at: 55 },
      { color: bottom, at: 100 },
    ],
    scrim: sky === 'light' ? 0.18 : 0.08,
    layers,
    particle,
  };
}

// Built once, so each scene is the same object every time and memoized layers can skip work.
const SCENES = new Map(
  (Object.keys(LOOKS) as Condition[]).map((c) => [c, { day: build(c, 'day'), night: build(c, 'night') }]),
);

export function sceneFor(condition: Condition, isDay: boolean): SceneSpec {
  // A newer server may send a condition this build does not know.
  return (SCENES.get(condition) ?? SCENES.get('cloudy')!)[isDay ? 'day' : 'night'];
}
