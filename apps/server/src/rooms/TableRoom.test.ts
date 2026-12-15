import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Client, type Room } from '@colyseus/sdk';
import {
  cardOptions,
  computePayouts,
  type GameState,
  type Move,
  replay,
  type RollMove,
} from '@rollhouse/rules';
import {
  DEFAULT_SETTINGS,
  type ErrorMessage,
  type Lobby,
  type MoveMessage,
  type PayoutMessage,
  MSG_ERROR,
  MSG_TINT,
  MSG_HOLD,
  MSG_LOBBY,
  MSG_MOVE,
  MSG_PAYOUT,
  MSG_ROLL,
  MSG_SCORE,
  MSG_SETTINGS,
  MSG_SNAPSHOT,
  MSG_START,
  MSG_UNDO,
  MSG_BUY,
  MSG_BUY_POWER,
  MSG_USE_POWER,
  MSG_EQUIP,
  MSG_GOAL,
  MSG_END,
  MSG_REMATCH,
  MSG_NUDGE,
  MSG_NUDGED,
  MSG_SKIP,
  type NudgedMessage,
  MSG_REACT,
  MSG_REACTION,
  MSG_WALLET,
  type ReactionMessage,
  type SessionUser,
  shopEntry,
  type ShopEntry,
  type Snapshot,
  TABLE_ROOM,
  type WalletMessage,
} from '@rollhouse/shared';
import { getBalance, loadGame, openDatabase, payOut, saveGame } from '../db';
import { signSession } from '../session';
import { startTestServer, TEST_SECRET, type TestServer } from '../test-server';
import { mergeSettings, RESUME_WINDOW_MS } from './TableRoom';

let t: TestServer | undefined;
afterEach(async () => {
  await t?.close();
  t = undefined;
});

