/**
 * Turns the pictures in art-inbox/ into the game's art:
 *
 *   sticker packs      apps/web/src/art/stickers/packs/<id>.webp   256x256, background cut out
 *   Cat Parade strip   apps/web/src/art/celebrations/catParade/parade.webp
 *
 * Run it from e2e/ after dropping new pictures in art-inbox/ (git-ignored):
 *
 *   node import-art.mjs [name ...]      (no names: every picture it knows)
 *
 * The pictures arrive on a flat pink background with a white die-cut border. The background is
 * found by flood fill from the edges (nothing inside the white border is reached), and the soft
 * edge between white and pink becomes partial transparency, so no pink fringe is left.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

/* global document, Image */

const here = path.dirname(fileURLToPath(import.meta.url));
const inbox = path.join(here, '../art-inbox');
const art = path.join(here, '../apps/web/src/art');

const STICKERS = [
  'cackle',
  'mischief',
  'ribbit',
  'foresaw',
  'moonMood',
  'broom',
  'soClose',
  'yourTurn',
  'gasp',
  'cocoa',
  'tangled',
  'snowCat',
];

/** Where each picture goes, and how it is fitted. */
const JOBS = {
  ...Object.fromEntries(
    STICKERS.map((id) => [
      id,
      { out: `stickers/packs/${id}.webp`, fit: { box: [256, 256], margin: 6 } },
    ]),
  ),
  catParade: { out: 'celebrations/catParade/parade.webp', fit: { height: 336, margin: 4 } },
};

const wanted = process.argv.slice(2);
const names = wanted.length ? wanted : Object.keys(JOBS);
for (const n of names) if (!JOBS[n]) throw new Error(`I do not know "${n}".`);

const browser = await chromium.launch();
const page = await browser.newPage();
await page.setContent('<canvas id="c"></canvas>');

