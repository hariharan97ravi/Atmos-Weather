import { useEffect, useRef, useState } from 'react';
import { whileVisible } from '../../lib/motion';
import { usePaused } from '../../lib/paused';
import type { ParticleSpec } from '../sceneConfig';
import { createField, drawField, stepSeconds } from './particles';

const MAX_PIXEL_RATIO = 2;

interface Props {
  spec: ParticleSpec;
  /** Fixed for the life of the component: key it by amount. */
  amount: number;
  /** An inactive canvas keeps its last frame and costs nothing. A paused one shows a still frame. */
  active: boolean;
}

export function ParticleLayer({ spec, amount, active }: Props) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [field] = useState(() => createField(amount));
  const paused = usePaused();
  // Seconds of animation shown so far. Kept across pause and play, so the still frame is the last one drawn.
  const time = useRef(0);

  useEffect(() => {
    const canvas = ref.current;
    if (!active || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    let width = 0;
    let height = 0;
    const resize = () => {
      const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
      width = canvas.clientWidth;
      height = canvas.clientHeight;
      canvas.width = Math.round(width * ratio);
      canvas.height = Math.round(height * ratio);
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      // Resizing clears the canvas, so repaint without waiting for the next frame.
      drawField(ctx, spec, field, width, height, 0, time.current);
    };
    resize();
    // Rotation and folding or unfolding a device both fire this.
    window.addEventListener('resize', resize);
    // Paused: the still frame above stays, and no frames are asked for.
    const stop = paused ? () => {} : whileVisible(() => {
      let last: number | undefined;
      const tick = (now: number) => {
        const dt = stepSeconds(last, now);
        last = now;
        time.current += dt;
        drawField(ctx, spec, field, width, height, dt, time.current);
        frame = requestAnimationFrame(tick);
      };
      let frame = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(frame);
    });
    return () => {
      stop();
      window.removeEventListener('resize', resize);
    };
  }, [active, paused, field, spec]);

  return <canvas ref={ref} className="scene-canvas" />;
}
