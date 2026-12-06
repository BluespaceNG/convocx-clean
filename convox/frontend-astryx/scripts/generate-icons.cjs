// CON-853 — regenerate all frontend icons from the approved chat-bubble.svg.
// Fixes the stale favicon on production. Uses sharp (SVG -> PNG, contain-fit
// with transparent background). Maskable icons pad the mark to the safe zone.
const sharp = require('sharp');
const fs = require('fs');
const path = require('path');

const SVG = fs.readFileSync(path.join(__dirname, '..', 'public', 'chat-bubble.svg'));
const OUT = path.join(__dirname, '..', 'public', 'icons');
fs.mkdirSync(OUT, { recursive: true });

async function render(size, file, padRatio = 0) {
  // padRatio: fraction of the canvas kept empty around the mark (safe zone).
  const markSize = Math.max(2, Math.round(size * (1 - 2 * padRatio)));
  const mark = await sharp(SVG)
    .resize(markSize, markSize, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();
  const canvas = await sharp({
    create: { width: size, height: size, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } },
  })
    .png()
    .toBuffer();
  await sharp(canvas)
    .composite([{ input: mark, gravity: 'centre' }])
    .png()
    .toFile(path.join(OUT, file));
  console.log(`  ✓ ${file} (${size}x${size})`);
}

(async () => {
  await render(32, 'favicon-32.png');
  await render(64, 'icon-64.png');
  await render(192, 'icon-192.png');
  await render(512, 'icon-512.png');
  // Maskable: mark occupies the central ~80% safe zone.
  await render(192, 'icon-192-maskable.png', 0.1);
  await render(512, 'icon-512-maskable.png', 0.1);
  console.log('done');
})().catch((e) => { console.error(e); process.exit(1); });