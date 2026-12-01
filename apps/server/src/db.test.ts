import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { type ShopEntry, shopEntry } from '@rollhouse/shared';
import type { GameSetup, Move } from '@rollhouse/rules';
import {
  appendMove,
  buyItem,
  buyPower,
  deleteGame,
  getPowers,
  loadGame,
  migrate,
  MIGRATIONS,
  purgeGames,
  saveGame,
  schemaVersion,
  spendPower,
  equipItem,
  getBalance,
  getEquipped,
  getWallet,
  openDatabase,
  ownsItem,
  payOut,
  pinGoal,
  recordBoot,
} from './db';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('database', () => {
  it('uses WAL and counts boots across reopen', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rollhouse-db-'));
    dirs.push(dir);
    const db = openDatabase(path.join(dir, 'nested'));
    const mode = db.prepare('PRAGMA journal_mode').get() as { journal_mode: string };
    expect(mode.journal_mode).toBe('wal');
    expect(recordBoot(db, 'a', '0.1.0')).toBe(1);
    db.close();
    const again = openDatabase(path.join(dir, 'nested'));
    expect(recordBoot(again, 'b', '0.1.0')).toBe(2);
    again.close();
  });
});

describe('payouts', () => {
  const open = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rollhouse-db-'));
    dirs.push(dir);
    return { dir, db: openDatabase(dir) };
  };
  const breakdown = { finish: 10, win: 10, yatzy: 3 };

  it('creates the wallets and payouts tables', () => {
    const { db } = open();
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as { name: string }[];
    expect(names.map((n) => n.name)).toEqual(expect.arrayContaining(['wallets', 'payouts']));
    db.close();
  });

  it('writes a row per player and raises each balance', () => {
    const { db } = open();
    expect(
      payOut(db, 'g1', [
        { userId: 'a', coins: 23, breakdown },
        { userId: 'b', coins: 10, breakdown: { finish: 10, win: 0, yatzy: 0 } },
      ]),
    ).toBe(true);
    expect(getBalance(db, 'a')).toBe(23);
    expect(getBalance(db, 'b')).toBe(10);
    const rows = db.prepare('SELECT user_id, coins, breakdown FROM payouts ORDER BY user_id').all();
    expect(rows).toHaveLength(2);
    expect(JSON.parse((rows[0] as { breakdown: string }).breakdown)).toEqual(breakdown);
    db.close();
  });

  it('adds to a balance across games', () => {
    const { db } = open();
    payOut(db, 'g1', [{ userId: 'a', coins: 10, breakdown }]);
    payOut(db, 'g2', [{ userId: 'a', coins: 7, breakdown }]);
    expect(getBalance(db, 'a')).toBe(17);
    db.close();
  });

  it('pays the same game only once', () => {
    const { db } = open();
    const rows = [{ userId: 'a', coins: 10, breakdown }];
    expect(payOut(db, 'g1', rows)).toBe(true);
    expect(payOut(db, 'g1', rows)).toBe(false);
    expect(getBalance(db, 'a')).toBe(10);
    expect(db.prepare('SELECT COUNT(*) AS n FROM payouts').get()).toEqual({ n: 1 });
    db.close();
  });

  it('pays only the players not yet paid for that game', () => {
    const { db } = open();
    payOut(db, 'g1', [{ userId: 'a', coins: 10, breakdown }]);
    expect(
      payOut(db, 'g1', [
        { userId: 'a', coins: 10, breakdown },
        { userId: 'b', coins: 5, breakdown },
      ]),
    ).toBe(true);
    expect(getBalance(db, 'a')).toBe(10);
    expect(getBalance(db, 'b')).toBe(5);
    db.close();
  });

  it('rolls everything back when one row fails', () => {
    const { db } = open();
    expect(() =>
      payOut(db, 'g1', [
        { userId: 'a', coins: 10, breakdown },
        { userId: 'b', coins: -1, breakdown },
      ]),
    ).toThrow();
    expect(getBalance(db, 'a')).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM payouts').get()).toEqual({ n: 0 });
    expect(db.isTransaction).toBe(false);
    db.close();
  });

  it('keeps balances after the database is closed and reopened', () => {
    const { dir, db } = open();
    payOut(db, 'g1', [{ userId: 'a', coins: 12, breakdown }]);
    db.close();
    const again = openDatabase(dir);
    expect(getBalance(again, 'a')).toBe(12);
    expect(payOut(again, 'g1', [{ userId: 'a', coins: 12, breakdown }])).toBe(false);
    expect(getBalance(again, 'a')).toBe(12);
    again.close();
  });

  it('works in a database left with the old reverted coins tables', () => {
    // An earlier version of coins (since reverted) made a `players` table with other
    // columns and a `ledger`. Those may still sit in staging or production.
    const { dir, db } = open();
    db.exec(`
      CREATE TABLE players (user_id TEXT PRIMARY KEY, name TEXT NOT NULL,
        coins INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
      CREATE TABLE ledger (id INTEGER PRIMARY KEY, user_id TEXT NOT NULL, delta INTEGER NOT NULL,
        reason TEXT NOT NULL, game_id TEXT, at TEXT NOT NULL, UNIQUE (user_id, game_id, reason));
    `);
    db.close();
    const again = openDatabase(dir);
    expect(payOut(again, 'g1', [{ userId: 'a', coins: 9, breakdown }])).toBe(true);
    expect(getBalance(again, 'a')).toBe(9);
    again.close();
  });

  it('reports 0 for a player who has never earned', () => {
    const { db } = open();
    expect(getBalance(db, 'nobody')).toBe(0);
    db.close();
  });
});

