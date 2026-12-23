import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { WalletMessage } from '@rollhouse/shared';
import { PrefsProvider } from '../theme/prefs';
import { Inventory } from './Inventory';

const wallet = (over: Partial<WalletMessage> = {}): WalletMessage => ({
  balance: 55,
  owned: [],
  powers: {},
  equipped: {},
  goal: null,
  canBuy: true,
  ...over,
});

const noop = () => {};
const inventory = (w: WalletMessage | null) =>
  renderToString(
    <PrefsProvider>
      <Inventory wallet={w} send={noop} onClose={noop} onShop={noop} />
    </PrefsProvider>,
  );

/** The html of one element by test id, so a state is asserted on its own card and not the page. */
const part = (html: string, testid: string, close: string): string => {
  const start = html.indexOf(`data-testid="${testid}"`);
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf(close, start));
};

describe('Inventory', () => {
  it('says there is nothing yet, and where to get something, for a new player', () => {
    const html = inventory(wallet());
    expect(html).toContain('Your things');
    expect(html).toContain('Nothing yet');
    expect(html).toContain('Open the shop');
    expect(html).toContain('Back to the table');
    expect(html).not.toContain('Wearing now');
    expect(html).not.toContain('shop-grid');
  });

  it('shows what you wear slot by slot, with Take off only where something is worn', () => {
    const html = inventory(wallet({ owned: ['bone', 'swamp'], equipped: { diceSkin: 'bone' } }));
    expect(html).toContain('Wearing now');
    const skin = part(html, 'wearing-diceSkin', '</li>');
    expect(skin).toContain('Dice skin');
    expect(skin).toContain('Bone');
    expect(skin).toContain('aria-label="Take off Bone"');
    const brew = part(html, 'wearing-brew', '</li>');
    expect(brew).toContain('Default look');
    expect(brew).not.toContain('Take off');
    expect(part(html, 'wearing-celebration', '</li>')).toContain('Default look');
  });

  it('lists only what you own, with Wear it or Take off on each card', () => {
    const html = inventory(wallet({ owned: ['bone', 'swamp'], equipped: { diceSkin: 'bone' } }));
    expect(html).toContain('Dice skins');
    expect(html).toContain('Brews');
    expect(html).not.toContain('Celebrations');
    expect(html).not.toContain('owned-obsidian');
    const bone = part(html, 'owned-bone', '</li>');
    expect(bone).toContain('data-state="worn"');
    expect(bone).toContain('Wearing it');
    expect(bone).toContain('aria-pressed="true"');
    expect(bone).toContain('aria-label="Take off Bone"');
    const swamp = part(html, 'owned-swamp', '</li>');
    expect(swamp).toContain('data-state="owned"');
    expect(swamp).toContain('In your bag');
    expect(swamp).toContain('aria-pressed="false"');
    expect(swamp).toContain('aria-label="Wear Swamp"');
    // Owned things carry no price and nothing to buy.
    expect(html).not.toContain('Buy');
  });

  it('shows an owned sticker pack with its stickers and nothing to wear', () => {
    const html = inventory(wallet({ owned: ['cauldronCrew'] }));
    const pack = part(html, 'owned-cauldronCrew', '</li>');
    expect(html).toContain('Sticker packs');
    expect(pack).toContain('preview-pack');
    expect(pack.match(/<img/g)).toHaveLength(3);
    expect(pack).toContain('In your reaction tray');
    expect(pack).not.toContain('<button');
  });

  it('shows the super powers you hold, and leaves out the ones you do not', () => {
    const html = inventory(wallet({ powers: { extraTurn: 2, unscratch: 0 } }));
    expect(html).toContain('Super powers');
    expect(part(html, 'held-extraTurn', '</li>')).toContain('You have 2');
    expect(html).not.toContain('held-unscratch');
    expect(html).not.toContain('Nothing yet');
  });

  it('tells a guest there is nothing to keep, and renders before the wallet arrives', () => {
    expect(inventory(wallet({ canBuy: false }))).toContain('Guests have no things to keep');
    expect(inventory(null)).toContain('Guests have no things to keep');
  });
});
