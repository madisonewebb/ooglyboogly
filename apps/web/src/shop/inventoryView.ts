import {
  ALL_SHOP_ENTRIES,
  entryWithPacks,
  type Power,
  POWERS,
  type ShopEntry,
  SLOTS,
  type Slot,
  type WalletMessage,
} from '@rollhouse/shared';
import { stockOf } from '../powers/powersView';

export const SLOT_NAME: Record<Slot, string> = {
  diceSkin: 'Dice skin',
  brew: 'Brew',
  celebration: 'Celebration',
};

/** One slot of what you have on: the item, or null for the default look. */
export interface WornSlot {
  slot: Slot;
  label: string;
  entry: ShopEntry | null;
}

/** What you have on, slot by slot, in the order the shop lists them. */
export function wornNow(wallet: WalletMessage): WornSlot[] {
  return SLOTS.map((slot) => ({
    slot,
    label: SLOT_NAME[slot],
    entry: entryWithPacks(wallet.equipped[slot]) ?? null,
  }));
}

export interface Shelf {
  key: string;
  title: string;
  entries: ShopEntry[];
}

const SHELVES: { key: string; title: string; slot: Slot | null }[] = [
  { key: 'diceSkin', title: 'Dice skins', slot: 'diceSkin' },
  { key: 'brew', title: 'Brews', slot: 'brew' },
  { key: 'celebration', title: 'Celebrations', slot: 'celebration' },
  { key: 'stickers', title: 'Sticker packs', slot: null },
];

/**
 * Everything you own, grouped like the shop. A shelf with nothing on it is left out. Packs are
 * found even while the shop is not selling them, because you keep what you bought.
 */
export function shelves(wallet: WalletMessage): Shelf[] {
  const owned = new Set(wallet.owned);
  return SHELVES.map(({ key, title, slot }) => ({
    key,
    title,
    entries: ALL_SHOP_ENTRIES.filter((e) => e.slot === slot && owned.has(e.id)),
  })).filter((shelf) => shelf.entries.length > 0);
}

export interface PowerHeld {
  power: Power;
  count: number;
}

/** The super powers you hold at least one of. */
export function powersHeld(wallet: WalletMessage): PowerHeld[] {
  return POWERS.map((power) => ({ power, count: stockOf(wallet, power.id) })).filter(
    (p) => p.count > 0,
  );
}

/** True when there is nothing to show: no item, no pack and no power. */
export const isEmptyInventory = (wallet: WalletMessage): boolean =>
  shelves(wallet).length === 0 && powersHeld(wallet).length === 0;
