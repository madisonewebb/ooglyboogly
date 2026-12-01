import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { GameSetup, Move, PayoutBreakdown } from '@rollhouse/rules';
import {
  type Equipped,
  fitsSlot,
  isSlot,
  type PowerId,
  powerById,
  type PowerStock,
  type SessionUser,
  POWER_IDS,
  type ShopEntry,
  type ShopErrorCode,
  shopEntry,
  type Slot,
  SLOTS,
  type TintId,
  type WalletMessage,
} from '@rollhouse/shared';

/**
 * The game database: a boot log, the coins players earn, what they spend them on, and the
 * games in progress. (The coin tables are `wallets` and `payouts`; the shop's are `inventory`,
 * `equipped`, `power_stock` and `goals`; saved games are `games` and `game_moves`. An earlier,
 * reverted version of coins left a `players` table with other columns in some databases, so that
 * name must not be reused.) The payouts table is the record of every coin paid; a player's
 * balance is the running sum of it minus what they spend (an `inventory` row records each
 * purchase and its price).
 *
 * The schema is the ordered `MIGRATIONS` list below. `PRAGMA user_version` holds how many have
 * run; opening the database runs the rest, each in its own transaction. Never edit a migration
 * that has shipped: add a new one at the end.
 */

/** One schema step. It runs inside a transaction that also bumps `user_version`. */
export type Migration = (db: DatabaseSync) => void;

export const MIGRATIONS: readonly Migration[] = [
  // 1: the tables as they were before versioning. All `IF NOT EXISTS`, so a database made by
  // an older build (tables present, user_version 0) adopts this step without touching its data.
  (db) =>
    db.exec(`
    CREATE TABLE IF NOT EXISTS boots (
      id INTEGER PRIMARY KEY,
      sha TEXT NOT NULL,
      version TEXT NOT NULL,
      started_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS wallets (
      user_id TEXT PRIMARY KEY,
      coins INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS payouts (
      game_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      coins INTEGER NOT NULL CHECK (coins >= 0),
      breakdown TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (game_id, user_id)
    );
    -- Everything a player bought, cosmetics and sticker packs alike. One row per
    -- (player, item): the key is what makes a repeated purchase impossible.
    CREATE TABLE IF NOT EXISTS inventory (
      user_id TEXT NOT NULL,
      item_id TEXT NOT NULL,
      price_paid INTEGER NOT NULL CHECK (price_paid >= 0),
      purchased_at TEXT NOT NULL,
      PRIMARY KEY (user_id, item_id)
    );
    -- What a player has on: at most one item per slot. No row means the default look.
    CREATE TABLE IF NOT EXISTS equipped (
      user_id TEXT NOT NULL,
      slot TEXT NOT NULL,
      item_id TEXT NOT NULL,
      PRIMARY KEY (user_id, slot)
    );
    -- Super powers in stock: a count per (player, power), bought up and used down.
    CREATE TABLE IF NOT EXISTS power_stock (
      user_id TEXT NOT NULL,
      power_id TEXT NOT NULL,
      qty INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
      PRIMARY KEY (user_id, power_id)
    );
    -- The item a player is saving up for. Server-side, so it follows them across devices.
    CREATE TABLE IF NOT EXISTS goals (
      user_id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `),
  // 2: games in progress, so a restart does not lose them. A game is its setup plus its move
  // log; the room replays it. One row per Discord instance, and the moves append-only.
  (db) =>
    db.exec(`
    CREATE TABLE IF NOT EXISTS games (
      instance_id TEXT PRIMARY KEY,
      game_id TEXT NOT NULL,
      setup TEXT NOT NULL,
      seats TEXT NOT NULL,
      host_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS game_moves (
      instance_id TEXT NOT NULL REFERENCES games (instance_id) ON DELETE CASCADE,
      idx INTEGER NOT NULL,
      move TEXT NOT NULL,
      PRIMARY KEY (instance_id, idx)
    );
  `),
];

/** How many migrations this database has had (`PRAGMA user_version`). */
export function schemaVersion(db: DatabaseSync): number {
  return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
}