const until = async (check: () => boolean, what: string, ms = 3000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

/** A player's view of the table, kept the way the web client keeps it. */
class Player {
  snapshot: Snapshot | null = null;
  lobby: Lobby | null = null;
  moves: Move[] = [];
  errors: ErrorMessage[] = [];
  reactions: ReactionMessage[] = [];
  nudges: NudgedMessage[] = [];
  /** The latest payout message, once the game has been paid. */
  payout: PayoutMessage | null = null;
  /** This player's own account: from the snapshot, then every wallet message. */
  wallet: WalletMessage | null = null;
  wallets = 0;
  /** The tumble seed of each roll message, in order. */
  tumbles: (number | undefined)[] = [];
  constructor(
    readonly user: SessionUser,
    readonly room: Room,
  ) {
    room.onMessage(MSG_SNAPSHOT, (s: Snapshot) => {
      this.snapshot = s;
      this.lobby = s.lobby;
      this.moves = [...s.moves];
      this.wallet = s.wallet ?? null;
    });
    room.onMessage(MSG_WALLET, (w: WalletMessage) => {
      this.wallet = w;
      this.wallets++;
    });
    room.onMessage(MSG_LOBBY, (l: Lobby) => (this.lobby = l));
    room.onMessage(MSG_MOVE, (m: MoveMessage) => {
      expect(m.index).toBe(this.moves.length);
      this.moves.push(m.move);
      if (m.move.type === 'roll') this.tumbles.push(m.tumble);
    });
    room.onMessage(MSG_ERROR, (e: ErrorMessage) => this.errors.push(e));
    room.onMessage(MSG_REACTION, (r: ReactionMessage) => this.reactions.push(r));
    room.onMessage(MSG_NUDGED, (n: NudgedMessage) => this.nudges.push(n));
    room.onMessage(MSG_PAYOUT, (m: PayoutMessage) => (this.payout = m));
  }

  get game(): GameState {
    return replay(this.snapshot!.setup!, this.moves);
  }

  get seat(): number {
    return this.lobby!.seats.findIndex((s) => s.user.id === this.user.id);
  }

  /** Sends an intent and waits for the next move or error. */
  async act(type: string, body?: unknown): Promise<'move' | ErrorMessage> {
    const moves = this.moves.length;
    const errors = this.errors.length;
    this.room.send(type, body);
    await until(() => this.moves.length > moves || this.errors.length > errors, type);
    return this.errors.length > errors ? this.errors.at(-1)! : 'move';
  }

  async expectError(type: string, body?: unknown): Promise<string> {
    const result = await this.act(type, body);
    if (result === 'move') throw new Error(`${type} was accepted`);
    return result.code;
  }
}

async function join(
  name: string,
  instanceId = 'inst-1',
  id = `u-${name}`,
  extra: object = {},
): Promise<Player> {
  const user: SessionUser = { id, name, avatar: null };
  const room = await new Client(t!.baseUrl).joinOrCreate(TABLE_ROOM, {
    instanceId,
    session: signSession(user, TEST_SECRET),
    ...extra,
  });
  const p = new Player(user, room);
  await until(() => p.snapshot !== null, `${name}'s snapshot`);
  return p;
}

async function startGame(host: Player, others: Player[], settings: object) {
  host.room.send(MSG_SETTINGS, settings);
  await until(
    () => Object.entries(settings).every(([k, v]) => (host.lobby!.settings as never)[k] === v),
    'settings',
  );
  host.room.send(MSG_START);
  for (const p of [host, ...others]) await until(() => p.snapshot!.setup !== null, 'start');
}

/** Plays one turn: roll, then write the dice in the first box the rules allow. */
async function playTurn(p: Player) {
  expect(await p.act(MSG_ROLL)).toBe('move');
  const ps = p.game.players[p.seat]!;
  for (const [card, c] of ps.cards.entries()) {
    const option = cardOptions(c, ps.turn.dice!).options.find(
      (o) => o.allowed && c.boxes[o.box] === undefined,
    );
    if (option) {
      expect(await p.act(MSG_SCORE, { card, box: option.box })).toBe('move');
      return;
    }
  }
  throw new Error('no box to score');
}

describe('table room', () => {
  it('seats players in join order and makes the first the host', async () => {
    t = await startTestServer();
    const a = await join('Madi');
    const b = await join('Mom');
    await until(() => a.lobby!.seats.length === 2, 'second seat');
    expect(a.lobby!.hostId).toBe('u-Madi');
    expect(b.lobby!.seats.map((s) => s.user.name)).toEqual(['Madi', 'Mom']);
    expect(b.snapshot!.you.name).toBe('Mom');
    expect(b.snapshot!.sha).toBe('abc1234'); // the build the test server runs; stale clients reload
  });

  it('keeps separate tables for separate Activity instances', async () => {
    t = await startTestServer();
    const a = await join('Madi', 'inst-1');
    const b = await join('Mom', 'inst-2');
    expect(a.room.roomId).not.toBe(b.room.roomId);
    expect(b.lobby!.hostId).toBe('u-Mom');
  });

  it('refuses a missing or forged session', async () => {
    t = await startTestServer();
    const client = new Client(t.baseUrl);
    await expect(client.joinOrCreate(TABLE_ROOM, { instanceId: 'x' })).rejects.toThrow();
    const forged = signSession({ id: 'u', name: 'u', avatar: null }, 'z'.repeat(32));
    await expect(
      client.joinOrCreate(TABLE_ROOM, { instanceId: 'x', session: forged }),
    ).rejects.toThrow();
  });

  it('only lets the host change settings or start', async () => {
    t = await startTestServer();
    const a = await join('Madi');
    const b = await join('Mom');
    expect(await b.expectError(MSG_START)).toBe('NOT_HOST');
    expect(await b.expectError(MSG_SETTINGS, { cardsPerPlayer: 2 })).toBe('NOT_HOST');
    expect(await a.expectError(MSG_SETTINGS, { cardsPerPlayer: 9 })).toBe('BAD_INTENT');
    expect(await a.expectError(MSG_ROLL)).toBe('NOT_STARTED');
  });

  it('passes the host on when the host leaves the lobby', async () => {
    t = await startTestServer();
    const a = await join('Madi');
    const b = await join('Mom');
    await a.room.leave();
    await until(() => b.lobby!.seats.length === 1, 'seat freed');
    expect(b.lobby!.hostId).toBe('u-Mom');
  });

  it('enforces turn order and rolls exactly the free dice', async () => {
    t = await startTestServer();
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1, playStyle: 'turns', turnOrder: 'fixed' });
    expect(b.snapshot!.setup!.turnOrder).toEqual([0, 1]);

    expect(await b.expectError(MSG_ROLL)).toBe('NOT_YOUR_TURN');
    expect(await a.act(MSG_ROLL)).toBe('move');
    expect((a.moves.at(-1) as RollMove).values).toHaveLength(5);
    await a.act(MSG_HOLD, { die: 0, held: true });
    await a.act(MSG_HOLD, { die: 3, held: true });
    expect(await a.act(MSG_ROLL)).toBe('move');
    expect((a.moves.at(-1) as RollMove).values).toHaveLength(3);
    // b saw the same log.
    await until(() => b.moves.length === a.moves.length, 'b catches up');
    expect(b.moves).toEqual(a.moves);
    // Every roll carries a tumble seed, the same for everyone watching.
    expect(a.tumbles).toHaveLength(2);
    for (const seed of a.tumbles) expect(Number.isInteger(seed)).toBe(true);
    expect(b.tumbles).toEqual(a.tumbles);
    expect(await a.expectError(MSG_HOLD, { die: 7, held: true })).toBe('BAD_DIE');
    expect(await a.expectError(MSG_SCORE, { card: 0, box: 'nope' })).toBe('BAD_INTENT');
  });

  it('lets a player take back a score until the next roll', async () => {
    t = await startTestServer();
    const a = await join('Madi');
    await startGame(a, [], { cardsPerPlayer: 1, playStyle: 'turns' });
    await a.act(MSG_ROLL);
    await a.act(MSG_SCORE, { card: 0, box: 'chance' });
    expect(await a.act(MSG_UNDO)).toBe('move');
    expect(a.game.players[0]!.cards[0]!.boxes.chance).toBeUndefined();
    expect(await a.expectError(MSG_UNDO)).toBe('NOTHING_TO_UNDO');
  });

  it('gives a rejoining player the same seat and the full log', async () => {
    t = await startTestServer();
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1, playStyle: 'turns' });
    await playTurn(a);
    await b.room.leave();
    await until(() => a.lobby!.seats[1]!.connected === false, 'Mom shown away');
    expect(a.lobby!.seats).toHaveLength(2);

    const back = await join('Mom');
    expect(back.seat).toBe(1);
    expect(back.moves).toEqual(a.moves);
    await until(() => a.lobby!.seats[1]!.connected, 'Mom shown back');
    await playTurn(back);
  });

  it('gives each seat its own tint, honoring the pick when it is free', async () => {
    t = await startTestServer();
    const a = await join('Madi', 'inst-1', 'u-Madi', { tint: 'heather' });
    const b = await join('Mom', 'inst-1', 'u-Mom', { tint: 'primrose' });
    const c = await join('Mema', 'inst-1', 'u-Mema', { tint: 'heather' });
    const d = await join('Kid', 'inst-1', 'u-Kid', { tint: 'mud' });
    await until(() => a.lobby!.seats.length === 4, 'four seats');
    expect(a.lobby!.seats.map((s) => s.tint)).toEqual(['heather', 'primrose', 'rose', 'seaglass']);

    // Changing tint: a free pick applies; a taken one leaves the tint as it was.
    c.room.send(MSG_TINT, { tint: 'walnut' });
    await until(() => a.lobby!.seats[2]!.tint === 'walnut', 'walnut');
    d.room.send(MSG_TINT, { tint: 'heather' });
    d.room.send(MSG_TINT, { tint: 'marigold' });
    await until(() => a.lobby!.seats[3]!.tint === 'marigold', 'marigold');
    expect(a.lobby!.seats.map((s) => s.tint)).toEqual([
      'heather',
      'primrose',
      'walnut',
      'marigold',
    ]);
    expect(await d.expectError(MSG_TINT, { tint: 'mud' })).toBe('BAD_INTENT');

    // A dropped seat frees its tint; a rejoin whose pick is taken gets the first free one.
    await b.room.leave();
    const b2 = await join('Mom', 'inst-1', 'u-Mom', { tint: 'walnut' });
    expect(b2.lobby!.seats.find((s) => s.user.id === 'u-Mom')!.tint).toBe('rose');
    // After the start, tints are locked.
    await startGame(a, [b2, c, d], {});
    expect(await a.expectError(MSG_TINT, { tint: 'primrose' })).toBe('STARTED');
  });

  it('sends a sticker to everyone at the table, one per person per cooldown', async () => {
    t = await startTestServer();
    const a = await join('Madi');
    const b = await join('Mom');
    a.room.send(MSG_REACT, { sticker: 'ooglyBoogly' });
    await until(() => a.reactions.length === 1 && b.reactions.length === 1, 'the sticker');
    expect(b.reactions[0]).toEqual({ id: 1, userId: 'u-Madi', sticker: 'ooglyBoogly' });

    // A second one straight away is dropped; someone else's still goes through.
    a.room.send(MSG_REACT, { sticker: 'heart' });
    b.room.send(MSG_REACT, { sticker: 'steamingGarbage' });
    await until(() => a.reactions.length === 2, "Mom's sticker");
    await new Promise((r) => setTimeout(r, 100));
    expect(a.reactions.map((r) => r.sticker)).toEqual(['ooglyBoogly', 'steamingGarbage']);

    expect(await a.expectError(MSG_REACT, { sticker: 'confetti' })).toBe('BAD_INTENT');
  });

  describe('nudges', () => {
    const settle = () => new Promise((r) => setTimeout(r, 100));

    it('refuses a nudge before the player has been idle long enough', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 60_000 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      // Madi is up; Mom's nudge is too early.
      expect(await b.expectError(MSG_NUDGE)).toBe('TOO_SOON');
      await settle();
      expect(a.nudges).toEqual([]);
    });

    it('lets a waiting player nudge whoever is up once the delay has passed', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 0 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      b.room.send(MSG_NUDGE);
      await until(() => a.nudges.length === 1 && b.nudges.length === 1, 'the nudge');
      expect(a.nudges[0]).toEqual({ id: 1, fromUserId: 'u-Mom', toUserId: 'u-Madi' });
    });

    it('does not let the player who is up, or a spectator, nudge', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 0 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      const c = await join('Mema');
      expect(await c.expectError(MSG_NUDGE)).toBe('NOT_SEATED');
      a.room.send(MSG_NUDGE); // nobody else is up to nudge
      await settle();
      expect(b.nudges).toEqual([]);
      expect(c.nudges).toEqual([]);
    });

    it('is not available before the game starts', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 0 } });
      const a = await join('Madi');
      expect(await a.expectError(MSG_NUDGE)).toBe('NOT_STARTED');
    });

    it('restarts the clock when a turn passes', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 400 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      await new Promise((r) => setTimeout(r, 450));
      await playTurn(a);
      // It is Mom's turn now, and it only just began.
      expect(await a.expectError(MSG_NUDGE)).toBe('TOO_SOON');
    });

    it('allows one nudge per sender and per target in the cooldown', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 0, nudgeCooldownMs: 400 } });
      const a = await join('Madi');
      const b = await join('Mom');
      const c = await join('Mema');
      await startGame(a, [b, c], { cardsPerPlayer: 1 });
      b.room.send(MSG_NUDGE);
      await until(() => a.nudges.length === 1, 'the first nudge');
      b.room.send(MSG_NUDGE); // same sender
      c.room.send(MSG_NUDGE); // same target
      await settle();
      expect(a.nudges).toHaveLength(1);
      await new Promise((r) => setTimeout(r, 400));
      c.room.send(MSG_NUDGE);
      await until(() => a.nudges.length === 2, 'a nudge after the cooldown');
      expect(a.nudges[1]).toMatchObject({ fromUserId: 'u-Mema', toUserId: 'u-Madi' });
    });

    it('in Play together nudges everyone who still has boxes and has been idle', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 0 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1, playStyle: 'together' });
      a.room.send(MSG_NUDGE);
      await until(() => b.nudges.length === 1, 'the nudge');
      expect(b.nudges[0]).toMatchObject({ fromUserId: 'u-Madi', toUserId: 'u-Mom' });
      await settle();
      expect(a.nudges).toHaveLength(1); // only Mom was nudged
    });
  });

  describe('skipping a stalled turn', () => {
    const settle = () => new Promise((r) => setTimeout(r, 100));

    it('is the host’s to give, and not before the game starts', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 0 } });
      const a = await join('Madi');
      const b = await join('Mom');
      expect(await a.expectError(MSG_SKIP)).toBe('NOT_STARTED');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      await playTurn(a);
      // Mom is up and idle, but Mom is not the host.
      expect(await b.expectError(MSG_SKIP)).toBe('NOT_HOST');
      const c = await join('Mema');
      expect(await c.expectError(MSG_SKIP)).toBe('NOT_HOST');
      await settle();
      expect(a.game.pointer).toBe(1);
    });

    it('is refused while the player who is up is here and has not been idle long', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 60_000 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      await playTurn(a);
      expect(await a.expectError(MSG_SKIP)).toBe('TOO_SOON');
      expect(a.game.pointer).toBe(1);
    });

    it('is allowed once the player has been idle as long as a nudge waits', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 250 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      await playTurn(a);
      expect(await a.expectError(MSG_SKIP)).toBe('TOO_SOON');
      await new Promise((r) => setTimeout(r, 300));
      expect(await a.act(MSG_SKIP)).toBe('move');
      expect(a.moves.at(-1)).toEqual({ type: 'skip', player: 1 });
      await until(() => b.moves.length === a.moves.length, 'the skip reaching Mom');
      expect(b.game.pointer).toBe(0);
    });

    it('is allowed at once when the player who is up has left the table', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 60_000 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      await playTurn(a);
      expect(await a.expectError(MSG_SKIP)).toBe('TOO_SOON');
      await b.room.leave();
      await until(() => a.lobby!.seats[1]!.connected === false, 'Mom to be away');
      expect(await a.act(MSG_SKIP)).toBe('move');
      // Mom's seat is still hers, and the turn is back with Madi.
      expect(a.lobby!.seats).toHaveLength(2);
      expect(a.game.pointer).toBe(0);
    });

    it('passes the turn on without scoring, and the seat gets another turn later', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 0 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      await playTurn(a);
      expect(await b.act(MSG_ROLL)).toBe('move');
      expect(await a.act(MSG_SKIP)).toBe('move');
      await until(() => b.moves.length === a.moves.length, 'the skip reaching Mom');
      expect(b.game.players[1]!.turn).toEqual({
        dice: null,
        held: [false, false, false, false, false],
        rolls: 0,
      });
      expect(b.game.players[1]!.cards[0]!.boxes).toEqual({});
      expect(b.game.pointer).toBe(0);
      // Madi plays on, then Mom is up again with her boxes still open.
      await playTurn(a);
      expect(a.game.pointer).toBe(1);
      expect(a.game.finished).toBe(false);
    });

    it('skips the seat the host meant, and nobody else if the turn has moved on', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 0 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      await playTurn(a);
      // Madi meant Madi's own turn, which is already over: Mom is up now.
      expect(await a.expectError(MSG_SKIP, { player: 0 })).toBe('NOT_YOUR_TURN');
      expect(a.game.pointer).toBe(1);
      expect(await a.act(MSG_SKIP, { player: 1 })).toBe('move');
      expect(a.game.pointer).toBe(0);
    });

    it('cannot be used by the host on their own turn', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 0 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      expect(await a.expectError(MSG_SKIP)).toBe('BAD_INTENT');
      await settle();
      expect(a.moves).toEqual([]);
    });

    it('is only for Take turns, and only while the game is on', async () => {
      t = await startTestServer({}, { table: { nudgeAfterMs: 0 } });
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1, playStyle: 'together' });
      expect(await a.expectError(MSG_SKIP)).toBe('NOT_TAKE_TURNS');

      const instance = 'inst-2';
      const c = await join('Gran', instance);
      await startGame(c, [], { cardsPerPlayer: 1 });
      expect(await c.act(MSG_END)).toBe('move');
      expect(await c.expectError(MSG_SKIP)).toBe('GAME_OVER');
    });
  });

  describe('ending a game early', () => {
    it('is the host’s to do, and not before the game starts', async () => {
      t = await startTestServer();
      const a = await join('Madi');
      const b = await join('Mom');
      expect(await a.expectError(MSG_END)).toBe('NOT_STARTED');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      expect(await b.expectError(MSG_END)).toBe('NOT_HOST');
      const c = await join('Mema');
      expect(await c.expectError(MSG_END)).toBe('NOT_HOST');
      expect(a.moves).toEqual([]);
    });

    it('finishes the game for everyone with the scores as they stand, at any point', async () => {
      t = await startTestServer();
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      await playTurn(a);
      expect(await b.act(MSG_ROLL)).toBe('move'); // Mom is mid-turn
      const c = await join('Mema');
      expect(await a.act(MSG_END)).toBe('move');
      await until(() => b.game.finished && c.game.finished, 'the end for everyone');
      expect(b.moves.at(-1)).toEqual({ type: 'end', player: 0 });
      expect(b.game.abandoned).toBe(true);
      expect(b.game.players[0]!.cards[0]!.boxes).toEqual(a.game.players[0]!.cards[0]!.boxes);
      // Over means over, and it cannot be ended twice.
      expect(await a.expectError(MSG_END)).toBe('GAME_OVER');
      expect(await b.expectError(MSG_ROLL)).toBe('GAME_OVER');
      // Someone arriving later sees the same result.
      const late = await join('Gran');
      expect(late.game.abandoned).toBe(true);
    });
  });

  describe('playing again', () => {
    /** Waits until `p` has been sent back to the lobby. */
    const reopened = (p: Player) => until(() => p.snapshot!.setup === null, 'the lobby again');

    it('is refused before a game is over, to watchers, and to players while the host is here', async () => {
      t = await startTestServer();
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      expect(await a.expectError(MSG_REMATCH)).toBe('STARTED');
      const c = await join('Mema');
      expect(await a.act(MSG_END)).toBe('move');
      await until(() => b.game.finished && c.game.finished, 'the end');
      expect(await b.expectError(MSG_REMATCH)).toBe('NOT_HOST');
      expect(await c.expectError(MSG_REMATCH)).toBe('NOT_SEATED');
      expect(a.snapshot!.setup).not.toBeNull();
    });

    it('opens the lobby with the same people, seats the watchers, and plays a fresh game', async () => {
      t = await startTestServer();
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      await playTurn(a);
      const c = await join('Mema', 'inst-1', 'u-Mema', { tint: 'walnut' });
      expect(await a.act(MSG_END)).toBe('move');

      a.room.send(MSG_REMATCH);
      for (const p of [a, b, c]) await reopened(p);
      expect(a.lobby!.started).toBe(false);
      expect(a.lobby!.hostId).toBe('u-Madi');
      expect(a.lobby!.settings.cardsPerPlayer).toBe(1);
      expect(a.lobby!.seats.map((s) => s.user.name)).toEqual(['Madi', 'Mom', 'Mema']);
      expect(a.lobby!.seats[2]!.tint).toBe('walnut');
      expect(a.lobby!.spectators).toEqual([]);

      await startGame(a, [b, c], {});
      for (const p of [a, b, c]) {
        expect(p.moves).toEqual([]);
        expect(p.game.finished).toBe(false);
      }
      await playTurn(a);
    });

    it('lets a player do it once the host has left, and makes them the host', async () => {
      t = await startTestServer();
      const a = await join('Madi');
      const b = await join('Mom');
      await startGame(a, [b], { cardsPerPlayer: 1 });
      expect(await a.act(MSG_END)).toBe('move');
      await until(() => b.game.finished, 'the end');
      await a.room.leave();
      await until(() => b.lobby!.seats[0]!.connected === false, 'the host gone');

      b.room.send(MSG_REMATCH);
      await reopened(b);
      expect(b.lobby!.seats.map((s) => s.user.name)).toEqual(['Mom']);
      expect(b.lobby!.hostId).toBe('u-Mom');
    });
  });

  it('seats late arrivals as spectators who cannot act', async () => {
    t = await startTestServer();
    const a = await join('Madi');
    await startGame(a, [], { cardsPerPlayer: 1 });
    const c = await join('Mema');
    expect(c.lobby!.spectators.map((s) => s.name)).toEqual(['Mema']);
    expect(c.seat).toBe(-1);
    expect(await c.expectError(MSG_ROLL)).toBe('NOT_SEATED');
  });

  it('shuffles the turn order when asked', async () => {
    t = await startTestServer();
    const players = [await join('A')];
    for (const n of ['B', 'C', 'D', 'E', 'F']) players.push(await join(n));
    await startGame(players[0]!, players.slice(1), { turnOrder: 'random' });
    expect([...players[0]!.snapshot!.setup!.turnOrder].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it.each(['turns', 'together'] as const)('plays a full 1-card game (%s)', async (playStyle) => {
    t = await startTestServer();
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1, playStyle });
    for (let turn = 0; turn < 13; turn++) {
      if (playStyle === 'turns') {
        await playTurn(a);
        await playTurn(b);
      } else {
        await Promise.all([playTurn(a), playTurn(b)]);
      }
    }
    await until(() => a.moves.length === b.moves.length, 'logs match');
    expect(a.game.finished).toBe(true);
    expect(b.game.finished).toBe(true);
    expect(await a.expectError(MSG_ROLL)).toBe('GAME_OVER');
  });

  it('closes an empty table after the timeout', async () => {
    t = await startTestServer({}, { table: { emptyTimeoutMs: 100 } });
    const a = await join('Madi');
    await startGame(a, [], { cardsPerPlayer: 1 });
    const firstRoom = a.room.roomId;
    await a.room.leave();
    await new Promise((r) => setTimeout(r, 300));
    const again = await join('Madi');
    expect(again.room.roomId).not.toBe(firstRoom);
    expect(again.snapshot!.setup).toBeNull();
  });

  it('keeps an empty table open within the timeout', async () => {
    t = await startTestServer();
    const a = await join('Madi');
    await startGame(a, [], { cardsPerPlayer: 1 });
    await a.room.leave();
    const again = await join('Madi');
    expect(again.room.roomId).toBe(a.room.roomId);
    expect(again.snapshot!.setup).not.toBeNull();
  });
});

