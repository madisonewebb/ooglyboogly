import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { sitDown } from './helpers';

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
    await page.getByRole('button', { name: '1', exact: true }).click();
    await page.getByRole('button', { name: 'Start game' }).click();
    await expect(page.getByRole('table')).toBeVisible();

    const roll = page.getByRole('button', { name: /^Roll \(/ });
    // Ready to roll, nothing scrolled: the button is wholly inside the window.
    const box = await roll.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(size.height);

    await roll.click();
    await expect(page.getByRole('button', { name: /^Die 1, rolling/ })).toHaveCount(0);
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