/**
 * Runs the migrations this database has not had yet, each in its own transaction that also
 * sets `user_version`: a step that throws is rolled back whole and leaves the version where
 * it was. A database ahead of this list (an older build started on a newer database) is left
 * alone. Returns the version it ends at. `migrations` is only replaced in tests.
 */
export function migrate(db: DatabaseSync, migrations: readonly Migration[] = MIGRATIONS): number {
  while (schemaVersion(db) < migrations.length) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const version = schemaVersion(db); // read again now that the write lock is held
      if (version < migrations.length) {
        migrations[version]!(db);
        db.exec(`PRAGMA user_version = ${version + 1}`);
      }
      db.exec('COMMIT');
    } catch (err) {
      // SQLite may already have rolled back on its own.
      if (db.isTransaction) db.exec('ROLLBACK');
      throw err;
    }
  }
  return schemaVersion(db);
}

export function openDatabase(dataDir: string): DatabaseSync {
  mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'rollhouse.db'));
  // WAL is required by Litestream; busy_timeout covers its brief checkpoint locks.
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;
    PRAGMA synchronous = NORMAL;
  `);
  try {
    migrate(db);
  } catch (err) {
    db.close();
    throw err;
  }
  return db;
}

export function recordBoot(db: DatabaseSync, sha: string, version: string): number {
  db.prepare('INSERT INTO boots (sha, version, started_at) VALUES (?, ?, ?)').run(
    sha,
    version,
    new Date().toISOString(),
  );
  const row = db.prepare('SELECT COUNT(*) AS n FROM boots').get() as { n: number };
  return row.n;
}

/** One player's payout from one game. */
export interface PayoutRow {
  userId: string;
  coins: number;
  breakdown: PayoutBreakdown;
}

/**
 * Pays a finished game: one row per player and their coins added to their
 * balance, all in one transaction. A (game, player) pair is paid at most once,
 * so calling this again for the same game changes nothing. Returns whether
 * anything was paid.
 */
export function payOut(db: DatabaseSync, gameId: string, rows: readonly PayoutRow[]): boolean {
  const now = new Date().toISOString();
  const insert = db.prepare(
    `INSERT INTO payouts (game_id, user_id, coins, breakdown, created_at)
     VALUES (?, ?, ?, ?, ?) ON CONFLICT (game_id, user_id) DO NOTHING`,
  );
  const credit = db.prepare(
    `INSERT INTO wallets (user_id, coins, created_at, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET coins = coins + excluded.coins,
                                         updated_at = excluded.updated_at`,
  );
  let paid = false;
  db.exec('BEGIN IMMEDIATE');
  try {
    for (const r of rows) {
      const { changes } = insert.run(gameId, r.userId, r.coins, JSON.stringify(r.breakdown), now);
      if (Number(changes) === 0) continue;
      credit.run(r.userId, r.coins, now, now);
      paid = true;
    }
    db.exec('COMMIT');
  } catch (err) {
    // SQLite may already have rolled back on its own.
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
  return paid;
}

/** A player's coins; 0 for someone who has never earned any. */
export function getBalance(db: DatabaseSync, userId: string): number {
  const row = db.prepare('SELECT coins FROM wallets WHERE user_id = ?').get(userId) as
    { coins: number } | undefined;
  return row?.coins ?? 0;
}

/* ---------- The shop ---------- */

/** What a shop action did: it worked, or the reason it did not (changing nothing). */
export type ShopResult =
  { ok: true } | { ok: false; code: ShopErrorCode | 'BAD_INTENT'; message: string };

const OK: ShopResult = { ok: true };
const no = (code: Extract<ShopResult, { ok: false }>['code'], message: string): ShopResult => ({
  ok: false,
  code,
  message,
});

/** Runs `work` in one transaction: it commits when the work succeeds and rolls back otherwise. */
function inTransaction(db: DatabaseSync, work: () => ShopResult): ShopResult {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec(result.ok ? 'COMMIT' : 'ROLLBACK');
    return result;
  } catch (err) {
    // SQLite may already have rolled back on its own.
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

/** True when the player has bought this item or pack. */
export const ownsItem = (db: DatabaseSync, userId: string, itemId: string): boolean =>
  db.prepare('SELECT 1 FROM inventory WHERE user_id = ? AND item_id = ?').get(userId, itemId) !==
  undefined;

/**
 * Buys one item: takes its price off the balance and adds it to the inventory,
 * in one transaction. The price comes from the catalog (`lookup`), never from the
 * caller. Buying what is already owned is refused before any coin moves, so a
 * retry or a double tap can never charge twice. `lookup` is only replaced in tests.
 */
export function buyItem(
  db: DatabaseSync,
  userId: string,
  itemId: unknown,
  lookup: (id: unknown) => ShopEntry | undefined = shopEntry,
): ShopResult {
  const entry = lookup(itemId);
  if (!entry) return no('UNKNOWN_ITEM', 'there is no such item');
  if (!entry.available) return no('NOT_AVAILABLE', `${entry.name} is coming soon`);
  return inTransaction(db, () => {
    if (ownsItem(db, userId, entry.id)) {
      return no('ALREADY_OWNED', `you already have ${entry.name}`);
    }
    const now = new Date().toISOString();
    // The guard in the WHERE clause is what stops the balance going negative.
    const { changes } = db
      .prepare(
        'UPDATE wallets SET coins = coins - ?, updated_at = ? WHERE user_id = ? AND coins >= ?',
      )
      .run(entry.price, now, userId, entry.price);
    if (Number(changes) === 0) {
      return no('NOT_ENOUGH_COINS', `${entry.name} costs ${entry.price} coins`);
    }
    db.prepare(
      'INSERT INTO inventory (user_id, item_id, price_paid, purchased_at) VALUES (?, ?, ?, ?)',
    ).run(userId, entry.id, entry.price, now);
    // Bought what you were saving for: the goal is done.
    db.prepare('DELETE FROM goals WHERE user_id = ? AND item_id = ?').run(userId, entry.id);
    return OK;
  });
}

/**
 * Buys one super power: takes its price off the balance and adds one to the
 * stock, in one transaction. Unlike an item it can be bought any number of
 * times. The price comes from the powers list, never from the caller.
 */
export function buyPower(db: DatabaseSync, userId: string, powerId: unknown): ShopResult {
  const power = powerById(powerId);
  if (!power) return no('UNKNOWN_ITEM', 'there is no such power');
  return inTransaction(db, () => {
    const now = new Date().toISOString();
    const { changes } = db
      .prepare(
        'UPDATE wallets SET coins = coins - ?, updated_at = ? WHERE user_id = ? AND coins >= ?',
      )
      .run(power.price, now, userId, power.price);
    if (Number(changes) === 0) {
      return no('NOT_ENOUGH_COINS', `${power.name} costs ${power.price} coins`);
    }
    db.prepare(
      `INSERT INTO power_stock (user_id, power_id, qty) VALUES (?, ?, 1)
       ON CONFLICT (user_id, power_id) DO UPDATE SET qty = qty + 1`,
    ).run(userId, power.id);
    return OK;
  });
}

/** Takes one power out of stock. Refused, changing nothing, when there is none left. */
export function spendPower(db: DatabaseSync, userId: string, powerId: PowerId): ShopResult {
  const { changes } = db
    .prepare('UPDATE power_stock SET qty = qty - 1 WHERE user_id = ? AND power_id = ? AND qty > 0')
    .run(userId, powerId);
  return Number(changes) === 0 ? no('NO_POWER', 'you have none of that power left') : OK;
}

/** How many of each power a player has. Powers they have none of are left out. */
export function getPowers(db: DatabaseSync, userId: string): PowerStock {
  const rows = db
    .prepare('SELECT power_id, qty FROM power_stock WHERE user_id = ? AND qty > 0')
    .all(userId) as { power_id: string; qty: number }[];
  const out: PowerStock = {};
  for (const id of POWER_IDS) {
    const row = rows.find((r) => r.power_id === id);
    if (row) out[id] = row.qty;
  }
  return out;
}

/**
 * Puts an owned item on in its slot, or (item null) takes the slot's item off.
 * The item must be a real catalog item that belongs in that slot, and owned.
 */
export function equipItem(
  db: DatabaseSync,
  userId: string,
  slot: unknown,
  itemId: unknown,
): ShopResult {
  if (!isSlot(slot)) return no('BAD_INTENT', 'pick a slot');
  if (itemId === null) {
    db.prepare('DELETE FROM equipped WHERE user_id = ? AND slot = ?').run(userId, slot);
    return OK;
  }
  if (!fitsSlot(slot, itemId)) return no('UNKNOWN_ITEM', 'that does not go there');
  return inTransaction(db, () => {
    if (!ownsItem(db, userId, itemId)) return no('NOT_OWNED', 'you do not have that yet');
    db.prepare(
      `INSERT INTO equipped (user_id, slot, item_id) VALUES (?, ?, ?)
       ON CONFLICT (user_id, slot) DO UPDATE SET item_id = excluded.item_id`,
    ).run(userId, slot, itemId);
    return OK;
  });
}

/** Pins the item a player is saving for (or clears it with null). Only something still to buy. */
export function pinGoal(
  db: DatabaseSync,
  userId: string,
  itemId: unknown,
  lookup: (id: unknown) => ShopEntry | undefined = shopEntry,
): ShopResult {
  if (itemId === null) {
    db.prepare('DELETE FROM goals WHERE user_id = ?').run(userId);
    return OK;
  }
  const entry = lookup(itemId);
  if (!entry) return no('UNKNOWN_ITEM', 'there is no such item');
  if (!entry.available) return no('NOT_AVAILABLE', `${entry.name} is coming soon`);
  return inTransaction(db, () => {
    if (ownsItem(db, userId, entry.id)) {
      return no('ALREADY_OWNED', `you already have ${entry.name}`);
    }
    db.prepare(
      `INSERT INTO goals (user_id, item_id, updated_at) VALUES (?, ?, ?)
       ON CONFLICT (user_id) DO UPDATE SET item_id = excluded.item_id,
                                           updated_at = excluded.updated_at`,
    ).run(userId, entry.id, new Date().toISOString());
    return OK;
  });
}

/** What a player has on. Rows for items that left the catalog are ignored. */
export function getEquipped(db: DatabaseSync, userId: string): Equipped {
  const rows = db.prepare('SELECT slot, item_id FROM equipped WHERE user_id = ?').all(userId) as {
    slot: string;
    item_id: string;
  }[];
  const out: Equipped = {};
  for (const slot of SLOTS) {
    const row = rows.find((r) => r.slot === slot);
    if (row && fitsSlot(slot as Slot, row.item_id)) out[slot] = row.item_id;
  }
  return out;
}

/** Everything one player sees of their own account, minus whether they may spend. */
export function getWallet(db: DatabaseSync, userId: string): Omit<WalletMessage, 'canBuy'> {
  const owned = (
    db
      .prepare('SELECT item_id FROM inventory WHERE user_id = ? ORDER BY purchased_at, item_id')
      .all(userId) as { item_id: string }[]
  ).map((r) => r.item_id);
  const goal = db.prepare('SELECT item_id FROM goals WHERE user_id = ?').get(userId) as
    { item_id: string } | undefined;
  return {
    balance: getBalance(db, userId),
    owned,
    equipped: getEquipped(db, userId),
    goal: goal?.item_id ?? null,
    powers: getPowers(db, userId),
  };
}

/* ---------- Games in progress ---------- */

/** A game as the room hands it over to be saved. */
export interface GameToSave {
  /** The Discord instance this table belongs to; one saved game per instance. */
  instanceId: string;
  /** Names the game in `payouts`; kept across a restore so a payout stays once-only. */
  gameId: string;
  setup: GameSetup;
  /** The seats in seat order. */
  seats: readonly { user: SessionUser; tint: TintId }[];
  hostId: string;
  moves: readonly Move[];
}

/**
 * A saved game as read back. Whatever was in the database, so none of it is trusted: the room
 * checks the shapes and replays the moves through the engine before it uses any of it.
 */
export interface SavedGame {
  gameId: string;
  setup: unknown;
  seats: unknown;
  hostId: string;
  moves: unknown[];
  createdAt: string;
  updatedAt: string;
}

/** Runs `work` in one write transaction, committing when it returns and rolling back when it throws. */
function transact<T>(db: DatabaseSync, work: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    // SQLite may already have rolled back on its own.
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

/**
 * Saves a whole game, replacing whatever was saved for the instance before (a new game, or a
 * rewrite after a failed save). One transaction, so a reader never sees half of it.
 */
export function saveGame(db: DatabaseSync, game: GameToSave): void {
  const now = new Date().toISOString();
  transact(db, () => {
    removeGame(db, game.instanceId);
    db.prepare(
      `INSERT INTO games (instance_id, game_id, setup, seats, host_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      game.instanceId,
      game.gameId,
      JSON.stringify(game.setup),
      JSON.stringify(
        game.seats.map(({ user, tint }) => ({
          id: user.id,
          name: user.name,
          avatar: user.avatar,
          tint,
        })),
      ),
      game.hostId,
      now,
      now,
    );
    const insert = db.prepare('INSERT INTO game_moves (instance_id, idx, move) VALUES (?, ?, ?)');
    game.moves.forEach((move, idx) => insert.run(game.instanceId, idx, JSON.stringify(move)));
  });
}