describe('mergeSettings', () => {
  it('accepts valid fields and rejects anything else', () => {
    expect(mergeSettings(DEFAULT_SETTINGS, { multipliers: true })).toEqual({
      ...DEFAULT_SETTINGS,
      multipliers: true,
    });
    for (const bad of [
      null,
      [],
      { cardsPerPlayer: 0 },
      { cardsPerPlayer: 6 },
      { cardsPerPlayer: 2.5 },
      { playStyle: 'solo' },
      { multipliers: 'yes' },
      { turnOrder: 'alpha' },
      { hostId: 'me' },
    ]) {
      expect(mergeSettings(DEFAULT_SETTINGS, bad)).toBeNull();
    }
  });
});

describe('coin payouts', () => {
  const dirs: string[] = [];
  const dbs: DatabaseSync[] = [];
  afterEach(() => {
    for (const db of dbs.splice(0)) {
      try {
        db.close();
      } catch {
        // a test closed it on purpose
      }
    }
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const openDb = () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rollhouse-pay-'));
    dirs.push(dir);
    const db = openDatabase(dir);
    dbs.push(db);
    return db;
  };
  const withDb = async (db: DatabaseSync, table: object = {}) => {
    t = await startTestServer({}, { db, table });
  };
  const payouts = (db: DatabaseSync) =>
    db.prepare('SELECT game_id, user_id, coins FROM payouts ORDER BY user_id').all() as {
      game_id: string;
      user_id: string;
      coins: number;
    }[];
  const playerRows = (db: DatabaseSync) => db.prepare('SELECT user_id FROM wallets').all();
  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  /** Plays a 1-card game to the end, one 13-turn pass for everyone. */
  async function playOut(players: Player[], style: 'turns' | 'together' = 'turns') {
    for (let turn = 0; turn < 13; turn++) {
      if (style === 'turns') for (const p of players) await playTurn(p);
      else await Promise.all(players.map((p) => playTurn(p)));
    }
    await until(() => players.every((p) => p.moves.length === players[0]!.moves.length), 'logs');
  }

  it('pays every seat once, the winner a bonus, and names the game with a UUID', async () => {
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1 });
    await playOut([a, b]);
    expect(a.game.finished).toBe(true);

    const expected = computePayouts(a.game);
    const rows = payouts(db);
    expect(rows.map((r) => r.user_id)).toEqual(['u-Madi', 'u-Mom']);
    expect(rows.map((r) => r.coins)).toEqual([expected[a.seat]!.total, expected[b.seat]!.total]);
    expect(rows.every((r) => UUID.test(r.game_id))).toBe(true);
    expect(new Set(rows.map((r) => r.game_id)).size).toBe(1);
    expect(getBalance(db, 'u-Madi')).toBe(expected[a.seat]!.total);
    expect(getBalance(db, 'u-Mom')).toBe(expected[b.seat]!.total);
    // Finishing pays everyone; the winner(s) get more than a plain finish.
    const finish = expected[0]!.breakdown.finish;
    expect(Math.max(...rows.map((r) => r.coins))).toBeGreaterThan(finish);
  });

  it('gives each game its own id', async () => {
    const db = openDb();
    await withDb(db);
    for (const table of ['inst-1', 'inst-2']) {
      const a = await join('Madi', table);
      await startGame(a, [], { cardsPerPlayer: 1 });
      await playOut([a]);
    }
    const rows = payouts(db);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.game_id)).size).toBe(2);
    expect(rows.every((r) => UUID.test(r.game_id))).toBe(true);
    expect(getBalance(db, 'u-Madi')).toBe(2); // a solo game pays a flat 1 coin
  });

  it('pays the next game too, under its own id', async () => {
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    await startGame(a, [], { cardsPerPlayer: 1 });
    await playOut([a]);
    await until(() => a.payout !== null, 'the first payout');
    a.room.send(MSG_REMATCH);
    await until(() => a.snapshot!.setup === null, 'the lobby again');
    expect(a.snapshot!.payout).toBeUndefined();
    await startGame(a, [], {});
    await playOut([a]);
    await until(() => getBalance(db, 'u-Madi') === 2, 'the second payout');
    expect(new Set(payouts(db).map((r) => r.game_id)).size).toBe(2);
  });

  it('pays spectators nothing', async () => {
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1 });
    const c = await join('Mema');
    expect(c.seat).toBe(-1);
    await playOut([a, b]);
    expect(payouts(db).map((r) => r.user_id)).toEqual(['u-Madi', 'u-Mom']);
    expect(playerRows(db)).toHaveLength(2);
    expect(getBalance(db, 'u-Mema')).toBe(0);
  });

  it('pays guests nothing unless guest payouts are on, and then creates no player row', async () => {
    const db = openDb();
    await withDb(db);
    const g = await join('Gus', 'inst-1', 'guest-gus');
    await startGame(g, [], { cardsPerPlayer: 1 });
    await playOut([g]);
    expect(payouts(db)).toEqual([]);
    expect(playerRows(db)).toEqual([]);
    await t!.close();
    t = undefined;

    const dev = openDb();
    await withDb(dev, { guestPayouts: true });
    const h = await join('Hal', 'inst-1', 'guest-hal');
    await startGame(h, [], { cardsPerPlayer: 1 });
    await playOut([h]);
    expect(payouts(dev).map((r) => r.user_id)).toEqual(['guest-hal']);
    expect(getBalance(dev, 'guest-hal')).toBe(1);
  });

  it('pays nothing for a game that is not finished', async () => {
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1 });
    for (let i = 0; i < 3; i++) {
      await playTurn(a);
      await playTurn(b);
    }
    expect(a.game.finished).toBe(false);
    expect(payouts(db)).toEqual([]);
    expect(playerRows(db)).toEqual([]);
  });

  it('still pays a seat whose player is disconnected when the game ends', async () => {
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1, playStyle: 'together' });
    for (let turn = 0; turn < 13; turn++) await playTurn(b);
    await b.room.leave();
    await until(() => !a.lobby!.seats[1]!.connected, 'Mom to be gone');
    for (let turn = 0; turn < 13; turn++) await playTurn(a);
    await until(() => payouts(db).length === 2, 'both seats paid');
    expect(payouts(db).map((r) => r.user_id)).toEqual(['u-Madi', 'u-Mom']);
  });

  it('lets no client message create or change a payout', async () => {
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    await startGame(a, [], { cardsPerPlayer: 1 });
    // The server has no payout messages, and drops a client that invents one.
    for (const type of ['payout', 'coins', 'pay', 'balance']) {
      const eve = await join('Eve', 'inst-1', `u-eve-${type}`);
      eve.room.send(type, { userId: 'u-Madi', coins: 999 });
      await until(() => eve.room.connection.isOpen === false, `${type} to be refused`);
    }
    expect(getBalance(db, 'u-Madi')).toBe(0);
    expect(payouts(db)).toEqual([]);
    await playOut([a]);
    expect(payouts(db).map((r) => [r.user_id, r.coins])).toEqual([['u-Madi', 1]]);
  });

  it('keeps balances across a server restart', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rollhouse-pay-'));
    dirs.push(dir);
    const first = openDatabase(dir);
    await withDb(first);
    const a = await join('Madi');
    await startGame(a, [], { cardsPerPlayer: 1 });
    await playOut([a]);
    expect(getBalance(first, 'u-Madi')).toBe(1);
    await t!.close();
    t = undefined;
    first.close();

    // A new server on the same data directory, as after a deploy or a crash.
    const second = openDatabase(dir);
    dbs.push(second);
    await withDb(second);
    expect(getBalance(second, 'u-Madi')).toBe(1);
    const again = await join('Madi', 'inst-2');
    await startGame(again, [], { cardsPerPlayer: 1 });
    await playOut([again]);
    expect(getBalance(second, 'u-Madi')).toBe(2);
    expect(payouts(second)).toHaveLength(2);
  });

  it('tells every client what was earned, and each their own balance', async () => {
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1 });
    const c = await join('Mema');
    await playOut([a, b]);
    await until(() => [a, b, c].every((p) => p.payout !== null), 'the payout message');

    const expected = computePayouts(a.game);
    const bySeat = (seat: number) => ({
      userId: seat === a.seat ? 'u-Madi' : 'u-Mom',
      coins: expected[seat]!.total,
      ...expected[seat]!.breakdown,
    });
    const seats = [bySeat(a.seat), bySeat(b.seat)].sort((x, y) => x.userId.localeCompare(y.userId));
    for (const p of [a, b, c]) {
      expect([...p.payout!.seats].sort((x, y) => x.userId.localeCompare(y.userId))).toEqual(seats);
    }
    expect(a.payout!.balance).toBe(getBalance(db, 'u-Madi'));
    expect(b.payout!.balance).toBe(getBalance(db, 'u-Mom'));
    // A spectator sees what everyone earned but has no balance of their own.
    expect(c.payout!.balance).toBeNull();
  });

  it('puts the payout in the snapshot of anyone who joins or comes back later', async () => {
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1 });
    await playOut([a, b]);
    await until(() => a.payout !== null && b.payout !== null, 'the payout message');

    const back = await join('Madi'); // the same player, on a new device
    expect(back.snapshot!.payout).toEqual(a.payout);
    const late = await join('Gran');
    expect(late.snapshot!.payout!.balance).toBeNull();
    expect(late.snapshot!.payout!.seats).toEqual(a.payout!.seats);
  });

  it('pays nothing when the host ends the game early, and sends no coin messages', async () => {
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1 });
    await playTurn(a);
    await playTurn(b);
    const wallets = [a.wallets, b.wallets];
    expect(await a.act(MSG_END)).toBe('move');
    await until(() => b.game.finished, 'the end');
    await new Promise((r) => setTimeout(r, 100));
    expect(a.game.abandoned).toBe(true);
    expect(payouts(db)).toEqual([]);
    expect(playerRows(db)).toEqual([]);
    expect(getBalance(db, 'u-Madi')).toBe(0);
    expect(a.payout).toBeNull();
    expect(b.payout).toBeNull();
    expect([a.wallets, b.wallets]).toEqual(wallets);
    expect((await join('Late')).snapshot!.payout).toBeUndefined();
  });

  it('sends no payout before the game is finished', async () => {
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1 });
    await playTurn(a);
    await playTurn(b);
    expect(a.payout).toBeNull();
    expect((await join('Gran')).snapshot!.payout).toBeUndefined();
  });

  it('sends no payout when nobody was paid', async () => {
    const db = openDb();
    await withDb(db);
    const g = await join('Gus', 'inst-1', 'guest-gus');
    await startGame(g, [], { cardsPerPlayer: 1 });
    await playOut([g]);
    await new Promise((r) => setTimeout(r, 50));
    expect(g.payout).toBeNull();
    expect((await join('Hal', 'inst-1', 'guest-hal')).snapshot!.payout).toBeUndefined();
  });

  it('ends the game normally, and logs, when the payout cannot be recorded', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const db = openDb();
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], { cardsPerPlayer: 1 });
    db.close();
    await playOut([a, b]);
    expect(a.game.finished).toBe(true);
    expect(b.game.finished).toBe(true);
    expect(a.errors).toEqual([]);
    expect(a.payout).toBeNull();
    expect(b.payout).toBeNull();
    expect((await join('Late')).snapshot!.payout).toBeUndefined();
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/payout failed/), expect.anything());
  });
});

