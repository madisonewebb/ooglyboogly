/**
 * The shop's catalog: every cosmetic a player can buy, and what each costs.
 * This file is a contract shared by the shop (spec 02), dice skins and brews
 * (spec 03) and celebrations (spec 04). Colors, models and art live in
 * the web client; this file holds only ids, names, rarity and price.
 */

/** What a player can wear. One item per slot is equipped at a time; none means the default look. */
export const SLOTS = ['diceSkin', 'brew', 'celebration'] as const;
export type Slot = (typeof SLOTS)[number];

export const RARITIES = ['common', 'spooky', 'legendary'] as const;
export type Rarity = (typeof RARITIES)[number];

/** Price in coins by slot and rarity. */
export const PRICES: Record<Slot, Record<Rarity, number>> = {
  diceSkin: { common: 40, spooky: 100, legendary: 300 },
  brew: { common: 40, spooky: 100, legendary: 300 },
  celebration: { common: 40, spooky: 100, legendary: 300 },
};

export interface Item {
  id: string;
  slot: Slot;
  name: string;
  rarity: Rarity;
  /** Always `PRICES[slot][rarity]`; a test keeps them in step. */
  price: number;
  /** One line for the shop card. */
  blurb: string;
  /**
   * False until the client can draw it. The shop lists unavailable items as
   * "coming soon" and will not sell them. The spec that builds an item's
   * renderer flips its own items to true.
   */
  available: boolean;
}

const item = (
  slot: Slot,
  id: string,
  name: string,
  rarity: Rarity,
  blurb: string,
  available = false,
): Item => ({ id, slot, name, rarity, price: PRICES[slot][rarity], blurb, available });

/** Spec 03 owns the available flags of the next two lists. */
export const DICE_SKINS: readonly Item[] = [
  item('diceSkin', 'bone', 'Bone', 'common', 'Ivory dice with ink-black pips.', true),
  item('diceSkin', 'obsidian', 'Obsidian', 'common', 'Glossy black dice with silver pips.', true),
  item('diceSkin', 'pumpkin', 'Pumpkin', 'common', 'Burnt orange with coal-black pips.', true),
  item('diceSkin', 'moonstone', 'Moonstone', 'spooky', 'Milky glass with a soft inner glow.', true),
  item(
    'diceSkin',
    'googly',
    'Googly Eyes',
    'spooky',
    'The pips are tiny eyes that watch the roll.',
    true,
  ),
  item('diceSkin', 'amethyst', 'Amethyst', 'spooky', 'Violet crystal with pale lilac pips.', true),
  item('diceSkin', 'gilded', 'Gilded', 'legendary', 'Gold dice whose pips glint on a Yatzy.', true),
  item(
    'diceSkin',
    'midnight',
    'Midnight Sky',
    'legendary',
    'Starry navy dice whose gold pips flare on a Yatzy.',
    true,
  ),
  // Picture skins: each wears a picture from apps/web/src/art/dice/.
  item('diceSkin', 'retroWaves', 'Retro Waves', 'common', 'Cream with groovy orange waves.', true),
  item('diceSkin', 'tidewater', 'Tidewater', 'spooky', 'Deep navy with teal ribbons adrift.', true),
  item(
    'diceSkin',
    'copperLattice',
    'Copper Lattice',
    'spooky',
    'Copper lines on dark bottle green.',
    true,
  ),
  item(
    'diceSkin',
    'blackGold',
    'Black Gold',
    'legendary',
    'Gold-veined black stone whose pips glint on a Yatzy.',
    true,
  ),
];

export const BREWS: readonly Item[] = [
  item('brew', 'swamp', 'Swamp', 'common', 'Murky green, with slow lazy bubbles.', true),
  item(
    'brew',
    'violetMurk',
    'Violet Murk',
    'common',
    'A deep purple brew that smokes a little.',
    true,
  ),
  item('brew', 'roseTonic', 'Rose Tonic', 'common', 'Dusky rose, with slow bubbles.', true),
  item(
    'brew',
    'witchfire',
    'Witchfire',
    'spooky',
    'Green flames lick the rim of the cauldron.',
    true,
  ),
  item('brew', 'moonmilk', 'Moonmilk', 'spooky', 'Pale and silvery under a soft mist.', true),
  item(
    'brew',
    'starwater',
    'Starwater',
    'legendary',
    'Glittering bubbles, and a comet on a Yatzy.',
    true,
  ),
];

/** Spec 04 owns the available flags of this list. */
export const CELEBRATIONS: readonly Item[] = [
  item(
    'celebration',
    'ghostParade',
    'Ghost Parade',
    'spooky',
    'A line of little blobs marches across on a Yatzy.',
    true,
  ),
  item(
    'celebration',
    'catParade',
    'Cat Parade',
    'spooky',
    'Five little cats march across with a drum, a flag and a lantern on a Yatzy.',
    true,
  ),
];

export const CATALOG: readonly Item[] = [...DICE_SKINS, ...BREWS, ...CELEBRATIONS];

export type ItemId = string;

/** What a player has on, by slot. A missing slot is the default look. */
export type Equipped = Partial<Record<Slot, ItemId>>;

export const itemById = (id: string): Item | undefined => CATALOG.find((i) => i.id === id);

export const isSlot = (v: unknown): v is Slot => (SLOTS as readonly unknown[]).includes(v);

/** True when `id` is a real item that belongs in `slot`. */
export const fitsSlot = (slot: Slot, id: unknown): id is ItemId =>
  typeof id === 'string' && itemById(id)?.slot === slot;