describe('the shop', () => {
  const breakdown = { finish: 10, win: 0, yatzy: 0 };
  const open = (coins = 0) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rollhouse-db-'));
    dirs.push(dir);
    const db = openDatabase(dir);
    if (coins > 0) payOut(db, 'g0', [{ userId: 'a', coins, breakdown }]);
    return { dir, db };
  };
  /** A catalog whose items are all for sale, because the real ones are not yet. */
  const forSale = (id: unknown): ShopEntry | undefined => {
    const e: Record<string, ShopEntry> = {
      bone: {
        id: 'bone',
        slot: 'diceSkin',
        name: 'Bone',
        rarity: 'common',
        price: 40,
        blurb: '',
        available: true,
      },
      swamp: {
        id: 'swamp',
        slot: 'brew',
        name: 'Swamp',
        rarity: 'common',
        price: 40,
        blurb: '',
        available: true,
      },
    };
    return typeof id === 'string' ? e[id] : undefined;
  };
  /** Marks a real catalog item as coming soon, whatever the catalog says today. */
  const comingSoon = (id: unknown): ShopEntry | undefined => {
    const e = shopEntry(id);
    return e && { ...e, available: false };
  };
  const fail = (code: string) => expect.objectContaining({ ok: false, code });
  const table = (db: ReturnType<typeof open>['db'], name: string) =>
    db.prepare(`SELECT * FROM ${name}`).all();

  it('creates inventory, equipped and goals next to the coin tables', () => {
    const { db } = open();
    const names = (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]
    ).map((n) => n.name);
    expect(names).toEqual(expect.arrayContaining(['wallets', 'inventory', 'equipped', 'goals']));
    // Not the names an earlier, reverted coins version used.
    expect(names).not.toContain('players');
    expect(names).not.toContain('ledger');
    db.close();
  });

  it('takes the catalog price, adds the item and records what was paid, in one go', () => {
    const { db } = open(100);
    expect(buyItem(db, 'a', 'violetMurk')).toEqual({ ok: true });
    expect(getBalance(db, 'a')).toBe(60);
    expect(ownsItem(db, 'a', 'violetMurk')).toBe(true);
    expect(table(db, 'inventory')).toEqual([
      expect.objectContaining({ user_id: 'a', item_id: 'violetMurk', price_paid: 40 }),
    ]);
    // Every item costs its own catalog price.
    expect(buyItem(db, 'a', 'swamp', forSale)).toEqual({ ok: true });
    expect(getBalance(db, 'a')).toBe(20);
    db.close();
  });

  it('never charges twice for the same item, however often it is retried', () => {
    const { db } = open(200);
    expect(buyItem(db, 'a', 'violetMurk')).toEqual({ ok: true });
    for (let i = 0; i < 3; i++)
      expect(buyItem(db, 'a', 'violetMurk')).toEqual(fail('ALREADY_OWNED'));
    expect(getBalance(db, 'a')).toBe(160);
    expect(table(db, 'inventory')).toHaveLength(1);
    expect(db.isTransaction).toBe(false);
    db.close();
  });

  it('refuses a purchase the player cannot afford, and changes nothing', () => {
    const { db } = open(39);
    expect(buyItem(db, 'a', 'violetMurk')).toEqual(fail('NOT_ENOUGH_COINS'));
    expect(getBalance(db, 'a')).toBe(39);
    expect(table(db, 'inventory')).toEqual([]);
    // Someone who never earned has no wallet row at all.
    expect(buyItem(db, 'nobody', 'violetMurk')).toEqual(fail('NOT_ENOUGH_COINS'));
    expect(table(db, 'wallets')).toHaveLength(1);
    db.close();
  });

  it('can spend exactly everything, down to zero, but not below', () => {
    const { db } = open(40);
    expect(buyItem(db, 'a', 'violetMurk')).toEqual({ ok: true });
    expect(getBalance(db, 'a')).toBe(0);
    expect(buyItem(db, 'a', 'obsidian')).toEqual(fail('NOT_ENOUGH_COINS'));
    expect(getBalance(db, 'a')).toBe(0);
    db.close();
  });

  it('only sells what the catalog lists, and only what is available', () => {
    const { db } = open(1000);
    expect(buyItem(db, 'a', 'free-gold')).toEqual(fail('UNKNOWN_ITEM'));
    expect(buyItem(db, 'a', 42)).toEqual(fail('UNKNOWN_ITEM'));
    expect(buyItem(db, 'a', { id: 'bone', price: 0 })).toEqual(fail('UNKNOWN_ITEM'));
    // Coming soon: in the catalog, not for sale.
    expect(buyItem(db, 'a', 'bone', comingSoon)).toEqual(fail('NOT_AVAILABLE'));
    expect(getBalance(db, 'a')).toBe(1000);
    expect(table(db, 'inventory')).toEqual([]);
    db.close();
  });

  it('rolls back the deduction when recording the item fails', () => {
    const { db } = open(100);
    // Break the second step of the purchase, after the coins have been taken.
    db.exec('DROP TABLE goals');
    expect(() => buyItem(db, 'a', 'violetMurk')).toThrow();
    expect(getBalance(db, 'a')).toBe(100);
    expect(table(db, 'inventory')).toEqual([]);
    expect(db.isTransaction).toBe(false);
    db.close();
  });

  it('keeps the wallet check constraint as a second guard', () => {
    const { db } = open(10);
    expect(() => db.exec("UPDATE wallets SET coins = coins - 11 WHERE user_id = 'a'")).toThrow();
    db.close();
  });

  it('equips an owned item in its slot, replacing the one there, and unequips', () => {
    const { db } = open(1000);
    buyItem(db, 'a', 'bone', forSale);
    buyItem(db, 'a', 'swamp', forSale);
    db.prepare("INSERT INTO inventory VALUES ('a', 'obsidian', 40, 'now')").run();
    expect(equipItem(db, 'a', 'diceSkin', 'bone')).toEqual({ ok: true });
    expect(equipItem(db, 'a', 'brew', 'swamp')).toEqual({ ok: true });
    expect(getEquipped(db, 'a')).toEqual({ diceSkin: 'bone', brew: 'swamp' });
    // One item per slot.
    expect(equipItem(db, 'a', 'diceSkin', 'obsidian')).toEqual({ ok: true });
    expect(getEquipped(db, 'a')).toEqual({ diceSkin: 'obsidian', brew: 'swamp' });
    expect(table(db, 'equipped')).toHaveLength(2);
    expect(equipItem(db, 'a', 'brew', null)).toEqual({ ok: true });
    expect(getEquipped(db, 'a')).toEqual({ diceSkin: 'obsidian' });
    // Taking off an empty slot is fine.
    expect(equipItem(db, 'a', 'brew', null)).toEqual({ ok: true });
    db.close();
  });

  it('refuses to equip what is not owned, not in that slot, or not real', () => {
    const { db } = open(100);
    buyItem(db, 'a', 'swamp', forSale);
    expect(equipItem(db, 'a', 'diceSkin', 'bone')).toEqual(fail('NOT_OWNED'));
    expect(equipItem(db, 'a', 'diceSkin', 'swamp')).toEqual(fail('UNKNOWN_ITEM'));
    expect(equipItem(db, 'a', 'brew', 'bone')).toEqual(fail('UNKNOWN_ITEM'));
    expect(equipItem(db, 'a', 'brew', 7)).toEqual(fail('UNKNOWN_ITEM'));
    expect(equipItem(db, 'a', 'sidekick', 'swamp')).toEqual(fail('BAD_INTENT'));
    // Pets are gone from the shop, so the slot is no longer one.
    expect(equipItem(db, 'a', 'sidekick', 'toad')).toEqual(fail('BAD_INTENT'));
    // Someone else's item is not yours.
    expect(equipItem(db, 'b', 'brew', 'swamp')).toEqual(fail('NOT_OWNED'));
    expect(getEquipped(db, 'a')).toEqual({});
    db.close();
  });

  it('ignores an equipped row whose item or slot has left the catalog (pets, for one)', () => {
    const { db } = open();
    db.prepare("INSERT INTO equipped VALUES ('a', 'sidekick', 'toad')").run();
    db.prepare("INSERT INTO equipped VALUES ('a', 'diceSkin', 'dragon')").run();
    db.prepare("INSERT INTO equipped VALUES ('a', 'brew', 'swamp')").run();
    expect(getEquipped(db, 'a')).toEqual({ brew: 'swamp' });
    db.close();
  });

  it('pins one goal at a time, clears it, and clears it when it is bought', () => {
    const { db } = open(100);
    expect(pinGoal(db, 'a', 'violetMurk')).toEqual({ ok: true });
    expect(getWallet(db, 'a').goal).toBe('violetMurk');
    expect(pinGoal(db, 'a', 'obsidian')).toEqual({ ok: true });
    expect(getWallet(db, 'a').goal).toBe('obsidian');
    expect(table(db, 'goals')).toHaveLength(1);
    // Buying something else leaves the goal alone; buying the goal ends it.
    buyItem(db, 'a', 'violetMurk');
    expect(getWallet(db, 'a').goal).toBe('obsidian');
    buyItem(db, 'a', 'obsidian');
    expect(getWallet(db, 'a').goal).toBeNull();
    expect(pinGoal(db, 'a', null)).toEqual({ ok: true });
    db.close();
  });

  it('only pins things that are real, for sale and not yet owned', () => {
    const { db } = open(100);
    buyItem(db, 'a', 'violetMurk');
    expect(pinGoal(db, 'a', 'violetMurk')).toEqual(fail('ALREADY_OWNED'));
    expect(pinGoal(db, 'a', 'bone', comingSoon)).toEqual(fail('NOT_AVAILABLE'));
    expect(pinGoal(db, 'a', 'nope')).toEqual(fail('UNKNOWN_ITEM'));
    expect(getWallet(db, 'a').goal).toBeNull();
    db.close();
  });

  it('describes a whole account, and an empty one', () => {
    const { db } = open(100);
    buyItem(db, 'a', 'violetMurk');
    pinGoal(db, 'a', 'obsidian');
    expect(getWallet(db, 'a')).toEqual({
      balance: 60,
      owned: ['violetMurk'],
      equipped: {},
      goal: 'obsidian',
      powers: {},
    });
    expect(getWallet(db, 'nobody')).toEqual({
      balance: 0,
      owned: [],
      equipped: {},
      goal: null,
      powers: {},
    });
    db.close();
  });

  it('buys powers again and again, never below zero coins', () => {
    const { db } = open(150);
    expect(buyPower(db, 'a', 'extraTurn')).toEqual({ ok: true });
    expect(buyPower(db, 'a', 'unscratch')).toEqual({ ok: true });
    expect(getBalance(db, 'a')).toBe(10);
    expect(buyPower(db, 'a', 'extraTurn')).toEqual(fail('NOT_ENOUGH_COINS'));
    expect(buyPower(db, 'a', 'bone')).toEqual(fail('UNKNOWN_ITEM'));
    expect(getBalance(db, 'a')).toBe(10);
    expect(getPowers(db, 'a')).toEqual({ extraTurn: 1, unscratch: 1 });
    expect(getPowers(db, 'nobody')).toEqual({});
    // Repeat purchases stack.
    const rich = open(500).db;
    for (let i = 0; i < 3; i++) buyPower(rich, 'a', 'unscratch');
    expect(getPowers(rich, 'a')).toEqual({ unscratch: 3 });
    expect(getBalance(rich, 'a')).toBe(320);
    expect(table(rich, 'inventory')).toHaveLength(0);
    rich.close();
    db.close();
  });

  it('spends powers down to zero and no further', () => {
    const { db } = open(500);
    buyPower(db, 'a', 'extraTurn');
    buyPower(db, 'a', 'extraTurn');
    expect(spendPower(db, 'a', 'extraTurn')).toEqual({ ok: true });
    expect(getPowers(db, 'a')).toEqual({ extraTurn: 1 });
    expect(spendPower(db, 'a', 'extraTurn')).toEqual({ ok: true });
    expect(spendPower(db, 'a', 'extraTurn')).toEqual(fail('NO_POWER'));
    expect(spendPower(db, 'a', 'unscratch')).toEqual(fail('NO_POWER'));
    expect(getPowers(db, 'a')).toEqual({});
    expect(() => db.prepare("UPDATE power_stock SET qty = -1 WHERE user_id = 'a'").run()).toThrow();
    db.close();
  });

  it('keeps purchases, equipment and goals across a restart', () => {
    const { dir, db } = open(100);
    buyItem(db, 'a', 'violetMurk');
    db.prepare("INSERT INTO inventory VALUES ('a', 'swamp', 40, 'now')").run();
    equipItem(db, 'a', 'brew', 'swamp');
    pinGoal(db, 'a', 'obsidian');
    db.close();
    const again = openDatabase(dir);
    expect(getWallet(again, 'a')).toEqual({
      balance: 60,
      owned: expect.arrayContaining(['violetMurk', 'swamp']),
      equipped: { brew: 'swamp' },
      powers: {},
      goal: 'obsidian',
    });
    again.close();
  });

  it('cannot overspend across two connections to one file', () => {
    // Two connections to one file, as during a deploy overlap; each purchase re-reads the balance.
    const { dir, db } = open(40);
    const other = openDatabase(dir);
    const results = [buyItem(db, 'a', 'violetMurk'), buyItem(other, 'a', 'obsidian')];
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(getBalance(db, 'a')).toBe(0);
    other.close();
    db.close();
  });
});