describe('the shop', () => {
  const dirs: string[] = [];
  const dbs: DatabaseSync[] = [];
  afterEach(() => {
    for (const db of dbs.splice(0)) {
      try {
        db.close();
      } catch {
        // a test closed it on purpose
      }
    }
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });
  const breakdown = { finish: 10, win: 0, yatzy: 0 };
  /** A database where `u-Madi` has earned `coins`. */
  const openDb = (coins = 100) => {
    const dir = mkdtempSync(path.join(tmpdir(), 'rollhouse-shop-'));
    dirs.push(dir);
    const db = openDatabase(dir);
    dbs.push(db);
    if (coins > 0) payOut(db, 'seed', [{ userId: 'u-Madi', coins, breakdown }]);
    return db;
  };
  const withDb = async (db: DatabaseSync, table: object = {}, env: NodeJS.ProcessEnv = {}) => {
    t = await startTestServer(env, { db, table });
  };
  const own = (db: DatabaseSync, userId: string, itemId: string) =>
    db.prepare("INSERT INTO inventory VALUES (?, ?, 40, 'seed')").run(userId, itemId);

  /** Sends a shop message and waits for the wallet (and any error) that answers it. */
  async function shop(p: Player, type: string, body?: unknown) {
    const wallets = p.wallets;
    const errors = p.errors.length;
    p.room.send(type, body);
    await until(() => p.wallets > wallets, `${type} to be answered`);
    return { wallet: p.wallet!, error: p.errors.length > errors ? p.errors.at(-1)! : null };
  }

  it('sends each player their own wallet when they join', async () => {
    const db = openDb(100);
    own(db, 'u-Madi', 'violetMurk');
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    expect(a.wallet).toEqual({
      balance: 100,
      owned: ['violetMurk'],
      equipped: {},
      goal: null,
      powers: {},
      canBuy: true,
    });
    expect(b.wallet).toEqual({
      balance: 0,
      owned: [],
      equipped: {},
      goal: null,
      powers: {},
      canBuy: true,
    });
  });

  it('buys at the catalog price, whatever price the client claims', async () => {
    const db = openDb(100);
    await withDb(db);
    const a = await join('Madi');
    const { wallet, error } = await shop(a, MSG_BUY, { item: 'violetMurk', price: 1, user: 'x' });
    expect(error).toBeNull();
    expect(wallet).toMatchObject({ balance: 60, owned: ['violetMurk'] });
    expect(getBalance(db, 'u-Madi')).toBe(60);
  });

  it('never charges twice for a retry, and says so', async () => {
    const db = openDb(100);
    await withDb(db);
    const a = await join('Madi');
    await shop(a, MSG_BUY, { item: 'violetMurk' });
    for (let i = 0; i < 2; i++) {
      const { wallet, error } = await shop(a, MSG_BUY, { item: 'violetMurk' });
      expect(error?.code).toBe('ALREADY_OWNED');
      expect(wallet.balance).toBe(60);
    }
    expect(getBalance(db, 'u-Madi')).toBe(60);
  });

  /** The real catalog, except that these two items are coming soon whatever the catalog says today. */
  const soonLookup = (id: unknown): ShopEntry | undefined => {
    const e = shopEntry(id);
    return e && ['bone', 'ghostParade'].includes(e.id) ? { ...e, available: false } : e;
  };

  it('refuses what is coming soon, unknown, unaffordable or malformed', async () => {
    const db = openDb(50);
    await withDb(db, { shopLookup: soonLookup });
    const a = await join('Madi');
    const codes: string[] = [];
    for (const body of [
      { item: 'bone' },
      { item: 'ghostParade' },
      { item: 'nothing' },
      { item: 5 },
      {},
      'violetMurk',
      null,
    ]) {
      codes.push((await shop(a, MSG_BUY, body)).error!.code);
    }
    expect(codes).toEqual([
      'NOT_AVAILABLE',
      'NOT_AVAILABLE',
      'UNKNOWN_ITEM',
      'UNKNOWN_ITEM',
      'UNKNOWN_ITEM',
      'UNKNOWN_ITEM',
      'UNKNOWN_ITEM',
    ]);
    await shop(a, MSG_BUY, { item: 'violetMurk' });
    const poor = await shop(a, MSG_BUY, { item: 'obsidian' });
    expect(poor.error?.code).toBe('NOT_ENOUGH_COINS');
    expect(getBalance(db, 'u-Madi')).toBe(10);
  });

  it('tells every device of a player, and nobody else', async () => {
    const db = openDb(100);
    await withDb(db);
    const phone = await join('Madi', 'inst-1', 'u-Madi');
    const laptop = await join('Madi', 'inst-1', 'u-Madi');
    const mom = await join('Mom');
    const before = mom.wallets;
    await shop(phone, MSG_BUY, { item: 'violetMurk' });
    await until(() => laptop.wallet?.balance === 60, 'the second device to hear');
    expect(laptop.wallet!.owned).toEqual(['violetMurk']);
    expect(mom.wallets).toBe(before);
    expect(mom.wallet!.balance).toBe(0);
    // Nothing in the lobby carries a balance or inventory.
    expect(JSON.stringify(mom.lobby)).not.toContain('violetMurk');
  });

  it('acts only for the signed-in player, never a user named in the message', async () => {
    const db = openDb(100);
    await withDb(db);
    const a = await join('Madi');
    const mom = await join('Mom');
    const { error } = await shop(mom, MSG_BUY, { item: 'violetMurk', userId: 'u-Madi' });
    expect(error?.code).toBe('NOT_ENOUGH_COINS');
    expect(getBalance(db, 'u-Madi')).toBe(100);
    const eq = await shop(mom, MSG_EQUIP, { slot: 'diceSkin', item: 'bone', userId: 'u-Madi' });
    expect(eq.error?.code).toBe('NOT_OWNED');
    expect(a.wallet!.balance).toBe(100);
  });

  it('refuses a guest unless guest payouts are on, and a table with no database', async () => {
    const db = openDb(0);
    await withDb(db, { guestPayouts: false });
    const g = await join('Gia', 'inst-1', 'guest-1');
    expect(g.wallet).toMatchObject({ canBuy: false, balance: 0 });
    payOut(db, 'seed', [{ userId: 'guest-1', coins: 100, breakdown }]);
    const { error } = await shop(g, MSG_BUY, { item: 'violetMurk' });
    expect(error?.code).toBe('SHOP_CLOSED');
    expect(getBalance(db, 'guest-1')).toBe(100);
    expect((await shop(g, MSG_GOAL, { item: 'violetMurk' })).error?.code).toBe('SHOP_CLOSED');
    await t!.close();

    // Where guests are paid (dev and e2e), they can shop.
    t = await startTestServer({}, { db, table: { guestPayouts: true } });
    const g2 = await join('Gia', 'inst-2', 'guest-1');
    expect(g2.wallet).toMatchObject({ canBuy: true, balance: 100 });
    expect((await shop(g2, MSG_BUY, { item: 'violetMurk' })).error).toBeNull();
    await t.close();

    t = await startTestServer();
    const none = await join('Madi');
    expect(none.wallet).toEqual({
      balance: 0,
      owned: [],
      equipped: {},
      goal: null,
      powers: {},
      canBuy: false,
    });
    expect((await shop(none, MSG_BUY, { item: 'violetMurk' })).error?.code).toBe('SHOP_CLOSED');
  });

  it('equips and unequips an owned item, and the whole table sees it', async () => {
    const db = openDb(0);
    own(db, 'u-Madi', 'bone');
    own(db, 'u-Madi', 'swamp');
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    expect(b.lobby!.seats[0]).not.toHaveProperty('equipped');

    const on = await shop(a, MSG_EQUIP, { slot: 'diceSkin', item: 'bone' });
    expect(on.error).toBeNull();
    expect(on.wallet.equipped).toEqual({ diceSkin: 'bone' });
    await until(() => b.lobby!.seats[0]!.equipped?.diceSkin === 'bone', 'Mom to see it');
    await shop(a, MSG_EQUIP, { slot: 'brew', item: 'swamp' });
    await until(() => b.lobby!.seats[0]!.equipped?.brew === 'swamp', 'the brew');
    expect(b.lobby!.seats[1]).not.toHaveProperty('equipped');

    await shop(a, MSG_EQUIP, { slot: 'diceSkin', item: null });
    await until(() => b.lobby!.seats[0]!.equipped?.diceSkin === undefined, 'it to come off');
    expect(b.lobby!.seats[0]!.equipped).toEqual({ brew: 'swamp' });

    // It is remembered: a new connection sits down wearing it.
    await a.room.leave();
    await until(() => b.lobby!.seats.length === 1, 'Madi to leave');
    const again = await join('Madi');
    expect(again.lobby!.seats.find((s) => s.user.id === 'u-Madi')!.equipped).toEqual({
      brew: 'swamp',
    });
    expect(again.wallet!.equipped).toEqual({ brew: 'swamp' });
  });

  it('refuses to equip what you do not own, in the wrong slot, or that does not exist', async () => {
    const db = openDb(0);
    own(db, 'u-Madi', 'swamp');
    await withDb(db);
    const a = await join('Madi');
    const codes: string[] = [];
    for (const body of [
      { slot: 'diceSkin', item: 'bone' },
      { slot: 'diceSkin', item: 'swamp' },
      { slot: 'diceSkin', item: 'ghost' },
      { slot: 'sidekick', item: 'swamp' },
      { item: 'swamp' },
      'swamp',
    ]) {
      codes.push((await shop(a, MSG_EQUIP, body)).error!.code);
    }
    expect(codes).toEqual([
      'NOT_OWNED',
      'UNKNOWN_ITEM',
      'UNKNOWN_ITEM',
      'BAD_INTENT',
      'BAD_INTENT',
      'BAD_INTENT',
    ]);
    expect(a.wallet!.equipped).toEqual({});
  });

  it('only lets you change your look in the lobby', async () => {
    const db = openDb(0);
    own(db, 'u-Madi', 'bone');
    await withDb(db);
    const a = await join('Madi');
    await shop(a, MSG_EQUIP, { slot: 'diceSkin', item: 'bone' });
    await startGame(a, [], { cardsPerPlayer: 1 });
    expect(await a.expectError(MSG_EQUIP, { slot: 'diceSkin', item: null })).toBe('STARTED');
    // The look the seat started with is still the one the table sees.
    expect(a.lobby!.seats[0]!.equipped).toEqual({ diceSkin: 'bone' });
    expect(getEquippedRow(db)).toEqual([{ slot: 'diceSkin', item_id: 'bone' }]);
  });

  it('keeps the look a seat started with, even if its player reconnects', async () => {
    const db = openDb(0);
    own(db, 'u-Madi', 'bone');
    await withDb(db);
    const a = await join('Madi');
    await shop(a, MSG_EQUIP, { slot: 'diceSkin', item: 'bone' });
    await startGame(a, [], { cardsPerPlayer: 1 });
    await a.room.leave();
    const back = await join('Madi');
    expect(back.lobby!.seats[0]!.equipped).toEqual({ diceSkin: 'bone' });
  });

  it('pins a goal, follows it to another device, and clears it when bought', async () => {
    const db = openDb(100);
    await withDb(db, { shopLookup: soonLookup });
    const a = await join('Madi');
    expect((await shop(a, MSG_GOAL, { item: 'obsidian' })).wallet.goal).toBe('obsidian');
    const other = await join('Madi', 'inst-2', 'u-Madi');
    expect(other.wallet!.goal).toBe('obsidian');
    expect((await shop(a, MSG_GOAL, { item: 'bone' })).error?.code).toBe('NOT_AVAILABLE');
    expect((await shop(a, MSG_GOAL, {})).error?.code).toBe('UNKNOWN_ITEM');
    expect((await shop(a, MSG_BUY, { item: 'obsidian' })).wallet.goal).toBeNull();
    expect((await shop(a, MSG_GOAL, { item: 'obsidian' })).error?.code).toBe('ALREADY_OWNED');
    expect((await shop(a, MSG_GOAL, { item: 'violetMurk' })).wallet.goal).toBe('violetMurk');
    expect((await shop(a, MSG_GOAL, { item: null })).wallet.goal).toBeNull();
  });

  it('lets a watcher shop for themselves but not be seen wearing anything', async () => {
    const db = openDb(100);
    own(db, 'u-Eve', 'bone');
    await withDb(db);
    const a = await join('Madi');
    await startGame(a, [], { cardsPerPlayer: 1 });
    const eve = await join('Eve', 'inst-1', 'u-Eve');
    expect((await shop(eve, MSG_BUY, { item: 'violetMurk' })).error?.code).toBe('NOT_ENOUGH_COINS');
    expect(eve.lobby!.spectators.map((u) => u.name)).toEqual(['Eve']);
  });

  it('takes pack stickers only from the player who owns the pack', async () => {
    const db = openDb(100);
    await withDb(db);
    const a = await join('Madi');
    const b = await join('Mom');
    // A pack sticker without the pack is refused, and nobody sees it.
    expect(await sendSticker(a, 'ribbit')).toBe('NOT_OWNED');
    expect(b.reactions).toEqual([]);
    // A default sticker is free.
    expect(await sendSticker(a, 'cheering')).toBeNull();

    // Packs are not for sale right now, so the player is given one directly.
    own(db, 'u-Madi', 'cauldronCrew');
    await new Promise((r) => setTimeout(r, 1300));
    expect(await sendSticker(a, 'ribbit')).toBeNull();
    await until(() => b.reactions.some((r) => r.sticker === 'ribbit'), 'Mom to see ribbit');
    // The other pack is still locked, and Mom, who owns nothing, cannot send ribbit.
    await new Promise((r) => setTimeout(r, 1300));
    expect(await sendSticker(a, 'broom')).toBe('NOT_OWNED');
    expect(await sendSticker(b, 'ribbit')).toBe('NOT_OWNED');
  });

  it('refuses pack stickers where there is no database', async () => {
    t = await startTestServer();
    const a = await join('Madi');
    expect(await sendSticker(a, 'ribbit')).toBe('NOT_OWNED');
  });

  it('sends the new balance after a game pays out', async () => {
    const db = openDb(0);
    await withDb(db);
    const a = await join('Madi');
    await startGame(a, [], { cardsPerPlayer: 1 });
    const before = a.wallets;
    for (let turn = 0; turn < 13; turn++) await playTurn(a);
    await until(() => a.wallets > before, 'the wallet after the payout');
    expect(a.wallet!.balance).toBe(getBalance(db, 'u-Madi'));
    expect(a.wallet!.balance).toBeGreaterThan(0);
  });

  describe('super powers', () => {
    const stock = (db: DatabaseSync, userId: string, power: string, qty: number) =>
      db.prepare('INSERT INTO power_stock VALUES (?, ?, ?)').run(userId, power, qty);
    const qty = (db: DatabaseSync, power: string) =>
      (
        db
          .prepare("SELECT qty FROM power_stock WHERE user_id = 'u-Madi' AND power_id = ?")
          .get(power) as { qty: number } | undefined
      )?.qty;

    it('sells powers at the listed price, as many as there are coins for', async () => {
      const db = openDb(150);
      await withDb(db);
      const a = await join('Madi');
      expect(a.wallet!.powers).toEqual({});
      const one = await shop(a, MSG_BUY_POWER, { power: 'extraTurn', price: 1 });
      expect(one.error).toBeNull();
      expect(one.wallet).toMatchObject({ balance: 70, powers: { extraTurn: 1 } });
      expect((await shop(a, MSG_BUY_POWER, { power: 'unscratch' })).wallet.powers).toEqual({
        extraTurn: 1,
        unscratch: 1,
      });
      expect((await shop(a, MSG_BUY_POWER, { power: 'extraTurn' })).error?.code).toBe(
        'NOT_ENOUGH_COINS',
      );
      expect((await shop(a, MSG_BUY_POWER, { power: 'nope' })).error?.code).toBe('UNKNOWN_ITEM');
      expect((await shop(a, MSG_BUY_POWER)).error?.code).toBe('UNKNOWN_ITEM');
      expect(getBalance(db, 'u-Madi')).toBe(10);
      expect(qty(db, 'extraTurn')).toBe(1);
    });

    it('follows the player to another device', async () => {
      const db = openDb(100);
      stock(db, 'u-Madi', 'unscratch', 2);
      await withDb(db);
      await join('Madi');
      const other = await join('Madi', 'inst-2', 'u-Madi');
      expect(other.wallet!.powers).toEqual({ unscratch: 2 });
    });

    it('spends an extra turn only when it is legal, and keeps the dice', async () => {
      const db = openDb(0);
      stock(db, 'u-Madi', 'extraTurn', 1);
      await withDb(db);
      const a = await join('Madi');
      await startGame(a, [], { cardsPerPlayer: 1 });
      // Not before the rolls are spent: refused, and nothing is used up.
      expect(await a.expectError(MSG_USE_POWER, { power: 'extraTurn' })).toBe('ROLLS_LEFT');
      expect(qty(db, 'extraTurn')).toBe(1);
      for (let i = 0; i < 3; i++) await a.act(MSG_ROLL);
      const dice = a.game.players[0]!.turn.dice;
      const used = await shop(a, MSG_USE_POWER, { power: 'extraTurn' });
      expect(used.error).toBeNull();
      expect(used.wallet.powers).toEqual({});
      expect(a.moves.at(-1)).toEqual({ type: 'extraTurn', player: 0 });
      expect(a.game.players[0]!.turn).toMatchObject({ rolls: 0, dice });
      expect(qty(db, 'extraTurn')).toBe(0);
      // And it can roll again.
      expect(await a.act(MSG_ROLL)).toBe('move');
      // None left: the move is refused even when it would be legal.
      for (let i = 0; i < 2; i++) await a.act(MSG_ROLL);
      const none = await shop(a, MSG_USE_POWER, { power: 'extraTurn' });
      expect(none.error?.code).toBe('NO_POWER');
      expect(a.game.players[0]!.turn.rolls).toBe(3);
    });

    it('reopens a scratched box and spends one unscratch', async () => {
      const db = openDb(0);
      stock(db, 'u-Madi', 'unscratch', 2);
      await withDb(db);
      const a = await join('Madi');
      await startGame(a, [], { cardsPerPlayer: 1 });
      await a.act(MSG_ROLL);
      const ps = a.game.players[0]!;
      const zero = cardOptions(ps.cards[0]!, ps.turn.dice!).options.find(
        (o) => o.allowed && o.value === 0,
      )!;
      expect(zero).toBeDefined();
      await a.act(MSG_SCORE, { card: 0, box: zero.box });
      // A box that was not scratched is refused, and nothing is used up.
      const other = zero.box === 'chance' ? 'ones' : 'chance';
      expect(await a.expectError(MSG_USE_POWER, { power: 'unscratch', card: 0, box: other })).toBe(
        'NOT_A_ZERO',
      );
      expect(qty(db, 'unscratch')).toBe(2);
      const used = await shop(a, MSG_USE_POWER, { power: 'unscratch', card: 0, box: zero.box });
      expect(used.error).toBeNull();
      expect(used.wallet.powers).toEqual({ unscratch: 1 });
      expect(a.game.players[0]!.cards[0]!.boxes[zero.box]).toBeUndefined();
    });

    it('refuses for watchers, before the start, bad intents and guests', async () => {
      const db = openDb(0);
      stock(db, 'u-Madi', 'extraTurn', 1);
      stock(db, 'guest-1', 'extraTurn', 1);
      await withDb(db, { guestPayouts: false });
      const a = await join('Madi');
      expect(await a.expectError(MSG_USE_POWER, { power: 'extraTurn' })).toBe('NOT_STARTED');
      await startGame(a, [], { cardsPerPlayer: 1 });
      expect(await a.expectError(MSG_USE_POWER)).toBe('BAD_INTENT');
      expect(await a.expectError(MSG_USE_POWER, { power: 'bone' })).toBe('BAD_INTENT');
      const eve = await join('Eve', 'inst-1', 'u-Eve');
      expect(await eve.expectError(MSG_USE_POWER, { power: 'extraTurn' })).toBe('NOT_SEATED');
      expect((await shop(eve, MSG_BUY_POWER, { power: 'extraTurn' })).error?.code).toBe(
        'NOT_ENOUGH_COINS',
      );
      expect(qty(db, 'extraTurn')).toBe(1);
      await t!.close();

      // A guest where guests cannot shop, and a table with no database at all.
      t = await startTestServer({}, { db, table: { guestPayouts: false } });
      const g = await join('Gia', 'inst-3', 'guest-1');
      expect((await shop(g, MSG_BUY_POWER, { power: 'extraTurn' })).error?.code).toBe(
        'SHOP_CLOSED',
      );
      await startGame(g, [], { cardsPerPlayer: 1 });
      expect(await g.expectError(MSG_USE_POWER, { power: 'extraTurn' })).toBe('SHOP_CLOSED');
    });

    it('answers with an error, not a crash, when the stock cannot be written', async () => {
      const db = openDb(0);
      stock(db, 'u-Madi', 'extraTurn', 1);
      await withDb(db);
      const a = await join('Madi');
      await startGame(a, [], { cardsPerPlayer: 1 });
      for (let i = 0; i < 3; i++) await a.act(MSG_ROLL);
      vi.spyOn(console, 'error').mockImplementation(() => {});
      db.exec('DROP TABLE power_stock');
      const { error } = await shop(a, MSG_USE_POWER, { power: 'extraTurn' });
      expect(error?.code).toBe('SHOP_CLOSED');
      expect(a.game.players[0]!.turn.rolls).toBe(3);
      vi.restoreAllMocks();
    });
  });

  it('answers with an error, not a crash, when the database fails', async () => {
    const db = openDb(100);
    await withDb(db);
    const a = await join('Madi');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    db.exec('DROP TABLE inventory');
    const { error } = await shop(a, MSG_BUY, { item: 'violetMurk' });
    expect(error?.code).toBe('SHOP_CLOSED');
    expect(getBalance(db, 'u-Madi')).toBe(100);
    vi.restoreAllMocks();
  });

  /** Sends a sticker and returns the error code, or null when it was accepted. */
  async function sendSticker(p: Player, sticker: string): Promise<string | null> {
    const errors = p.errors.length;
    p.room.send(MSG_REACT, { sticker });
    await new Promise((r) => setTimeout(r, 120));
    return p.errors.length > errors ? p.errors.at(-1)!.code : null;
  }

  function getEquippedRow(db: DatabaseSync) {
    return db.prepare('SELECT slot, item_id FROM equipped').all();
  }
});

