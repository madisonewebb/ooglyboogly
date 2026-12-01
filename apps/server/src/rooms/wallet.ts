import type { DatabaseSync } from 'node:sqlite';
import { type Equipped, isGuestId, type WalletMessage } from '@rollhouse/shared';
import { getEquipped, getWallet } from '../db';

/** The two settings that decide whether a player has an account here. */
export interface WalletConfig {
  /** Where coins are recorded. Null means nobody has a wallet. */
  db: DatabaseSync | null;
  /** Guests earn and spend coins too. Only for local dev and e2e. */
  guestPayouts: boolean;
}

/** Whether this player may spend coins here: guests only where guest payouts are on. */
export function canShop(cfg: WalletConfig, userId: string): boolean {
  return cfg.db !== null && (!isGuestId(userId) || cfg.guestPayouts);
}

/** What this player has on, or nothing if it cannot be read. */
export function loadEquipped(cfg: WalletConfig, userId: string): Equipped {
  if (!cfg.db || !canShop(cfg, userId)) return {};
  try {
    return getEquipped(cfg.db, userId);
  } catch (err) {
    console.error(`could not read what ${userId} has on`, err);
    return {};
  }
}

/**
 * One player's own account, as they see it. Never sent to anyone else. If the
 * database cannot be read the table still works: the shop just shows closed.
 */
export function walletFor(cfg: WalletConfig, userId: string): WalletMessage {
  const empty = { balance: 0, owned: [], equipped: {}, goal: null, powers: {} };
  if (!cfg.db || !canShop(cfg, userId)) return { ...empty, canBuy: false };
  try {
    return { ...getWallet(cfg.db, userId), canBuy: true };
  } catch (err) {
    console.error(`could not read the wallet of ${userId}`, err);
    return { ...empty, canBuy: false };
  }
}
