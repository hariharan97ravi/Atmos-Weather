/**
 * A home-made test clip: a 1 s WebM recorded from a canvas in the test browser, and a PNG poster, served at
 * /art/ through request routing with byte ranges, as a real host serves video. No outside file is used.
 */
import { Buffer } from 'node:buffer';
import type { BrowserContext, Page, Route } from '@playwright/test';

/** Browser channel for every e2e launch: the installed Edge locally, Playwright's own Chromium when CI is set. */
export const CHANNEL = process.env.CI ? undefined : 'msedge';

export const CLIP = { poster: '/art/test-poster.png', mp4: '/art/test-clip.mp4', webm: '/art/test-clip.webm' };

export interface Clip {
  webm: number[];
  poster: number[];
}

/** Records the clip on a blank page of the app's origin. */
export async function recordClip(page: Page): Promise<Clip> {
  await page.goto('/manifest.webmanifest');
  return recordOnce(page);
}

function recordOnce(page: Page): Promise<Clip> {
  return page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 120;
    canvas.height = 160;
    const ctx = canvas.getContext('2d')!;
    const draw = (t: number) => {
      ctx.fillStyle = `hsl(${(t / 4) % 360} 70% 55%)`;
      ctx.fillRect(0, 0, 120, 160);
      ctx.fillStyle = '#fff';
      ctx.beginPath();
      ctx.arc(60, 80 + 30 * Math.sin(t / 150), 20, 0, 2 * Math.PI);
      ctx.fill();
    };
    draw(0);
    const posterBlob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
    const recorder = new MediaRecorder(canvas.captureStream(30), { mimeType: 'video/webm' });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (event) => chunks.push(event.data);
    const stopped = new Promise((resolve) => (recorder.onstop = resolve));
    document.body.append(canvas);
    recorder.start(100);
    // Timers rather than animation frames, which a background test page may not get.
    const start = performance.now();
    await new Promise<void>((resolve) => {
      const timer = setInterval(() => {
        const t = performance.now() - start;
        draw(t);
        if (t >= 1000) {
          clearInterval(timer);
          resolve();
        }
      }, 33);
    });
    recorder.stop();
    await stopped;
    const bytes = async (blob: Blob) => [...new Uint8Array(await blob.arrayBuffer())];
    return { webm: await bytes(new Blob(chunks, { type: 'video/webm' })), poster: await bytes(posterBlob) };
  });
}

export interface ArtCalls {
  /** The Range header of each video request, or null for a whole-file request. */
  video: (string | null)[];
}

function serve(route: Route, body: Uint8Array, contentType: string) {
  const range = /^bytes=(\d*)-(\d*)$/.exec(route.request().headers()['range'] ?? '');
  const headers = { 'accept-ranges': 'bytes', 'cache-control': 'no-cache' };
  if (!range) return route.fulfill({ status: 200, contentType, headers, body: Buffer.from(body) });
  const size = body.length;
  const start = range[1] ? Number(range[1]) : size - Number(range[2]);
  const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
  return route.fulfill({
    status: 206,
    contentType,
    headers: { ...headers, 'content-range': `bytes ${start}-${end}/${size}` },
    body: Buffer.from(body.slice(start, end + 1)),
  });
}

/** Routes /art/ to the clip, and has the e2e build's manifest pick it up for every mood. */
export async function serveClip(context: BrowserContext, clip: Clip): Promise<ArtCalls> {
  const calls: ArtCalls = { video: [] };
  const webm = new Uint8Array(clip.webm);
  const poster = new Uint8Array(clip.poster);
  await context.route('**/art/**', (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path === CLIP.webm) {
      calls.video.push(route.request().headers()['range'] ?? null);
      return serve(route, webm, 'video/webm');
    }
    if (path === CLIP.poster) return serve(route, poster, 'image/png');
    return route.fulfill({ status: 404, body: 'not found' });
  });
  await context.addInitScript((art) => {
    const moods = ['sunny_play', 'rain_splash', 'window_sad', 'night_sleep', 'idle'];
    Object.assign(window, { __atmosArt: Object.fromEntries(moods.map((mood) => [mood, art])) });
  }, CLIP);
  return calls;
}
