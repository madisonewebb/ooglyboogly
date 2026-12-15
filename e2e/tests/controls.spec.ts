import { randomUUID } from 'node:crypto';
import { type BrowserContextOptions, expect, type Page, test } from '@playwright/test';
import { chooseCards, sitDown } from './helpers';

/** The roll is in and the dice have come to rest. */
const rest = (page: Page) => expect(page.getByRole('button', { name: /^Die 1: \d/ })).toBeVisible();

test('number keys hold dice, and only with Shift send stickers', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(60_000);
  const table = `e2e-${randomUUID()}`;
  const other = await browser.newContext(info.project.use as BrowserContextOptions);
  const mom = await other.newPage();
  await sitDown(page, table, 'Madi');
  await sitDown(mom, table, 'Mom');
  await page.getByRole('button', { name: 'Start game' }).click();
  await page.getByRole('button', { name: /^Roll \(/ }).click();
  await rest(page);

  await page.keyboard.press('Digit1');
  await expect(page.getByRole('button', { name: /^Die 1: .*held/ })).toBeVisible();
  // The server takes messages in order: were 1 also a sticker, it would be floating by now.
  await page.keyboard.press('Shift+Digit2');
  await expect(mom.locator('.reaction img')).toHaveAttribute('alt', 'Love it');
  await expect(mom.locator('.reaction')).toHaveCount(1);
  await expect(page.getByRole('button', { name: /^Die 2: .*held/ })).toHaveCount(0);
  await other.close();
});

test('the chosen color scheme and text size are filled in', async ({ page }) => {
  await sitDown(page, `e2e-${randomUUID()}`, 'Madi');
  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const chosen = settings.locator('button[aria-pressed="true"]');
  await expect(chosen).toHaveCount(2);
  await expect(chosen.locator('.seg-pill')).toHaveCount(2);
  await settings.getByRole('button', { name: 'Large', exact: true }).click();
  await expect(
    settings.getByRole('button', { name: 'Large', exact: true }).locator('.seg-pill'),
  ).toBeAttached();
});

for (const phone of [
  { name: 'held upright', width: 360, height: 740 },
  { name: 'held sideways', width: 844, height: 390 },
]) {
  test(`on a phone ${phone.name}, five cards fit and the next step stays on screen`, async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const context = await browser.newContext({
      viewport: { width: phone.width, height: phone.height },
      isMobile: true,
      hasTouch: true,
    });
    const page = await context.newPage();
    await sitDown(page, `e2e-${randomUUID()}`, 'Madi');
    await chooseCards(page, 5);
    await page.getByRole('button', { name: 'Start game' }).click();

    const onScreen = async (name: RegExp) => {
      const button = page.getByRole('button', { name });
      await expect
        .poll(async () => {
          const box = await button.boundingBox();
          return !!box && box.y >= 0 && box.y + box.height <= phone.height;
        })
        .toBe(true);
    };
    await onScreen(/^Roll \(/);
    await page.getByRole('button', { name: /^Roll \(/ }).tap();
    await rest(page);

    // The last box of the last card, at the far end of the pad.
    await page.getByRole('button', { name: /^Card 5 Chance, / }).tap();
    await onScreen(/^Write it in/);

    // Nothing runs off the side, of the page or of the pad.
    const wide = await page.evaluate(() => {
      const pad = document.querySelector('.pad-col')!;
      const spill = [...document.querySelectorAll('.pad th, .pad td')].filter(
        (cell) => cell.scrollWidth > cell.clientWidth + 1,
      );
      return {
        page: document.documentElement.scrollWidth - innerWidth,
        pad: pad.scrollWidth - pad.clientWidth,
        spill: spill.map((cell) => cell.textContent),
      };
    });
    expect(wide).toEqual({ page: 0, pad: 0, spill: [] });
    await context.close();
  });
}
