/**
 * Renders the shop's pictures of every dice skin and brew into apps/web/src/art/shop/.
 * Run it after adding or changing one:
 *
 *   VITE_LAB=1 pnpm --filter @rollhouse/web exec vite build --outDir /tmp/lab
 *   cd e2e && node shop-pictures.mjs /tmp/lab [id ...]      (no ids: every skin and brew)
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const here = path.dirname(fileURLToPath(import.meta.url));
const build = path.resolve(process.argv[2] ?? '');
const out = path.join(here, '../apps/web/src/art/shop');
if (!existsSync(path.join(build, 'index.html'))) throw new Error('Give the path of a lab build.');
mkdirSync(out, { recursive: true });

const catalog = readFileSync(path.join(here, '../packages/shared/src/catalog.ts'), 'utf8');
const only = process.argv.slice(3);
const ids = (slot) =>
  [...catalog.matchAll(new RegExp(`item\\(\\s*'${slot}',\\s*'(\\w+)'`, 'g'))]
    .map((m) => m[1])
    .filter((id) => !only.length || only.includes(id));

const TYPES = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
};

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

async function lab(query) {
  const context = await browser.newContext({
    viewport: { width: 1100, height: 900 },
    deviceScaleFactor: 2,
    colorScheme: 'dark',
  });
  await context.route('http://lab.test/**', (route) => {
    const { pathname } = new URL(route.request().url());
    const file = path.join(build, pathname === '/' ? 'index.html' : path.normalize(pathname));
    if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
    return route.fulfill({
      body: readFileSync(file),
      contentType: TYPES[path.extname(file)] ?? 'application/octet-stream',
    });
  });
  await context.addInitScript(() => {
    localStorage.setItem('rollhouse:prefs', JSON.stringify({ fastRolls: true, volume: 0 }));
  });
  const page = await context.newPage();
  await page.goto(`http://lab.test/?${query}`);
  await page.locator('.dice-stage canvas').waitFor({ timeout: 30_000 });
  return page;
}

/** Crops (and for a brew, rounds) a screenshot, and saves it as WebP. */
async function save(page, png, name, { crop, width, height, round }) {
  // The function below runs in the browser, not in Node.
  /* global Image, document */
  const url = await page.evaluate(
    async ({ src, crop, width, height, round }) => {
      const img = new Image();
      img.src = src;
      await img.decode();
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const g = canvas.getContext('2d');
      if (round) {
        g.beginPath();
        g.arc(width / 2, height / 2, width / 2 - 1, 0, Math.PI * 2);
        g.clip();
      }
      const [x, y, w, h] = crop ?? [0, 0, img.width, img.height];
      g.drawImage(img, x, y, w, h, 0, 0, width, height);
      return canvas.toDataURL('image/webp', 0.9);
    },
    { src: `data:image/png;base64,${png.toString('base64')}`, crop, width, height, round },
  );
  writeFileSync(path.join(out, `${name}.webp`), Buffer.from(url.split(',')[1], 'base64'));
  console.log(name);
}

// Dice: three of the five as they land, with a little felt around them.
for (const id of ids('diceSkin')) {
  const page = await lab(`lab&values=5,3,6,2,4&auto=1&tumble=7&cosmetics=diceSkin:${id}`);
  await page.getByRole('button', { name: /^Die 1: \d/ }).waitFor({ timeout: 30_000 });
  await page.waitForTimeout(2500);
  await page.addStyleTag({ content: '.die-buttons{opacity:0!important}' });
  await page.waitForTimeout(300);
  const boxes = await page
    .locator('.dice-stage .die-buttons button')
    .evaluateAll((els) => els.slice(1, 4).map((el) => el.getBoundingClientRect().toJSON()));
  const x = Math.min(...boxes.map((b) => b.left)) - 8;
  const y = Math.min(...boxes.map((b) => b.top)) - 32;
  const width = Math.max(...boxes.map((b) => b.right)) + 8 - x;
  const height = Math.max(...boxes.map((b) => b.bottom)) + 28 - y;
  const png = await page.screenshot({ clip: { x, y, width, height } });
  await save(page, png, `dice-${id}`, {
    width: 320,
    height: Math.round((320 * height) / width),
  });
  await page.context().close();
}

// Brews: the cauldron mid-shake, cut out in a circle.
for (const id of ids('brew')) {
  const page = await lab(`lab&shake=1&cosmetics=brew:${id}`);
  await page.waitForTimeout(5000);
  // No page behind it, so the picture sits on either theme.
  await page.addStyleTag({
    content: 'html,body,#root,main,.lab,.dice-stage{background:transparent!important}',
  });
  await page.waitForTimeout(200);
  const png = await page.locator('.dice-stage').screenshot({ omitBackground: true });
  const { width } = await page.locator('.dice-stage').boundingBox();
  // Where the cauldron stands in the stage, as parts of the stage's width.
  const px = width * 2;
  const crop = [px * 0.09, px * 0.455, px * 0.32, px * 0.32];
  await save(page, png, `brew-${id}`, { crop, width: 240, height: 240, round: true });
  await page.context().close();
}

await browser.close();
