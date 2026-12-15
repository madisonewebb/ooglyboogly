import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { chooseCards, sitDown } from './helpers';

// On a portrait phone the tray lies on its side, so the five dice stack in a column and are
// bigger than a row of five would be across the same screen.

for (const size of [
  { name: 'a tall phone', width: 390, height: 844 },
  { name: 'a small phone', width: 360, height: 740 },
]) {
  test(`on ${size.name} the dice stack up big and Roll stays on screen`, async ({ browser }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({
      viewport: { width: size.width, height: size.height },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await sitDown(page, `e2e-${randomUUID()}`, 'Madi');
    await chooseCards(page, 1);
    await page.getByRole('button', { name: 'Start game' }).click();
    await expect(page.getByRole('table')).toBeVisible();

    const roll = page.getByRole('button', { name: /^Roll \(/ });
    // Arriving from further down the lobby, the table starts at its top, and Roll is wholly
    // inside the window.
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);
    const box = await roll.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);

    await roll.click();
    // The roll is in, and the 3D tray (not the flat stand-in shown while it loads) has drawn it.
    await expect(page.getByRole('button', { name: /^Die 1: \d/ })).toBeVisible();
    await expect(page.locator('.dice-stage.flat')).toHaveCount(0);
    const dice = await page.locator('button.die').evaluateAll((els) =>
      els.map((e) => {
        const b = e.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width };
      }),
    );
    expect(dice).toHaveLength(5);
    // One column: the dice share an x and run down the screen in order.
    for (const d of dice) expect(Math.abs(d.x - dice[0]!.x)).toBeLessThan(4);
    for (let i = 1; i < dice.length; i++) expect(dice[i]!.y).toBeGreaterThan(dice[i - 1]!.y);
    // Bigger than a row of five across a phone could be (about 30px a die).
    for (const d of dice) expect(d.w).toBeGreaterThanOrEqual(36);

    // A die can still be held, and it moves to the shelf beside the tray.
    await page.getByRole('button', { name: /^Die 1: / }).click();
    await expect(page.getByRole('button', { name: /^Die 1: .*held/ })).toBeVisible();
    await context.close();
  });
}

test('under a notch and Discord’s own buttons, nothing at the table is covered', async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await sitDown(page, `e2e-${randomUUID()}`, 'Madi');
  await chooseCards(page, 1);
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(page.getByRole('table')).toBeVisible();
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(0);

  // The variables Discord sets inside an Activity on a phone.
  await page.evaluate(() => {
    const style = document.documentElement.style;
    style.setProperty('--discord-safe-area-inset-top', '90px');
    style.setProperty('--discord-safe-area-inset-bottom', '34px');
  });
  const top = await page.locator('.corner').boundingBox();
  const band = await page.locator('.topbar').boundingBox();
  expect(top!.y).toBeGreaterThanOrEqual(90);
  expect(band!.y).toBeGreaterThanOrEqual(90);
  const roll = page.getByRole('button', { name: /^Roll \(/ });
  await expect
    .poll(async () => {
      const box = await roll.boundingBox();
      return box!.y + box!.height;
    })
    .toBeLessThanOrEqual(844 - 34);
  await context.close();
});