describe('schema versions', () => {
  const tempDir = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rollhouse-db-'));
    dirs.push(dir);
    return dir;
  };
  const tableNames = (db: DatabaseSync) =>
    (
      db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as {
        name: string;
      }[]
    ).map((r) => r.name);

  // The tables exactly as they were before there was a version (migration 1's tables).
  const LEGACY = `
    CREATE TABLE boots (id INTEGER PRIMARY KEY, sha TEXT NOT NULL, version TEXT NOT NULL,
      started_at TEXT NOT NULL);
    CREATE TABLE wallets (user_id TEXT PRIMARY KEY,
      coins INTEGER NOT NULL DEFAULT 0 CHECK (coins >= 0),
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
    CREATE TABLE payouts (game_id TEXT NOT NULL, user_id TEXT NOT NULL,
      coins INTEGER NOT NULL CHECK (coins >= 0), breakdown TEXT NOT NULL,
      created_at TEXT NOT NULL, PRIMARY KEY (game_id, user_id));
    CREATE TABLE inventory (user_id TEXT NOT NULL, item_id TEXT NOT NULL,
      price_paid INTEGER NOT NULL CHECK (price_paid >= 0), purchased_at TEXT NOT NULL,
      PRIMARY KEY (user_id, item_id));
    CREATE TABLE equipped (user_id TEXT NOT NULL, slot TEXT NOT NULL, item_id TEXT NOT NULL,
      PRIMARY KEY (user_id, slot));
    CREATE TABLE goals (user_id TEXT PRIMARY KEY, item_id TEXT NOT NULL,
      updated_at TEXT NOT NULL);
  `;
  const pay = { finish: 5, win: 0, yatzy: 0 };

  it('takes a fresh database to the latest version', () => {
    const db = openDatabase(tempDir());
    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
    expect(MIGRATIONS.length).toBeGreaterThanOrEqual(2);
    expect(tableNames(db)).toEqual(
      expect.arrayContaining(['boots', 'wallets', 'payouts', 'inventory', 'equipped']),
    );
    expect(tableNames(db)).toEqual(
      expect.arrayContaining(['power_stock', 'goals', 'games', 'game_moves']),
    );
    db.close();
  });

  it('adopts a database made before versioning, keeping its data', () => {
    const dir = tempDir();
    const old = new DatabaseSync(path.join(dir, 'rollhouse.db'));
    old.exec(LEGACY);
    old.exec(`
      INSERT INTO wallets VALUES ('a', 77, 't0', 't1');
      INSERT INTO payouts VALUES ('g1', 'a', 77, '{"finish":10,"win":10,"yatzy":3}', 't1');
      INSERT INTO inventory VALUES ('a', 'swamp', 40, 't1');
      INSERT INTO equipped VALUES ('a', 'brew', 'swamp');
      INSERT INTO boots (sha, version, started_at) VALUES ('abc', '1.0.0', 't0');
    `);
    expect(schemaVersion(old)).toBe(0);
    old.close();

    const db = openDatabase(dir);
    expect(schemaVersion(db)).toBe(MIGRATIONS.length);
    expect(getBalance(db, 'a')).toBe(77);
    expect(db.prepare('SELECT game_id, user_id, coins FROM payouts').all()).toEqual([
      { game_id: 'g1', user_id: 'a', coins: 77 },
    ]);
    expect(ownsItem(db, 'a', 'swamp')).toBe(true);
    expect(getEquipped(db, 'a')).toEqual({ brew: 'swamp' });
    expect(recordBoot(db, 'def', '1.0.1')).toBe(2);
    // The tables it did not have yet are there now, and a paid game stays paid.
    expect(getPowers(db, 'a')).toEqual({});
    expect(tableNames(db)).toEqual(expect.arrayContaining(['games', 'game_moves']));
    expect(payOut(db, 'g1', [{ userId: 'a', coins: 77, breakdown: pay }])).toBe(false);
    expect(getBalance(db, 'a')).toBe(77);
    db.close();
  });

  it('is idempotent: reopening changes nothing', () => {
    const dir = tempDir();
    const first = openDatabase(dir);
    payOut(first, 'g1', [{ userId: 'a', coins: 5, breakdown: pay }]);
    const version = schemaVersion(first);
    first.close();
    for (let i = 0; i < 3; i++) {
      const again = openDatabase(dir);
      expect(schemaVersion(again)).toBe(version);
      expect(getBalance(again, 'a')).toBe(5);
      again.close();
    }
  });

  it('runs only the migrations a database has not had', () => {
    const db = new DatabaseSync(path.join(tempDir(), 'rollhouse.db'));
    const ran: number[] = [];
    const steps = [1, 2, 3].map((n) => () => void ran.push(n));
    db.exec('PRAGMA user_version = 1');
    expect(migrate(db, steps)).toBe(3);
    expect(ran).toEqual([2, 3]);
    expect(migrate(db, steps)).toBe(3);
    expect(ran).toEqual([2, 3]);
    db.close();
  });

  it('rolls a failing migration back whole and keeps the version', () => {
    const db = new DatabaseSync(path.join(tempDir(), 'rollhouse.db'));
    const ran: string[] = [];
    const steps = [
      (d: DatabaseSync) => d.exec('CREATE TABLE one (x INTEGER)'),
      (d: DatabaseSync) => {
        d.exec('CREATE TABLE two (x INTEGER)');
        throw new Error('boom');
      },
      (d: DatabaseSync) => {
        ran.push('three');
        d.exec('CREATE TABLE three (x INTEGER)');
      },
    ];
    expect(() => migrate(db, steps)).toThrow('boom');
    expect(schemaVersion(db)).toBe(1);
    expect(db.isTransaction).toBe(false);
    expect(tableNames(db)).toEqual(['one']);
    expect(ran).toEqual([]);
    db.close();
  });

  it('throws, and leaves the version alone, when a real migration cannot run', () => {
    // An index already named `games` is in the way of migration 2's table.
    const dir = tempDir();
    const odd = new DatabaseSync(path.join(dir, 'rollhouse.db'));
    odd.exec('PRAGMA user_version = 1');
    odd.exec('CREATE TABLE other (x INTEGER); CREATE INDEX games ON other (x)');
    odd.close();
    expect(() => openDatabase(dir)).toThrow(/already an index named games/);
    const check = new DatabaseSync(path.join(dir, 'rollhouse.db'));
    expect(schemaVersion(check)).toBe(1);
    expect(tableNames(check)).toEqual(['other']);
    check.close();
  });

  it('leaves a database from a newer build alone, so a rollback still starts', () => {
    const dir = tempDir();
    const db = openDatabase(dir);
    db.exec(`PRAGMA user_version = ${MIGRATIONS.length + 5}`);
    db.close();
    const again = openDatabase(dir);
    expect(schemaVersion(again)).toBe(MIGRATIONS.length + 5);
    again.close();
  });
});