/** Runs in the browser: cut the background out of a PNG, trim, fit, and return a WebP data URL. */
function cutOut({ src, fit }) {
  return (async () => {
    const img = new Image();
    img.src = src;
    await img.decode();
    const w = img.width;
    const h = img.height;
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(img, 0, 0);
    const im = g.getImageData(0, 0, w, h);
    const d = im.data;

    // How pink a pixel is. White (and the sticker's greys) score about 0, the background 25 to 55.
    const pink = (i) => d[i] - (d[i + 1] + d[i + 2]) / 2;

    // The background's own pinkness: the median around the picture's edge.
    const ring = [];
    for (let x = 0; x < w; x++) {
      for (const y of [0, 1, 2, h - 3, h - 2, h - 1]) ring.push(pink((y * w + x) * 4));
    }
    for (let y = 0; y < h; y++) {
      for (const x of [0, 1, 2, w - 3, w - 2, w - 1]) ring.push(pink((y * w + x) * 4));
    }
    ring.sort((a, b) => a - b);
    const bgPink = ring[ring.length >> 1];
    const threshold = bgPink * 0.5;

    // Flood fill from every edge pixel through background-looking pixels.
    const bg = new Uint8Array(w * h);
    const stack = [];
    const push = (x, y) => {
      const p = y * w + x;
      if (!bg[p] && pink(p * 4) > threshold) {
        bg[p] = 1;
        stack.push(p);
      }
    };
    for (let x = 0; x < w; x++) {
      push(x, 0);
      push(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      push(0, y);
      push(w - 1, y);
    }
    while (stack.length) {
      const p = stack.pop();
      const x = p % w;
      const y = (p - x) / w;
      if (x > 0) push(x - 1, y);
      if (x < w - 1) push(x + 1, y);
      if (y > 0) push(x, y - 1);
      if (y < h - 1) push(x, y + 1);
    }

    // The mean background colour near a pixel, for working out how much of it shows through.
    const R = 3;
    const alpha = new Float32Array(w * h).fill(1);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (bg[p]) {
          alpha[p] = 0;
          continue;
        }
        // Only pixels within R of the background can be edge pixels.
        let near = 0;
        let br = 0;
        let bgc = 0;
        let bb = 0;
        for (let dy = -R; dy <= R; dy++) {
          const yy = y + dy;
          if (yy < 0 || yy >= h) continue;
          for (let dx = -R; dx <= R; dx++) {
            const xx = x + dx;
            if (xx < 0 || xx >= w) continue;
            const q = yy * w + xx;
            if (bg[q]) {
              near++;
              br += d[q * 4];
              bgc += d[q * 4 + 1];
              bb += d[q * 4 + 2];
            }
          }
        }
        if (!near) continue;
        const B = [br / near, bgc / near, bb / near];
        const P = [d[p * 4], d[p * 4 + 1], d[p * 4 + 2]];
        // P = a*white + (1-a)*B. Solve for a, and keep the pixel solid if it is not on that line.
        const wb = [255 - B[0], 255 - B[1], 255 - B[2]];
        const pb = [P[0] - B[0], P[1] - B[1], P[2] - B[2]];
        const len2 = wb[0] * wb[0] + wb[1] * wb[1] + wb[2] * wb[2];
        const a = (pb[0] * wb[0] + pb[1] * wb[1] + pb[2] * wb[2]) / len2;
        const off = [pb[0] - a * wb[0], pb[1] - a * wb[1], pb[2] - a * wb[2]];
        const resid = Math.hypot(off[0], off[1], off[2]);
        if (resid > 14 || a > 1.02) continue;
        alpha[p] = Math.min(1, Math.max(0, a));
        d[p * 4] = d[p * 4 + 1] = d[p * 4 + 2] = 255;
      }
    }
    let x0 = w;
    let y0 = h;
    let x1 = -1;
    let y1 = -1;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = y * w + x;
        d[p * 4 + 3] = Math.round(alpha[p] * 255);
        if (alpha[p] > 0.04) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    g.putImageData(im, 0, 0);

    // Trim, then fit.
    const bw = x1 - x0 + 1;
    const bh = y1 - y0 + 1;
    let out;
    if (fit.box) {
      const [W, H] = fit.box;
      const s = Math.min((W - 2 * fit.margin) / bw, (H - 2 * fit.margin) / bh);
      out = document.createElement('canvas');
      out.width = W;
      out.height = H;
      const o = out.getContext('2d');
      o.imageSmoothingQuality = 'high';
      const dw = bw * s;
      const dh = bh * s;
      o.drawImage(c, x0, y0, bw, bh, (W - dw) / 2, (H - dh) / 2, dw, dh);
    } else {
      const H = fit.height;
      const s = (H - 2 * fit.margin) / bh;
      out = document.createElement('canvas');
      out.width = Math.round(bw * s + 2 * fit.margin);
      out.height = H;
      const o = out.getContext('2d');
      o.imageSmoothingQuality = 'high';
      o.drawImage(c, x0, y0, bw, bh, fit.margin, fit.margin, bw * s, bh * s);
    }
    return { url: out.toDataURL('image/webp', 0.92), size: [out.width, out.height], bgPink };
  })();
}

for (const name of names) {
  const file = path.join(inbox, `${name}.png`);
  if (!existsSync(file)) {
    console.log(`${name}: not in art-inbox/, skipped`);
    continue;
  }
  const png = readFileSync(file);
  const job = JOBS[name];
  const result = await page.evaluate(cutOut, {
    src: `data:image/png;base64,${png.toString('base64')}`,
    fit: job.fit,
  });
  const dest = path.join(art, job.out);
  mkdirSync(path.dirname(dest), { recursive: true });
  const bytes = Buffer.from(result.url.split(',')[1], 'base64');
  writeFileSync(dest, bytes);
  console.log(
    `${name}: ${result.size.join('x')}, ${(bytes.length / 1024).toFixed(0)} KB (background pink ${result.bgPink.toFixed(0)})`,
  );
}

await browser.close();