/**
 * Adds move number `idx` to the saved game and stamps it as just played. Throws, changing
 * nothing, when there is no saved game to add to or the move is already there.
 */
export function appendMove(db: DatabaseSync, instanceId: string, idx: number, move: Move): void {
  transact(db, () => {
    db.prepare('INSERT INTO game_moves (instance_id, idx, move) VALUES (?, ?, ?)').run(
      instanceId,
      idx,
      JSON.stringify(move),
    );
    const { changes } = db
      .prepare('UPDATE games SET updated_at = ? WHERE instance_id = ?')
      .run(new Date().toISOString(), instanceId);
    if (Number(changes) === 0) throw new Error(`no saved game for ${instanceId}`);
  });
}

function removeGame(db: DatabaseSync, instanceId: string): void {
  db.prepare('DELETE FROM game_moves WHERE instance_id = ?').run(instanceId);
  db.prepare('DELETE FROM games WHERE instance_id = ?').run(instanceId);
}

/** Forgets the instance's saved game (it finished, or could not be restored). */
export function deleteGame(db: DatabaseSync, instanceId: string): void {
  transact(db, () => removeGame(db, instanceId));
}

/**
 * The instance's saved game, or null when there is none. Throws when the rows are damaged
 * (unreadable JSON, or the moves are not numbered 0, 1, 2 ... without a gap).
 */