describe('saved games', () => {
  const setup: GameSetup = {
    players: 2,
    cardsPerPlayer: 1,
    playStyle: 'turns',
    multipliers: false,
    turnOrder: [0, 1],
  };
  const roll: Move = { type: 'roll', player: 0, values: [1, 2, 3, 4, 5] };
  const hold: Move = { type: 'hold', player: 0, die: 2, held: true };
  const game = (over: object = {}) => ({
    instanceId: 'inst',
    gameId: 'g1',
    setup,
    seats: [
      { user: { id: 'a', name: 'Madi', avatar: 'hash' }, tint: 'heather' as const },
      { user: { id: 'b', name: 'Mom', avatar: null }, tint: 'rose' as const },
    ],
    hostId: 'a',
    moves: [] as Move[],
    ...over,
  });
  const open = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rollhouse-db-'));
    dirs.push(dir);
    return { dir, db: openDatabase(dir) };
  };
  const count = (db: DatabaseSync, table: string) =>
    (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

  it('saves a game and loads it back, moves in order', () => {
    const { db } = open();
    expect(loadGame(db, 'inst')).toBeNull();
    saveGame(db, game({ moves: [roll] }));
    appendMove(db, 'inst', 1, hold);
    const saved = loadGame(db, 'inst')!;
    expect(saved).toMatchObject({
      gameId: 'g1',
      setup,
      hostId: 'a',
      moves: [roll, hold],
      seats: [
        { id: 'a', name: 'Madi', avatar: 'hash', tint: 'heather' },
        { id: 'b', name: 'Mom', avatar: null, tint: 'rose' },
      ],
    });
    expect(saved.updatedAt >= saved.createdAt).toBe(true);
    expect(loadGame(db, 'other')).toBeNull();
    db.close();
  });

  it('stamps every appended move as the latest activity', async () => {
    const { db } = open();
    saveGame(db, game());
    const before = loadGame(db, 'inst')!;
    await new Promise((r) => setTimeout(r, 5));
    appendMove(db, 'inst', 0, roll);
    const after = loadGame(db, 'inst')!;
    expect(after.updatedAt > before.updatedAt).toBe(true);
    expect(after.createdAt).toBe(before.createdAt);
    db.close();
  });

  it('replaces the instance game when a new one is saved, and leaves other instances alone', () => {
    const { db } = open();
    saveGame(db, game({ moves: [roll, hold] }));
    saveGame(db, game({ instanceId: 'other', gameId: 'g9', moves: [roll] }));
    saveGame(db, game({ gameId: 'g2', moves: [roll] }));
    expect(loadGame(db, 'inst')).toMatchObject({ gameId: 'g2', moves: [roll] });
    expect(loadGame(db, 'other')).toMatchObject({ gameId: 'g9', moves: [roll] });
    expect(count(db, 'games')).toBe(2);
    expect(count(db, 'game_moves')).toBe(2);
    db.close();
  });

  it('refuses to append to a game that is not saved, or the same move twice', () => {
    const { db } = open();
    // With foreign keys on, the missing game is refused by the moves table itself.
    expect(() => appendMove(db, 'inst', 0, roll)).toThrow();
    expect(db.isTransaction).toBe(false);
    expect(count(db, 'game_moves')).toBe(0);
    saveGame(db, game({ moves: [roll] }));
    expect(() => appendMove(db, 'inst', 0, roll)).toThrow();
    expect(db.isTransaction).toBe(false);
    expect(count(db, 'game_moves')).toBe(1);
    db.close();
  });

  it('refuses to stamp a game that is not saved', () => {
    const { db } = open();
    db.exec('PRAGMA foreign_keys = OFF');
    expect(() => appendMove(db, 'inst', 0, roll)).toThrow(/no saved game/);
    expect(count(db, 'game_moves')).toBe(0);
    db.close();
  });

  it('deletes a game with its moves', () => {
    const { db } = open();
    saveGame(db, game({ moves: [roll, hold] }));
    saveGame(db, game({ instanceId: 'other', moves: [roll] }));
    deleteGame(db, 'inst');
    expect(loadGame(db, 'inst')).toBeNull();
    expect(count(db, 'game_moves')).toBe(1);
    deleteGame(db, 'inst'); // nothing there is fine
    db.close();
  });

  it('purges only games last played before the cutoff', () => {
    const { db } = open();
    saveGame(db, game({ instanceId: 'old', moves: [roll, hold] }));
    saveGame(db, game({ instanceId: 'new', moves: [roll] }));
    db.prepare(
      "UPDATE games SET updated_at = '2020-01-01T00:00:00.000Z' WHERE instance_id = 'old'",
    ).run();
    expect(purgeGames(db, new Date('2021-01-01T00:00:00Z'))).toBe(1);
    expect(loadGame(db, 'old')).toBeNull();
    expect(loadGame(db, 'new')).not.toBeNull();
    expect(count(db, 'game_moves')).toBe(1);
    expect(purgeGames(db, new Date('2021-01-01T00:00:00Z'))).toBe(0);
    db.close();
  });

  it('throws on damaged rows instead of returning half a game', () => {
    const { db } = open();
    saveGame(db, game({ moves: [roll, hold] }));
    db.prepare('DELETE FROM game_moves WHERE idx = 0').run();
    expect(() => loadGame(db, 'inst')).toThrow(/missing/);
    saveGame(db, game({ moves: [roll] }));
    db.prepare("UPDATE game_moves SET move = '{nope'").run();
    expect(() => loadGame(db, 'inst')).toThrow();
    db.close();
  });

  it('survives the database being closed and reopened', () => {
    const { dir, db } = open();
    saveGame(db, game({ moves: [roll] }));
    db.close();
    const again = openDatabase(dir);
    expect(loadGame(again, 'inst')).toMatchObject({ gameId: 'g1', moves: [roll] });
    again.close();
  });
});
