// Writes the app icons into public/icons/ from the logo «Encuentro» (spec, «Interfaz»): an SVG and
// PNGs of 192 and 512 px, plain and maskable (logo inside the 80 % safe zone), on the dark ground.
// Also public/social.png, the picture for link previews.
// Run by hand when the logo changes: `node scripts/icons.mjs`. Renders with Playwright's Firefox.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { firefox } from '@playwright/test';

const GROUND = '#121417';
const LINE = '#e6e8eb';
const ACCENT = '#5ac8d8';

/** `scale`: share of the square the logo's circles take. */
const svg = (scale) => {
  const s = scale;
  const t = (50 * (1 - s)).toFixed(2);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">
  <rect width="100" height="100" fill="${GROUND}"/>
  <g transform="translate(${t} ${t}) scale(${s})" fill="none">
    <circle cx="36" cy="50" r="28" stroke="${LINE}" stroke-width="7"/>
    <circle cx="64" cy="50" r="28" stroke="${LINE}" stroke-width="7"/>
    <path d="M50 25.7 A28 28 0 0 1 50 74.3 A28 28 0 0 1 50 25.7 Z" fill="${ACCENT}"/>
  </g>
</svg>
`;
};

const ICONS = [
  { name: 'icon', scale: 0.9 },
  // The circles span 64 of 100 units; at 0.62 they stay inside the central 80 %.
  { name: 'maskable', scale: 0.62 },
];

await mkdir('public/icons', { recursive: true });
const browser = await firefox.launch();
const page = await browser.newPage();
for (const { name, scale } of ICONS) {
  const source = svg(scale);
  await writeFile(`public/icons/${name}.svg`, source);
  for (const size of [192, 512]) {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${source}`);
    await page.screenshot({ path: `public/icons/${name}-${size}.png`, clip: { x: 0, y: 0, width: size, height: size } });
  }
}
// The picture other sites show when they link here: logo, name and what it is, in the app's font.
const font = (await readFile('node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2')).toString('base64');
await page.setViewportSize({ width: 1200, height: 630 });
await page.setContent(`<style>
  @font-face { font-family: Inter; src: url(data:font/woff2;base64,${font}); font-weight: 100 900 }
  body { margin: 0; height: 630px; background: ${GROUND}; color: ${LINE}; font-family: Inter; display: flex; flex-direction: column; align-items: center; justify-content: center }
  svg { width: 260px; height: 260px } h1 { font-size: 84px; font-weight: 650; margin: 0 0 20px } p { font-size: 34px; margin: 0; color: #a9b0b8 }
</style>${svg(0.9)}<h1>compositio</h1><p>Prepare audio and video for live shows, in the browser</p>`);
await page.evaluate(() => document.fonts.load('40px Inter').then(() => document.fonts.ready));
await page.screenshot({ path: 'public/social.png' });
await browser.close();
