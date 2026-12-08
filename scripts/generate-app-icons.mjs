// Reuse the home screen's Sigil artwork for install icons.
// Run with: node scripts/generate-app-icons.mjs
import { readFile, mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const source = await readFile(new URL('../src/components/ui/index.tsx', import.meta.url), 'utf8');
const mark = source.split('<svg width={size}')[1]?.split('</svg>')[0];
if (!mark) throw new Error('Could not find the Sigil SVG');
const contents = mark.slice(mark.indexOf('>') + 1)
  .replaceAll('stopColor', 'stop-color').replaceAll('stopOpacity', 'stop-opacity')
  .replaceAll('fillOpacity', 'fill-opacity').replaceAll('strokeWidth', 'stroke-width')
  .replaceAll('strokeLinejoin', 'stroke-linejoin').replaceAll('strokeLinecap', 'stroke-linecap');
const svg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect width="128" height="128" fill="#0d0a0b"/><g transform="translate(14 10)">${contents}</g></svg>`);
await mkdir(new URL('../public/icons/', import.meta.url), { recursive: true });
for (const size of [192, 512]) {
  await sharp(svg).resize(size, size).png().toFile(fileURLToPath(new URL(`../public/icons/clocktower-${size}.png`, import.meta.url)));
}
await sharp(svg).resize(180, 180).png().toFile(fileURLToPath(new URL('../src/app/apple-icon.png', import.meta.url)));
