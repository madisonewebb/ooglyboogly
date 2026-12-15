import { randomUUID } from 'node:crypto';
import { type BrowserContextOptions, expect, test } from '@playwright/test';
import { playTurn, sitDown } from './helpers';

test('the host can skip a turn that has stalled, and end the game early with no coins', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(120_000);
  const table = `e2e-${randomUUID()}`;
  const other = await browser.newContext(info.project.use as BrowserContextOptions);
  const mom = await other.newPage();

  await sitDown(page, table, 'Madi');
  await sitDown(mom, table, 'Mom');
  await expect(page.getByText('Mom', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: '1', exact: true }).click();
  await page.getByRole('button', { name: 'Start game' }).click();
  await expect(mom.getByRole('table')).toBeVisible();

  // These are the host's controls: Mom sees neither.
  await expect(page.getByRole('button', { name: 'End game' })).toBeVisible();
  await expect(mom.getByRole('button', { name: 'End game' })).toHaveCount(0);

  // Madi plays, so it is Mom's turn. She is here and has only just begun: nothing to skip.
  await playTurn(page);
  await expect(page.locator('.status')).toContainText("Mom's turn");
  await expect(page.getByRole('button', { name: /^Skip / })).toHaveCount(0);

  // Mom closes Discord. Her seat is held, but the host can pass her turn on at once.
  await other.close();
  await expect(page.locator('.status')).toContainText('away, waiting for them');
  await page.getByRole('button', { name: "Skip Mom's turn" }).click();
  await expect(page.locator('.status')).toContainText('Your turn');
  await expect(page.getByRole('button', { name: /^Skip / })).toHaveCount(0);

  // End game takes two taps, and the first can be taken back.
  await page.getByRole('button', { name: 'End game' }).click();
  await expect(page.getByText(/no coins are paid/)).toBeVisible();
  await page.getByRole('button', { name: 'Keep playing' }).click();
  await expect(page.getByRole('button', { name: /^Roll \(/ })).toBeVisible();
  await page.getByRole('button', { name: 'End game' }).click();
  await page.getByRole('button', { name: 'Yes, end the game' }).click();

  // The scores show, it says the game ended early, and nobody is paid.
  await expect(page.getByTestId('ended-early')).toHaveText('Game ended early. No coins this time.');
  await expect(page.getByTestId('winner')).toContainText(/was ahead|tie/);
  await expect(page.locator('.standing')).toHaveCount(2);
  await expect(page.getByTestId('coin-line')).toHaveCount(0);
  await expect(page.getByTestId('coin-balance')).toHaveCount(0);

  // Another game, without anyone relaunching. Mom has gone, so the lobby has just the host.
  await page.getByRole('button', { name: 'Play again' }).click();
  await expect(page.getByRole('heading', { name: /At the table \(1/ })).toBeVisible();
  await page.getByRole('button', { name: 'Start game' }).click();
  await playTurn(page);
});
