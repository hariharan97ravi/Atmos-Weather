/** The hourly temperature curve: one point per hour, drawn as smooth runs that break where a reading is missing. */
import { num } from './format';

export interface CurvePoint {
  x: number;
  y: number;
}

const MARGIN = 8;
const tidy = (value: number) => Math.round(value * 10) / 10;

/** x is the middle of each hour's column; the warmest hour sits 8 px from the top, the coldest 8 px from the bottom. */
export function curvePoints(temps: (number | null)[], height: number, step: number): (CurvePoint | null)[] {
  const h = Math.max(0, num(height) ?? 0);
  const w = Math.max(0, num(step) ?? 0);
  const values = temps.map(num);
  const known = values.filter((t) => t !== null);
  const high = Math.max(...known);
  const span = high - Math.min(...known);
  const margin = Math.min(MARGIN, h / 2);
  return values.map((t, i) =>
    t === null
      ? null
      : { x: tidy(w * i + w / 2), y: tidy(span > 0 ? margin + ((high - t) / span) * (h - 2 * margin) : h / 2) },
  );
}

/**
 * Each run of two or more neighbouring points becomes one smooth line; the bends never overshoot a reading.
 * With a floor, each run is closed down to it, for the shading under the line.
 */
export function curvePath(points: (CurvePoint | null)[], floor?: number): string {
  let path = '';
  let start = 0;
  for (const [i, p] of points.entries()) {
    const before = points[i - 1];
    if (!p) continue;
    if (before) {
      const mid = tidy((before.x + p.x) / 2);
      path += `C${mid} ${before.y} ${mid} ${p.y} ${p.x} ${p.y}`;
      const base = num(floor);
      if (!points[i + 1] && base !== null) path += `L${p.x} ${tidy(base)}L${start} ${tidy(base)}Z`;
    } else if (points[i + 1]) {
      path += `M${p.x} ${p.y}`;
      start = p.x;
    }
  }
  return path;
}
