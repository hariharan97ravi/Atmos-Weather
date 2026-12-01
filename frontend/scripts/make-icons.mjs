// Renders public/icon.svg into the PNG app icons with a headless browser: `node scripts/make-icons.mjs`.
// Run it again after changing the SVG, and commit the PNGs.
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const svg = await readFile(new URL('../public/icon.svg', import.meta.url), 'utf8');
const icons = [
  // `round` is for "any" icons; maskable and Apple icons are full squares that the system masks.
  { file: 'icon-192.png', size: 192, round: true },
  { file: 'icon-512.png', size: 512, round: true },
  { file: 'icon-maskable-512.png', size: 512, round: false },
  { file: 'apple-touch-icon.png', size: 180, round: false },
];

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? 'msedge' });
try {
  const page = await browser.newPage();
  for (const { file, size, round } of icons) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(
      `<style>html,body{margin:0;background:transparent}div{width:${size}px;height:${size}px;overflow:hidden;` +
        `border-radius:${round ? size * 0.22 : 0}px}svg{display:block;width:100%;height:100%}</style><div>${svg}</div>`,
    );
    await page.locator('div').screenshot({ path: fileURLToPath(new URL(`../public/${file}`, import.meta.url)), omitBackground: true });
  }
} finally {
  await browser.close();
}
