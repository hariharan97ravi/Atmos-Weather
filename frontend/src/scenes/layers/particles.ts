/** The particle simulation and drawing. Positions are shares of the canvas, so a resize keeps the field. */
import type { ParticleSpec } from '../sceneConfig';

const STRIDE = 4; // x, y, z (0 far to 1 near), phase (radians)
const TAU = Math.PI * 2;
const MAX_STEP_S = 0.05;

export interface Field {
  data: Float32Array;
  /** The ray gradient, kept until the canvas size changes. */
  glow?: { w: number; h: number; paint: CanvasGradient };
}

export function createField(amount: number): Field {
  const data = new Float32Array(amount * STRIDE);
  for (let i = 0; i < data.length; i += STRIDE) {
    data.set([Math.random(), Math.random(), Math.random(), Math.random() * TAU], i);
  }
  return { data };
}

/** Seconds since the last frame, capped so a stalled page does not make everything jump. */
export const stepSeconds = (last: number | undefined, now: number) =>
  last === undefined ? 0 : Math.min((now - last) / 1000, MAX_STEP_S);

const wrap = (value: number) => value - Math.floor(value);

/** Moves the field on by `dt` seconds and paints it. `time` (seconds) drives twinkle and sway. */
export function drawField(
  ctx: CanvasRenderingContext2D,
  spec: ParticleSpec,
  field: Field,
  w: number,
  h: number,
  dt: number,
  time: number,
): void {
  ctx.clearRect(0, 0, w, h);
  if (!w || !h) return;
  const { data } = field;
  const n = data.length;
  ctx.globalAlpha = 1;
  ctx.lineCap = 'round';

  switch (spec.kind) {
    case 'rain': {
      for (let i = 0; i < n; i += STRIDE) {
        const fall = spec.speed * (0.6 + 0.4 * data[i + 2]!) * dt;
        data[i] = wrap(data[i]! - (spec.slant * fall) / w);
        data[i + 1] = wrap(data[i + 1]! + fall / h);
      }
      // Two passes, far then near, so each pass is a single stroke.
      for (let near = 0; near < 2; near++) {
        ctx.strokeStyle = near ? 'rgba(214,232,255,0.5)' : 'rgba(190,214,245,0.28)';
        ctx.lineWidth = near ? 1.4 : 0.9;
        const length = spec.length * (near ? 1 : 0.65);
        ctx.beginPath();
        for (let i = 0; i < n; i += STRIDE) {
          if (Number(data[i + 2]! > 0.55) !== near) continue;
          const x = data[i]! * w;
          const y = data[i + 1]! * h;
          ctx.moveTo(x, y);
          ctx.lineTo(x - spec.slant * length, y + length);
        }
        ctx.stroke();
      }
      break;
    }
    case 'snow': {
      for (let i = 0; i < n; i += STRIDE) {
        const z = data[i + 2]!;
        data[i] = wrap(data[i]! + (Math.sin(time * 0.8 + data[i + 3]!) * 14 * dt) / w);
        data[i + 1] = wrap(data[i + 1]! + ((24 + 46 * z) * dt) / h);
      }
      for (let near = 0; near < 2; near++) {
        ctx.fillStyle = near ? 'rgba(255,255,255,0.85)' : 'rgba(235,243,255,0.5)';
        ctx.beginPath();
        for (let i = 0; i < n; i += STRIDE) {
          const z = data[i + 2]!;
          if (Number(z > 0.6) !== near) continue;
          const x = data[i]! * w;
          const y = data[i + 1]! * h;
          const radius = 0.9 + 2.1 * z * z;
          ctx.moveTo(x + radius, y);
          ctx.arc(x, y, radius, 0, TAU);
        }
        ctx.fill();
      }
      break;
    }
    case 'stars': {
      ctx.fillStyle = '#eef3ff';
      for (let i = 0; i < n; i += STRIDE) {
        const z = data[i + 2]!;
        // A slow, shallow twinkle; stars thin out towards the horizon.
        const twinkle = 0.75 + 0.25 * Math.sin(time * (0.5 + z) + data[i + 3]!);
        ctx.globalAlpha = twinkle * (1 - 0.7 * data[i + 1]!);
        ctx.beginPath();
        ctx.arc(data[i]! * w, data[i + 1]! * h * 0.72, 0.4 + 1.2 * z * z * z, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'wind': {
      ctx.strokeStyle = '#e6fffa';
      for (let i = 0; i < n; i += STRIDE) {
        const z = data[i + 2]!;
        const length = 40 + 110 * z;
        // The wrap is wider than the screen, so a streak leaves fully before it comes back.
        const span = w + 2 * length;
        data[i] = wrap(data[i]! + ((260 + 420 * z) * dt) / span);
        const x = data[i]! * span - 2 * length;
        const y = data[i + 1]! * h + Math.sin(time * 1.3 + data[i + 3]!) * 8;
        ctx.globalAlpha = 0.1 + 0.2 * z;
        ctx.lineWidth = 0.8 + z;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.quadraticCurveTo(x + length / 2, y - 6 - 6 * z, x + length, y);
        ctx.stroke();
      }
      break;
    }
    case 'embers': {
      ctx.fillStyle = '#ffd79a';
      for (let i = 0; i < n; i += STRIDE) {
        const z = data[i + 2]!;
        data[i] = wrap(data[i]! + (Math.sin(time + data[i + 3]!) * 9 * dt) / w);
        data[i + 1] = wrap(data[i + 1]! - ((12 + 30 * z) * dt) / h);
        // Born near the ground, gone by the top.
        ctx.globalAlpha = (0.2 + 0.4 * z) * data[i + 1]!;
        ctx.beginPath();
        ctx.arc(data[i]! * w, data[i + 1]! * h, 0.8 + 1.8 * z, 0, TAU);
        ctx.fill();
      }
      break;
    }
    case 'rays': {
      // Fanned around the CSS sun, turning very slowly.
      const x = w * 0.8;
      const y = h * 0.13;
      const reach = Math.hypot(w, h) * 0.85;
      if (field.glow?.w !== w || field.glow.h !== h) {
        const paint = ctx.createRadialGradient(x, y, 0, x, y, reach);
        paint.addColorStop(0, 'rgba(255,240,205,0.2)');
        paint.addColorStop(1, 'rgba(255,240,205,0)');
        field.glow = { w, h, paint };
      }
      ctx.fillStyle = field.glow.paint;
      const rays = n / STRIDE;
      for (let i = 0; i < n; i += STRIDE) {
        const angle = ((i / STRIDE + data[i]! * 0.6) / rays) * TAU + time * 0.018;
        const spread = 0.025 + 0.09 * data[i + 2]!;
        ctx.globalAlpha = 0.55 + 0.35 * Math.sin(time * 0.35 + data[i + 3]!);
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x + Math.cos(angle) * reach, y + Math.sin(angle) * reach);
        ctx.lineTo(x + Math.cos(angle + spread) * reach, y + Math.sin(angle + spread) * reach);
        ctx.closePath();
        ctx.fill();
      }
      break;
    }
  }
}