export function loadGame(db: DatabaseSync, instanceId: string): SavedGame | null {
  const row = db
    .prepare(
      `SELECT game_id, setup, seats, host_id, created_at, updated_at
       FROM games WHERE instance_id = ?`,
    )
    .get(instanceId) as
    | {
        game_id: string;
        setup: string;
        seats: string;
        host_id: string;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!row) return null;
  const rows = db
    .prepare('SELECT idx, move FROM game_moves WHERE instance_id = ? ORDER BY idx')
    .all(instanceId) as { idx: number; move: string }[];
  rows.forEach((r, i) => {
    if (r.idx !== i) throw new Error(`move ${i} of ${instanceId} is missing`);
  });
  return {
    gameId: row.game_id,
    setup: JSON.parse(row.setup) as unknown,
    seats: JSON.parse(row.seats) as unknown,
    hostId: row.host_id,
    moves: rows.map((r) => JSON.parse(r.move) as unknown),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/** Deletes every saved game last played before `cutoff`, moves and all. Returns how many. */
export function purgeGames(db: DatabaseSync, cutoff: Date): number {
  const before = cutoff.toISOString();
  return transact(db, () => {
    db.prepare(
      `DELETE FROM game_moves WHERE instance_id IN
         (SELECT instance_id FROM games WHERE updated_at < ?)`,
    ).run(before);
    return Number(db.prepare('DELETE FROM games WHERE updated_at < ?').run(before).changes);
  });
}