describe('saved games', () => {
  const dirs: string[] = [];
  const dbs: DatabaseSync[] = [];
  let dir = '';
  /** The connection the current server uses. A restart replaces it. */
  let db!: DatabaseSync;
  afterEach(() => {
    for (const db of dbs.splice(0)) {
      try {
        db.close();
      } catch {
        // a test closed it on purpose
      }
    }
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const withDb = async (table: object = {}) => {
    t = await startTestServer({}, { db, table });
  };
  /** A new database in a temp directory, and a server on it. */
  const boot = async (table: object = {}) => {
    dir = mkdtempSync(path.join(tmpdir(), 'rollhouse-saved-'));
    dirs.push(dir);
    db = openDatabase(dir);
    dbs.push(db);
    await withDb(table);
  };
  /** A restart: the server and its database connection go away; new ones open the same file. */
  const restart = async (table: object = {}) => {
    await t!.close();
    t = undefined;
    db.close();
    db = openDatabase(dir);
    dbs.push(db);
    await withDb(table);
  };
  const count = (db: DatabaseSync, table: string) =>
    (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
  const gameIds = (db: DatabaseSync) =>
    (db.prepare('SELECT game_id FROM games').all() as { game_id: string }[]).map((r) => r.game_id);
  const payouts = (db: DatabaseSync) =>
    db.prepare('SELECT game_id, user_id, coins FROM payouts ORDER BY user_id').all() as {
      game_id: string;
      user_id: string;
      coins: number;
    }[];
  const DAY = 24 * 60 * 60 * 1000;
  const lastPlayed = (db: DatabaseSync, msAgo: number) =>
    db.prepare('UPDATE games SET updated_at = ?').run(new Date(Date.now() - msAgo).toISOString());

  /** Starts a 1-card game between Madi and Mom and plays `turns` turns each. */
  async function startAndPlay(turns: number, settings: object = {}) {
    const a = await join('Madi');
    const b = await join('Mom');
    await startGame(a, [b], {
      cardsPerPlayer: 1,
      playStyle: 'turns',
      turnOrder: 'fixed',
      ...settings,
    });
    for (let i = 0; i < turns; i++) {
      await playTurn(a);
      await playTurn(b);
    }
    await until(() => a.moves.length === b.moves.length, 'logs match');
    return { a, b };
  }

  /** Plays every turn that is left, Madi then Mom, until the game is over. */
  async function finish(a: Player, b: Player) {
    while (!a.game.finished) {
      await playTurn(a);
      await playTurn(b);
    }
    await until(() => a.moves.length === b.moves.length, 'logs match');
  }

  it('resumes a started game after a restart, and play carries on', async () => {
    await boot();
    // Madi wears a brew, set before the game as it can only be changed in the lobby.
    db.prepare("INSERT INTO inventory VALUES ('u-Madi', 'swamp', 40, 'seed')").run();
    db.prepare("INSERT INTO equipped VALUES ('u-Madi', 'brew', 'swamp')").run();
    const a = await join('Madi', 'inst-1', 'u-Madi', { tint: 'poppy' });
    const b = await join('Mom', 'inst-1', 'u-Mom', { tint: 'primrose' });
    await startGame(a, [b], {
      cardsPerPlayer: 2,
      playStyle: 'turns',
      turnOrder: 'fixed',
      multipliers: true,
    });
    for (let i = 0; i < 3; i++) {
      await playTurn(a);
      await playTurn(b);
    }
    expect(a.moves.length).toBeGreaterThanOrEqual(12);
    const before = { setup: a.snapshot!.setup, moves: [...a.moves], gameIds: gameIds(db) };
    expect(before.gameIds).toHaveLength(1);

    await restart();
    const a2 = await join('Madi');
    expect(a2.snapshot!.setup).toEqual(before.setup);
    expect(a2.moves).toEqual(before.moves);
    expect(a2.seat).toBe(0);
    expect(a2.lobby!.started).toBe(true);
    expect(a2.lobby!.hostId).toBe('u-Madi');
    expect(a2.lobby!.settings).toEqual({
      cardsPerPlayer: 2,
      playStyle: 'turns',
      multipliers: true,
      turnOrder: 'fixed',
    });
    // Seats keep their order, names and tints; Mom shows away until she comes back.
    expect(a2.lobby!.seats.map((s) => [s.user.name, s.tint, s.connected])).toEqual([
      ['Madi', 'poppy', true],
      ['Mom', 'primrose', false],
    ]);
    expect(a2.lobby!.seats[0]!.equipped).toEqual({ brew: 'swamp' });

    const b2 = await join('Mom');
    expect(b2.seat).toBe(1);
    expect(b2.moves).toEqual(before.moves);
    await until(() => a2.lobby!.seats[1]!.connected, 'Mom shown back');

    // The same game goes on: it is Madi's turn again, and the log keeps growing and saving.
    expect(await b2.expectError(MSG_ROLL)).toBe('NOT_YOUR_TURN');
    await playTurn(a2);
    await playTurn(b2);
    await until(() => a2.moves.length === b2.moves.length, 'logs match');
    expect(a2.moves.length).toBeGreaterThan(before.moves.length);
    expect(gameIds(db)).toEqual(before.gameIds);
    expect(count(db, 'game_moves')).toBe(a2.moves.length);
  });

  it('seats newcomers as spectators, and lets the original players reclaim their seats', async () => {
    await boot();
    const { a } = await startAndPlay(1);
    const moves = [...a.moves];
    await restart();

    // Mema is first to arrive after the restart: the table is already started, so she watches.
    const c = await join('Mema');
    expect(c.seat).toBe(-1);
    expect(c.lobby!.spectators.map((s) => s.name)).toEqual(['Mema']);
    expect(c.lobby!.seats.map((s) => s.connected)).toEqual([false, false]);
    expect(await c.expectError(MSG_ROLL)).toBe('NOT_SEATED');
    expect(await c.expectError(MSG_START)).toBe('NOT_HOST');

    const b2 = await join('Mom');
    expect(b2.seat).toBe(1);
    const a2 = await join('Madi');
    expect(a2.seat).toBe(0);
    expect(a2.moves).toEqual(moves);
    expect(a2.lobby!.spectators.map((s) => s.name)).toEqual(['Mema']);
  });

  it('brings the game back when its empty table closed and someone returns', async () => {
    await boot({ emptyTimeoutMs: 100 });
    const { a, b } = await startAndPlay(1);
    const moves = [...a.moves];
    const firstRoom = a.room.roomId;
    await Promise.all([a.room.leave(), b.room.leave()]);
    await new Promise((r) => setTimeout(r, 300));

    const again = await join('Madi');
    expect(again.room.roomId).not.toBe(firstRoom);
    expect(again.moves).toEqual(moves);
    expect(again.seat).toBe(0);
  });

  it('saves nothing before the start, and never a spectator', async () => {
    await boot();
    const a = await join('Madi');
    const b = await join('Mom');
    expect(count(db, 'games')).toBe(0);
    await startGame(a, [b], { cardsPerPlayer: 1, turnOrder: 'fixed' });
    expect(count(db, 'games')).toBe(1);
    expect(count(db, 'game_moves')).toBe(0);
    await join('Mema');
    const row = db.prepare('SELECT seats, host_id FROM games').get() as {
      seats: string;
      host_id: string;
    };
    expect((JSON.parse(row.seats) as { id: string }[]).map((s) => s.id)).toEqual([
      'u-Madi',
      'u-Mom',
    ]);
    expect(row.host_id).toBe('u-Madi');
    await a.act(MSG_ROLL);
    expect(count(db, 'game_moves')).toBe(1);
  });

  it('does not save a game that only guests sit in, but saves one with a real player', async () => {
    await boot();
    const g = await join('Gus', 'inst-1', 'guest-gus');
    await startGame(g, [], { cardsPerPlayer: 1 });
    await g.act(MSG_ROLL);
    expect(count(db, 'games')).toBe(0);
    expect(count(db, 'game_moves')).toBe(0);

    const a = await join('Madi', 'inst-2');
    const h = await join('Hal', 'inst-2', 'guest-hal');
    await startGame(a, [h], { cardsPerPlayer: 1 });
    expect(count(db, 'games')).toBe(1);
  });

  it('forgets a game when it finishes, so a restart shows a fresh lobby', async () => {
    await boot();
    const { a, b } = await startAndPlay(1);
    expect(count(db, 'games')).toBe(1);
    await finish(a, b);
    expect(count(db, 'games')).toBe(0);
    expect(count(db, 'game_moves')).toBe(0);

    await restart();
    const again = await join('Madi');
    expect(again.snapshot!.setup).toBeNull();
    expect(again.lobby!.started).toBe(false);
    expect(again.moves).toEqual([]);
  });

  it('does not restore a finished game even when its rows were left behind', async () => {
    await boot();
    const { a, b } = await startAndPlay(1);
    await finish(a, b);
    saveGame(db, {
      instanceId: 'inst-1',
      gameId: 'left-behind',
      setup: a.snapshot!.setup!,
      seats: [
        { user: a.user, tint: 'poppy' },
        { user: b.user, tint: 'primrose' },
      ],
      hostId: 'u-Madi',
      moves: a.moves,
    });

    await restart();
    const again = await join('Madi');
    expect(again.snapshot!.setup).toBeNull();
    expect(count(db, 'games')).toBe(0);
    expect(count(db, 'game_moves')).toBe(0);
  });

  /** Plays a little, backdates the game's last move by `msAgo`, restarts and rejoins. */
  async function restartAfter(msAgo: number) {
    await boot();
    const { a } = await startAndPlay(1);
    const moves = [...a.moves];
    lastPlayed(db, msAgo);
    await restart();
    return { moves, again: await join('Madi') };
  }

  it('restores a game last played just inside the resume window', async () => {
    const { moves, again } = await restartAfter(RESUME_WINDOW_MS - 60_000);
    expect(again.moves).toEqual(moves);
    expect(again.lobby!.started).toBe(true);
    expect(count(db, 'games')).toBe(1);
  });

  it('does not restore a game last played just past the resume window', async () => {
    const { again } = await restartAfter(RESUME_WINDOW_MS + 60_000);
    expect(again.lobby!.started).toBe(false);
    expect(again.moves).toEqual([]);
    expect(count(db, 'games')).toBe(0);
    expect(count(db, 'game_moves')).toBe(0);
  });

  it('purges games past the window when a table opens, for any instance', async () => {
    await boot();
    const { a } = await startAndPlay(1);
    expect(a.moves.length).toBeGreaterThan(0);
    lastPlayed(db, 8 * DAY);
    await restart();
    // A different instance opens a table; the stale game of inst-1 goes anyway.
    await join('Gran', 'inst-9');
    expect(count(db, 'games')).toBe(0);
    expect(count(db, 'game_moves')).toBe(0);
  });

  const seatsOf = (db: DatabaseSync) =>
    JSON.parse((db.prepare('SELECT seats FROM games').get() as { seats: string }).seats) as {
      id: unknown;
      name: unknown;
      tint: unknown;
    }[];
  const setSeats = (db: DatabaseSync, seats: unknown) =>
    db.prepare('UPDATE games SET seats = ?').run(JSON.stringify(seats));

  it('does not restore a game the host ended early, even when its rows were left behind', async () => {
    await boot();
    const { a, b } = await startAndPlay(1);
    expect(await a.act(MSG_END)).toBe('move');
    expect(a.game.abandoned).toBe(true);
    expect(count(db, 'games')).toBe(0);
    expect(count(db, 'game_moves')).toBe(0);
    saveGame(db, {
      instanceId: 'inst-1',
      gameId: 'left-behind',
      setup: a.snapshot!.setup!,
      seats: [
        { user: a.user, tint: 'poppy' },
        { user: b.user, tint: 'primrose' },
      ],
      hostId: 'u-Madi',
      moves: a.moves,
    });

    await restart();
    const again = await join('Madi');
    expect(again.lobby!.started).toBe(false);
    expect(again.moves).toEqual([]);
    expect(count(db, 'games')).toBe(0);
    expect(payouts(db)).toEqual([]);
  });

  it('saves and replays a skipped turn like any other move', async () => {
    await boot({ nudgeAfterMs: 0 });
    const { a } = await startAndPlay(1);
    await playTurn(a); // Mom is up
    expect(await a.act(MSG_SKIP)).toBe('move');
    expect(a.moves.at(-1)).toEqual({ type: 'skip', player: 1 });
    const moves = [...a.moves];
    expect(count(db, 'game_moves')).toBe(moves.length);

    await restart({ nudgeAfterMs: 0 });
    const a2 = await join('Madi');
    expect(a2.moves).toEqual(moves);
    expect(a2.game.pointer).toBe(0);
    // The restored game plays on from the skip.
    await playTurn(a2);
    expect(count(db, 'game_moves')).toBe(moves.length + 2);
  });

  it('starts the idle clocks again at the restore, so nudges work after it', async () => {
    await boot({ nudgeAfterMs: 300 });
    await startAndPlay(1); // Madi is up again
    await restart({ nudgeAfterMs: 300 });
    const a2 = await join('Madi');
    const b2 = await join('Mom');
    expect(await b2.expectError(MSG_NUDGE)).toBe('TOO_SOON');
    await new Promise((r) => setTimeout(r, 350));
    b2.room.send(MSG_NUDGE);
    await until(() => a2.nudges.length === 1, 'the nudge');
    expect(a2.nudges[0]).toMatchObject({ fromUserId: 'u-Mom', toUserId: 'u-Madi' });
  });

  it.each<[string, (db: DatabaseSync) => void]>([
    ['unreadable setup JSON', (db) => db.exec("UPDATE games SET setup = '{nope'")],
    ['a setup the engine refuses', (db) => db.exec(`UPDATE games SET setup = '{"players":9}'`)],
    ['a setup that is null', (db) => db.exec(`UPDATE games SET setup = 'null'`)],
    [
      'a move the rules refuse',
      (db) =>
        db.exec(
          `UPDATE game_moves SET move = '{"type":"score","player":0,"card":0,"box":"chance"}' WHERE idx = 0`,
        ),
    ],
    ['a move that is not an object', (db) => db.exec(`UPDATE game_moves SET move = 'null'`)],
    ['a gap in the moves', (db) => db.exec('DELETE FROM game_moves WHERE idx = 1')],
    ['seats that are not a list', (db) => setSeats(db, { not: 'a list' })],
    ['too few seats', (db) => setSeats(db, seatsOf(db).slice(1))],
    ['a seat that is not an object', (db) => setSeats(db, [null, ...seatsOf(db).slice(1)])],
    [
      'a seat with no name',
      (db) =>
        setSeats(
          db,
          seatsOf(db).map((s, i) => (i === 0 ? { ...s, name: 7 } : s)),
        ),
    ],
    [
      'a seat with an unknown tint',
      (db) =>
        setSeats(
          db,
          seatsOf(db).map((s, i) => (i === 1 ? { ...s, tint: 'mud' } : s)),
        ),
    ],
    [
      'one player in two seats',
      (db) =>
        setSeats(
          db,
          seatsOf(db).map((s) => ({ ...s, id: 'u-Madi' })),
        ),
    ],
    ['a host who has no seat', (db) => db.exec("UPDATE games SET host_id = 'nobody'")],
  ])('discards a saved game with %s and starts a fresh lobby', async (_what, damage) => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await boot();
    await startAndPlay(1);
    damage(db);

    await restart();
    const again = await join('Madi');
    expect(again.snapshot!.setup).toBeNull();
    expect(again.lobby!.started).toBe(false);
    expect(again.lobby!.seats.map((s) => s.user.name)).toEqual(['Madi']);
    expect(again.moves).toEqual([]);
    expect(count(db, 'games')).toBe(0);
    expect(count(db, 'game_moves')).toBe(0);
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/could not restore/),
      expect.anything(),
    );
    // The table is usable: the host can start a new game.
    await startGame(again, [], { cardsPerPlayer: 1 });
    expect(count(db, 'games')).toBe(1);
  });

  it('starts a fresh lobby, logging, when the database cannot be read at startup', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await boot();
    await t!.close();
    t = undefined;
    db.close();
    await withDb();
    const a = await join('Madi');
    expect(a.snapshot!.setup).toBeNull();
    expect(error).toHaveBeenCalledWith(expect.stringMatching(/could not purge/), expect.anything());
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/could not restore/),
      expect.anything(),
    );
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/could not delete the saved game/),
      expect.anything(),
    );
  });

  it('keeps playing, logging, when a move cannot be saved, and saves it all once it can', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await boot();
    const { a, b } = await startAndPlay(1);
    expect(count(db, 'game_moves')).toBe(a.moves.length);

    db.exec('ALTER TABLE game_moves RENAME TO moves_away');
    await playTurn(a);
    await playTurn(b);
    expect(a.errors).toEqual([]);
    expect(b.errors).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/could not save game/),
      expect.anything(),
    );

    // The database comes back: the next move rewrites the whole game, so nothing is lost.
    db.exec('ALTER TABLE moves_away RENAME TO game_moves');
    await playTurn(a);
    await until(() => count(db, 'game_moves') === a.moves.length, 'every move to be saved');
    expect(loadGame(db, 'inst-1')!.moves).toEqual(a.moves);

    await restart();
    const a2 = await join('Madi');
    expect(a2.moves).toEqual(a.moves);
  });

  it('plays a game to the end, logging, with the database closed under it', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await boot();
    const { a, b } = await startAndPlay(1);
    db.close();
    await finish(a, b);
    expect(a.game.finished).toBe(true);
    expect(a.errors).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/could not save game/),
      expect.anything(),
    );
    expect(error).toHaveBeenCalledWith(
      expect.stringMatching(/could not delete the saved game/),
      expect.anything(),
    );
  });

  it('pays a restored game once, under the id it had before the restart', async () => {
    await boot();
    const { a } = await startAndPlay(3);
    const [gameId] = gameIds(db);
    expect(a.game.finished).toBe(false);

    await restart();
    const a2 = await join('Madi');
    const b2 = await join('Mom');
    expect(payouts(db)).toEqual([]);
    await finish(a2, b2);
    await until(() => a2.payout !== null && b2.payout !== null, 'the payout message');

    const expected = computePayouts(a2.game);
    const rows = payouts(db);
    expect(rows.map((r) => [r.user_id, r.game_id])).toEqual([
      ['u-Madi', gameId],
      ['u-Mom', gameId],
    ]);
    expect(rows.map((r) => r.coins)).toEqual([expected[a2.seat]!.total, expected[b2.seat]!.total]);
    expect(getBalance(db, 'u-Madi')).toBe(expected[a2.seat]!.total);
    expect(getBalance(db, 'u-Mom')).toBe(expected[b2.seat]!.total);
    expect(count(db, 'games')).toBe(0);
  });

  it('never pays a game twice, even when its payout landed before the restart', async () => {
    await boot();
    await startAndPlay(3);
    const [gameId] = gameIds(db);
    // The server paid Madi for this game and went down before it forgot the game.
    const paid = { finish: 7, win: 0, yatzy: 0 };
    payOut(db, gameId!, [{ userId: 'u-Madi', coins: 7, breakdown: paid }]);

    await restart();
    const a2 = await join('Madi');
    const b2 = await join('Mom');
    await finish(a2, b2);
    await until(() => payouts(db).length === 2, 'Mom to be paid');
    expect(getBalance(db, 'u-Madi')).toBe(7);
    expect(payouts(db).find((r) => r.user_id === 'u-Madi')!.coins).toBe(7);
    expect(getBalance(db, 'u-Mom')).toBe(computePayouts(a2.game)[b2.seat]!.total);
  });
});
