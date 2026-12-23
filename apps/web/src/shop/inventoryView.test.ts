import { describe, expect, it } from 'vitest';
import type { WalletMessage } from '@rollhouse/shared';
import { isEmptyInventory, powersHeld, shelves, wornNow } from './inventoryView';

const wallet = (over: Partial<WalletMessage> = {}): WalletMessage => ({
  balance: 0,
  owned: [],
  powers: {},
  equipped: {},
  goal: null,
  canBuy: true,
  ...over,
});

describe('wornNow', () => {
  it('lists every slot, with null for the default look', () => {
    const rows = wornNow(wallet({ equipped: { diceSkin: 'bone' } }));
    expect(rows.map((r) => r.slot)).toEqual(['diceSkin', 'brew', 'celebration']);
    expect(rows.map((r) => r.label)).toEqual(['Dice skin', 'Brew', 'Celebration']);
    expect(rows[0]!.entry?.name).toBe('Bone');
    expect(rows[1]!.entry).toBeNull();
    expect(rows[2]!.entry).toBeNull();
  });

  it('treats an id the catalog no longer has as the default look', () => {
    expect(wornNow(wallet({ equipped: { brew: 'long-gone' } }))[1]!.entry).toBeNull();
  });
});

describe('shelves', () => {
  it('groups what you own like the shop, in catalog order, and drops empty shelves', () => {
    const w = wallet({ owned: ['swamp', 'bone', 'obsidian', 'cauldronCrew'] });
    expect(shelves(w).map((s) => [s.key, s.entries.map((e) => e.id)])).toEqual([
      ['diceSkin', ['bone', 'obsidian']],
      ['brew', ['swamp']],
      ['stickers', ['cauldronCrew']],
    ]);
  });

  it('leaves out ids that are not for sale anywhere, and shows nothing for an empty wallet', () => {
    expect(shelves(wallet({ owned: ['not-an-item'] }))).toEqual([]);
    expect(shelves(wallet())).toEqual([]);
  });
});

describe('powersHeld', () => {
  it('lists only the powers with a count above zero', () => {
    const held = powersHeld(wallet({ powers: { extraTurn: 3, unscratch: 0 } }));
    expect(held.map((h) => [h.power.id, h.count])).toEqual([['extraTurn', 3]]);
    expect(powersHeld(wallet())).toEqual([]);
  });
});

describe('isEmptyInventory', () => {
  it('is empty with no item, pack or power', () => {
    expect(isEmptyInventory(wallet({ balance: 500 }))).toBe(true);
  });

  it('is not empty with any one of them', () => {
    expect(isEmptyInventory(wallet({ owned: ['bone'] }))).toBe(false);
    expect(isEmptyInventory(wallet({ owned: ['cauldronCrew'] }))).toBe(false);
    expect(isEmptyInventory(wallet({ powers: { unscratch: 1 } }))).toBe(false);
  });
});
