import { randomInt, randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { type Client, Room, ServerError } from '@colyseus/core';
import {
  activePlayers,
  BOXES,
  computePayouts,
  createGame,
  type GameSetup,
  type GameState,
  MAX_CARDS,
  MAX_PLAYERS,
  MIN_CARDS,
  type Move,
  replay,
  ROLLS_PER_TURN,
  tryMove,
} from '@rollhouse/rules';
import {
  assignTint,
  DEFAULT_SETTINGS,
  type ErrorCode,
  isGuestId,
  type TintId,
  isTint,
  type Equipped,
  type ErrorMessage,
  type JoinOptions,
  type Lobby,
  type LobbySettings,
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
  MSG_SKIP,
  MSG_END,
  MSG_BUY,
  MSG_BUY_POWER,
  MSG_USE_POWER,
  isPowerId,
  MSG_EQUIP,
  MSG_GOAL,
  MSG_NUDGE,
  MSG_NUDGED,
  type NudgedMessage,
  NUDGE_AFTER_MS,
  NUDGE_COOLDOWN_MS,
  MSG_REACT,
  MSG_REACTION,
  MSG_WALLET,
  isSticker,
  packOfSticker,
  REACTION_COOLDOWN_MS,
  type ReactionMessage,
  type SessionUser,
  type ShopEntry,
  type Snapshot,
  type WalletMessage,
} from '@rollhouse/shared';
import {
  appendMove,
  buyItem,
  buyPower,
  deleteGame,
  loadGame,
  purgeGames,
  saveGame,
  spendPower,
  equipItem,
  getBalance,
  getEquipped,
  getWallet,
  ownsItem,
  type PayoutRow,
  payOut,
  pinGoal,
  type SavedGame,
  type ShopResult,
} from '../db';
import { rollDice } from '../dice';
import { verifySession } from '../session';

export interface TableConfig {
  sessionSecret: string;
  version: string;
  /** Git SHA of this build, sent in every snapshot so stale clients reload. */
  sha: string;
  /** How long an empty table waits for someone to come back before it closes. */
  emptyTimeoutMs: number;
  /** Seconds a dropped connection may resume with its old session. */
  reconnectSeconds: number;
  /** Where coins are recorded. Null pays nothing (tests that do not care). */
  db: DatabaseSync | null;
  /** Guests earn coins too. Only for local dev and e2e, where guest login is on. */
  guestPayouts: boolean;
  /** Finds what is for sale by id. Defaults to the real catalog; tests swap it to make items coming soon. */
  shopLookup?: (id: unknown) => ShopEntry | undefined;
  /** How idle a player must be before they can be nudged. Defaults to NUDGE_AFTER_MS; tests shorten it. */
  nudgeAfterMs?: number;
  /** The per-target and per-sender nudge limit. Defaults to NUDGE_COOLDOWN_MS. */
  nudgeCooldownMs?: number;
}

export const EMPTY_TIMEOUT_MS = 15 * 60 * 1000;
export const RECONNECT_SECONDS = 30;
/**
 * How long a started game waits, after its last move, to be picked up again after a restart
 * (or after its table closed empty). Long, because "Everyone at once" games may span days.
 */
export const RESUME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** A user at the table: a seat, or a spectator. One user may have several devices connected. */
interface Member {
  user: SessionUser;
  sessions: Set<string>;
  /** Seats only; spectators keep the first free one, unused. */
  tint: TintId;
  /** What this player has on. Read from the database when they sit down. */
  equipped: Equipped;
}

const isObject = (m: unknown): m is Record<string, unknown> =>
  typeof m === 'object' && m !== null && !Array.isArray(m);

/** Unbiased shuffle with the same secure source as the dice. */
function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Applies a settings intent, or returns null if any field is invalid. */
export function mergeSettings(current: LobbySettings, intent: unknown): LobbySettings | null {
  if (!isObject(intent)) return null;
  const next = { ...current };
  for (const [key, value] of Object.entries(intent)) {
    switch (key) {
      case 'cardsPerPlayer':
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < MIN_CARDS ||
          value > MAX_CARDS
        ) {
          return null;
        }
        next.cardsPerPlayer = value;
        break;
      case 'playStyle':
        if (value !== 'turns' && value !== 'together') return null;
        next.playStyle = value;
        break;
      case 'multipliers':
        if (typeof value !== 'boolean') return null;
        next.multipliers = value;
        break;
      case 'turnOrder':
        if (value !== 'fixed' && value !== 'random') return null;
        next.turnOrder = value;
        break;
      default:
        return null;
    }
  }
  return next;
}

/**
 * Builds the room class for one server. Config arrives through the closure
 * rather than room options, so nothing a client sends can override it.
 *
 * The room keeps the game as setup + move log (the rules engine replays it).
 * There is no schema state: clients get a snapshot on join and then each
 * accepted move, and rebuild the game themselves with the same engine.
 */
export function createTableRoom(cfg: TableConfig) {
  return class TableRoom extends Room {
    override maxClients = 32;
    override autoDispose = false;

    seats: Member[] = [];
    spectators: Member[] = [];
    hostId = '';
    settings: LobbySettings = { ...DEFAULT_SETTINGS };
    setup: GameSetup | null = null;
    game: GameState | null = null;
    moves: Move[] = [];
    /** Names this game in the payouts table. Made when the host starts it. */
    gameId = '';
    /** Set once the game's payout has been tried, so it is never tried twice. */
    private paid = false;
    /** What was paid, once it has been: sent to everyone, and to anyone who joins later. */
    private settled: PayoutMessage['seats'] | null = null;
    /** Each paid player's balance right after the payout, so joining never needs the database. */
    private balances = new Map<string, number>();
    private emptyTimer: { clear(): void } | null = null;
    /** When each user last sent a sticker, for the cooldown. */
    private lastReaction = new Map<string, number>();
    private reactions = 0;
    /** When each seat last moved, or (Take turns) when their turn began. For nudges. */
    private idleSince = new Map<number, number>();
    /** Last nudge sent by, and last nudge received by, each user id. */
    private lastNudgeBy = new Map<string, number>();
    private lastNudgeTo = new Map<string, number>();
    private nudges = 0;
    /** The Discord instance this table is for: the key of its saved game. */
    private instanceId = '';
    /** False after a failed save, so the next one rewrites the whole game, not just one move. */
    private saved = true;

    override onCreate(options: Partial<JoinOptions>) {
      const id = options?.instanceId;
      if (typeof id !== 'string' || id.length === 0 || id.length > 128) {
        throw new ServerError(400, 'missing instanceId');
      }
      this.instanceId = id;
      this.restore();
      this.armEmptyTimer();
    }

    override onAuth(_client: Client, options: Partial<JoinOptions>): SessionUser {
      const user = verifySession(options?.session, cfg.sessionSecret);
      if (!user) throw new ServerError(401, 'sign in again');
      return user;
    }

    override onJoin(client: Client, options?: Partial<JoinOptions>) {
      const user = client.auth as SessionUser;
      this.emptyTimer?.clear();
      this.emptyTimer = null;

      let member = this.seats.find((s) => s.user.id === user.id);
      if (!member) {
        if (!this.setup && this.seats.length < MAX_PLAYERS) {
          const tint = assignTint(
            this.seats.map((s) => s.tint),
            isTint(options?.tint) ? options.tint : null,
          );
          member = { user, sessions: new Set(), tint, equipped: this.loadEquipped(user.id) };
          this.seats.push(member);
          if (!this.hostId) this.hostId = user.id;
        } else {
          member = this.spectators.find((s) => s.user.id === user.id);
          if (!member) {
            member = {
              user,
              sessions: new Set(),
              tint: assignTint([]),
              equipped: this.loadEquipped(user.id),
            };
            this.spectators.push(member);
          }
        }
      }
      // A rejoin may bring a fresh name or avatar.
      member.user = user;
      member.sessions.add(client.sessionId);
      this.sendSnapshot(client);
      this.broadcastLobby(client);
    }

    override onDrop(client: Client) {
      this.memberOf(client)?.sessions.delete(client.sessionId);
      this.broadcastLobby();
      // Rejects if the time runs out (onLeave follows) or the room is closing.
      this.allowReconnection(client, cfg.reconnectSeconds).catch(() => {});
    }

    /** Same as a join: the snapshot covers any moves made while it was away. */
    override onReconnect(client: Client) {
      this.onJoin(client);
    }

    override onLeave(client: Client) {
      const userId = (client.auth as SessionUser).id;
      for (const list of [this.seats, this.spectators]) {
        const m = list.find((s) => s.user.id === userId);
        m?.sessions.delete(client.sessionId);
      }
      // Before the start an empty seat is freed; after it, the seat waits for its player.
      if (!this.setup) {
        this.seats = this.seats.filter((s) => s.sessions.size > 0);
        if (!this.seats.some((s) => s.user.id === this.hostId)) {
          this.hostId = this.seats[0]?.user.id ?? '';
        }
      }
      this.spectators = this.spectators.filter((s) => s.sessions.size > 0);
      this.broadcastLobby();
      if (this.connectedCount() === 0) this.armEmptyTimer();
    }

    override messages = {
      [MSG_SETTINGS]: (client: Client, intent: unknown) => {
        if (!this.checkHost(client)) return;
        const next = mergeSettings(this.settings, intent);
        if (!next) return this.sendError(client, 'BAD_INTENT', 'those settings are not valid');
        this.settings = next;
        this.broadcastLobby();
      },

      [MSG_TINT]: (client: Client, intent: unknown) => {
        if (this.setup) return this.sendError(client, 'STARTED', 'the game has started');
        const userId = (client.auth as SessionUser).id;
        const member = this.seats.find((s) => s.user.id === userId);
        if (!member) return this.sendError(client, 'NOT_SEATED', 'you are watching this game');
        if (!isObject(intent) || !isTint(intent['tint'])) {
          return this.sendError(client, 'BAD_INTENT', 'pick one of the tints');
        }
        const tint = intent['tint'];
        // The picker greys out other players' tints, so a taken one only arrives on a
        // race; keep the current tint and resend the lobby so the client catches up.
        if (!this.seats.some((s) => s !== member && s.tint === tint)) member.tint = tint;
        this.broadcastLobby();
      },

      [MSG_START]: (client: Client) => {
        if (!this.checkHost(client)) return;
        const seats = this.seats.map((_, i) => i);
        const setup: GameSetup = {
          players: this.seats.length,
          cardsPerPlayer: this.settings.cardsPerPlayer,
          playStyle: this.settings.playStyle,
          multipliers: this.settings.multipliers,
          turnOrder: this.settings.turnOrder === 'random' ? shuffle(seats) : seats,
        };
        this.game = createGame(setup);
        this.setup = setup;
        this.gameId = randomUUID();
        this.idleSince.clear();
        const started = Date.now();
        for (const p of activePlayers(this.game)) this.idleSince.set(p, started);
        this.save(false);
        for (const c of this.clients) this.sendSnapshot(c);
      },

      [MSG_ROLL]: (client: Client) => {
        const seat = this.seatOf(client);
        if (seat === null) return;
        const turn = this.game!.players[seat]!.turn;
        const free = turn.held.filter((h) => !h).length;
        // Out-of-turn or spent rolls get [] and the rules engine names the problem.
        const values = free > 0 && turn.rolls < ROLLS_PER_TURN ? rollDice(free) : [];
        this.apply(client, { type: 'roll', player: seat, values });
      },

      [MSG_HOLD]: (client: Client, intent: unknown) => {
        const seat = this.seatOf(client);
        if (seat === null) return;
        if (!isObject(intent)) return this.sendError(client, 'BAD_INTENT', 'which die?');
        this.apply(client, {
          type: 'hold',
          player: seat,
          die: intent['die'] as number,
          held: intent['held'] as boolean,
        });
      },

      [MSG_SCORE]: (client: Client, intent: unknown) => {
        const seat = this.seatOf(client);
        if (seat === null) return;
        if (!isObject(intent) || !(BOXES as readonly unknown[]).includes(intent['box'])) {
          return this.sendError(client, 'BAD_INTENT', 'which box?');
        }
        this.apply(client, {
          type: 'score',
          player: seat,
          card: intent['card'] as number,
          box: intent['box'] as (typeof BOXES)[number],
        });
      },

      /*
       * The shop. Each message names an item (never a price or a player): the
       * server prices it from the catalog and acts for the signed-in user only.
       * Whatever the outcome, the player's wallet is sent back so every one of
       * their devices catches up.
       */
      [MSG_BUY]: (client: Client, intent: unknown) => {
        this.shop(client, (userId) =>
          buyItem(cfg.db!, userId, isObject(intent) ? intent['item'] : undefined, cfg.shopLookup),
        );
      },

      [MSG_BUY_POWER]: (client: Client, intent: unknown) => {
        this.shop(client, (userId) =>
          buyPower(cfg.db!, userId, isObject(intent) ? intent['power'] : undefined),
        );
      },

      [MSG_USE_POWER]: (client: Client, intent: unknown) => this.usePower(client, intent),

      [MSG_EQUIP]: (client: Client, intent: unknown) => {
        const body = isObject(intent) ? intent : {};
        // A seat's look is fixed when the game starts: the lobby is the only time to change it.
        if (this.setup)
          return this.sendError(client, 'STARTED', 'you can only change your look in the lobby');
        this.shop(client, (userId, member) => {
          const result = equipItem(cfg.db!, userId, body['slot'], body['item']);
          if (result.ok) {
            member.equipped = getEquipped(cfg.db!, userId);
            this.broadcastLobby();
          }
          return result;
        });
      },

      [MSG_GOAL]: (client: Client, intent: unknown) => {
        this.shop(client, (userId) =>
          pinGoal(cfg.db!, userId, isObject(intent) ? intent['item'] : undefined, cfg.shopLookup),
        );
      },

      // Anyone at the table, seated or watching, can send a sticker.
      [MSG_REACT]: (client: Client, intent: unknown) => {
        const member = this.memberOf(client);
        if (!member) return;
        if (!isObject(intent) || !isSticker(intent['sticker'])) {
          return this.sendError(client, 'BAD_INTENT', 'pick one of the stickers');
        }
        // A pack's stickers belong to whoever bought the pack.
        const pack = packOfSticker(intent['sticker']);
        if (pack && !(cfg.db && ownsItem(cfg.db, member.user.id, pack.id))) {
          return this.sendError(client, 'NOT_OWNED', `${pack.name} unlocks that sticker`);
        }
        const now = Date.now();
        const userId = member.user.id;
        if (now - (this.lastReaction.get(userId) ?? -Infinity) < REACTION_COOLDOWN_MS) return;
        this.lastReaction.set(userId, now);
        const body: ReactionMessage = { id: ++this.reactions, userId, sticker: intent['sticker'] };
        this.broadcast(MSG_REACTION, body);
      },

      // A seated player who is not up can nudge the player(s) who are, once they have been idle a while.
      [MSG_NUDGE]: (client: Client) => {
        const seat = this.seatOf(client);
        if (seat === null) return;
        const game = this.game!;
        const now = Date.now();
        const after = cfg.nudgeAfterMs ?? NUDGE_AFTER_MS;
        const cooldown = cfg.nudgeCooldownMs ?? NUDGE_COOLDOWN_MS;
        const targets = activePlayers(game).filter((p) => p !== seat);
        if (targets.length === 0) return;
        const senderId = this.seats[seat]!.user.id;
        if (now - (this.lastNudgeBy.get(senderId) ?? -Infinity) < cooldown) return;
        const ready = targets.filter((p) => now - (this.idleSince.get(p) ?? now) >= after);
        if (ready.length === 0) {
          return this.sendError(client, 'TOO_SOON', 'give them a little longer');
        }
        let sent = false;
        for (const p of ready) {
          const toUserId = this.seats[p]!.user.id;
          if (now - (this.lastNudgeTo.get(toUserId) ?? -Infinity) < cooldown) continue;
          this.lastNudgeTo.set(toUserId, now);
          const body: NudgedMessage = { id: ++this.nudges, fromUserId: senderId, toUserId };
          this.broadcast(MSG_NUDGED, body);
          sent = true;
        }
        if (sent) this.lastNudgeBy.set(senderId, now);
      },

      [MSG_UNDO]: (client: Client) => {
        const seat = this.seatOf(client);
        if (seat === null) return;
        this.apply(client, { type: 'undo', player: seat });
      },

      // The host gives up a stalled player's turn: they are away, or have been idle as long as a nudge waits.
      [MSG_SKIP]: (client: Client, intent?: unknown) => {
        const seat = this.hostSeat(client);
        if (seat === null) return;
        const game = this.game!;
        const target = game.setup.turnOrder[game.pointer]!;
        const move: Move = { type: 'skip', player: target };
        // The rules say whether skipping is possible at all (Take turns, game not over).
        const legal = tryMove(game, move);
        if (!legal.ok) return this.sendError(client, legal.error.code, legal.error.message);
        // The host meant one seat; if the turn has moved on since, the next player is not skipped instead.
        if (isObject(intent) && intent['player'] !== undefined && intent['player'] !== target) {
          return this.sendError(client, 'NOT_YOUR_TURN', 'that turn has already moved on');
        }
        if (target === seat) return this.sendError(client, 'BAD_INTENT', 'that is your own turn');
        const now = Date.now();
        const away = this.seats[target]!.sessions.size === 0;
        const idle =
          now - (this.idleSince.get(target) ?? now) >= (cfg.nudgeAfterMs ?? NUDGE_AFTER_MS);
        if (!away && !idle) return this.sendError(client, 'TOO_SOON', 'give them a little longer');
        this.apply(client, move);
      },

      // The host ends the game where it stands. It pays no coins (the rules return no payout).
      [MSG_END]: (client: Client) => {
        const seat = this.hostSeat(client);
        if (seat === null) return;
        this.apply(client, { type: 'end', player: seat });
      },
    };

    /* ---------- helpers ---------- */

    lobby(): Lobby {
      return {
        seats: this.seats.map((s) => ({
          user: s.user,
          connected: s.sessions.size > 0,
          tint: s.tint,
          ...(Object.keys(s.equipped).length > 0 ? { equipped: s.equipped } : {}),
        })),
        hostId: this.hostId,
        settings: this.settings,
        started: this.setup !== null,
        spectators: this.spectators.map((s) => s.user),
      };
    }

    /** The payout as one client sees it: everyone's earnings, and their own balance. */
    private payoutFor(client: Client): PayoutMessage {
      const { id } = client.auth as SessionUser;
      return { seats: this.settled!, balance: this.balances.get(id) ?? null };
    }

    /** Whether this player may spend coins here: guests only where guest payouts are on. */
    private canShop(userId: string): boolean {
      return cfg.db !== null && (!isGuestId(userId) || cfg.guestPayouts);
    }

    private loadEquipped(userId: string): Equipped {
      if (!cfg.db || !this.canShop(userId)) return {};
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
    private walletFor(userId: string): WalletMessage {
      const empty = { balance: 0, owned: [], equipped: {}, goal: null, powers: {} };
      if (!cfg.db || !this.canShop(userId)) return { ...empty, canBuy: false };
      try {
        return { ...getWallet(cfg.db, userId), canBuy: true };
      } catch (err) {
        console.error(`could not read the wallet of ${userId}`, err);
        return { ...empty, canBuy: false };
      }
    }

    /** Sends a player's wallet to every device of theirs at this table. */
    private pushWallet(userId: string) {
      for (const c of this.clients) {
        if ((c.auth as SessionUser).id === userId) c.send(MSG_WALLET, this.walletFor(userId));
      }
    }

    /** Runs one shop action for the sender, then sends their wallet back, win or lose. */
    private shop(client: Client, act: (userId: string, member: Member) => ShopResult) {
      const member = this.memberOf(client);
      if (!member) return;
      const { id } = member.user;
      try {
        if (!this.canShop(id)) {
          this.sendError(client, 'SHOP_CLOSED', 'the shop is not open for you here');
        } else {
          const result = act(id, member);
          if (!result.ok) this.sendError(client, result.code, result.message);
        }
      } catch (err) {
        console.error(`shop action failed for ${id}`, err);
        this.sendError(client, 'SHOP_CLOSED', 'the shop could not do that just now');
      }
      this.pushWallet(id);
    }

    /**
     * Spends one super power on a move. The move is checked against the rules
     * first, so a power is never used up on something illegal; only then is
     * one taken out of stock, and the move applied straight after (nothing can
     * change in between, this all runs in one go). The wallet goes back either way.
     */
    private usePower(client: Client, intent: unknown) {
      const seat = this.seatOf(client);
      if (seat === null) return;
      if (!isObject(intent) || !isPowerId(intent['power'])) {
        return this.sendError(client, 'BAD_INTENT', 'which power?');
      }
      const { id } = this.seats[seat]!.user;
      if (!this.canShop(id)) {
        return this.sendError(client, 'SHOP_CLOSED', 'you have no powers here');
      }
      const power = intent['power'];
      const move: Move =
        power === 'extraTurn'
          ? { type: 'extraTurn', player: seat }
          : {
              type: 'unscratch',
              player: seat,
              card: intent['card'] as number,
              box: intent['box'] as (typeof BOXES)[number],
            };
      const legal = tryMove(this.game!, move);
      if (!legal.ok) return this.sendError(client, legal.error.code, legal.error.message);
      try {
        const spent = spendPower(cfg.db!, id, power);
        if (!spent.ok) this.sendError(client, spent.code, spent.message);
        else this.apply(client, move);
      } catch (err) {
        console.error(`using a power failed for ${id}`, err);
        this.sendError(client, 'SHOP_CLOSED', 'that power could not be used just now');
      }
      this.pushWallet(id);
    }

    private sendSnapshot(client: Client) {
      const body: Snapshot = {
        lobby: this.lobby(),
        setup: this.setup,
        moves: this.moves,
        version: cfg.version,
        sha: cfg.sha,
        you: client.auth as SessionUser,
        ...(this.settled ? { payout: this.payoutFor(client) } : {}),
        wallet: this.walletFor((client.auth as SessionUser).id),
      };
      client.send(MSG_SNAPSHOT, body);
    }

    private broadcastLobby(except?: Client) {
      this.broadcast(MSG_LOBBY, this.lobby(), except ? { except } : {});
    }

    private sendError(client: Client, code: ErrorCode, message: string) {
      client.send(MSG_ERROR, { code, message } satisfies ErrorMessage);
    }

    private memberOf(client: Client): Member | undefined {
      return [...this.seats, ...this.spectators].find((m) => m.sessions.has(client.sessionId));
    }

    private connectedCount(): number {
      return [...this.seats, ...this.spectators].reduce((n, m) => n + m.sessions.size, 0);
    }

    private checkHost(client: Client): boolean {
      if ((client.auth as SessionUser).id !== this.hostId) {
        this.sendError(client, 'NOT_HOST', 'only the host can do that');
        return false;
      }
      if (this.setup) {
        this.sendError(client, 'STARTED', 'the game has started');
        return false;
      }
      return true;
    }

    /** The sender's seat in a started game, or null after telling them why not. */
    private seatOf(client: Client): number | null {
      if (!this.game) {
        this.sendError(client, 'NOT_STARTED', 'the game has not started');
        return null;
      }
      const userId = (client.auth as SessionUser).id;
      const seat = this.seats.findIndex((s) => s.user.id === userId);
      if (seat < 0) {
        this.sendError(client, 'NOT_SEATED', 'you are watching this game');
        return null;
      }
      return seat;
    }

    /** The host's seat in a started game, or null after telling the sender why not. */
    private hostSeat(client: Client): number | null {
      if (!this.game) {
        this.sendError(client, 'NOT_STARTED', 'the game has not started');
        return null;
      }
      const userId = (client.auth as SessionUser).id;
      if (userId !== this.hostId) {
        this.sendError(client, 'NOT_HOST', 'only the host can do that');
        return null;
      }
      return this.seats.findIndex((s) => s.user.id === userId);
    }

    private apply(client: Client, move: Move) {
      const result = tryMove(this.game!, move);
      if (!result.ok) return this.sendError(client, result.error.code, result.error.message);
      const before = activePlayers(this.game!);
      this.game = result.state;
      this.moves.push(move);
      // The mover is no longer idle, and in Take turns the next player's turn just began.
      const moved = Date.now();
      this.idleSince.set(move.player, moved);
      for (const p of activePlayers(this.game))
        if (!before.includes(p)) this.idleSince.set(p, moved);
      this.save(true);
      const message: MoveMessage = { index: this.moves.length - 1, move };
      // Which recorded tumble to play. Drawn after the dice, and only for looks.
      if (move.type === 'roll') message.tumble = randomInt(0, 2 ** 30);
      this.broadcast(MSG_MOVE, message);
      if (this.game.finished) {
        this.settlePayout();
        this.forget();
      }
    }

    /**
     * Saves the started game so a restart does not lose it: the whole game when it starts (or
     * after a failed save), then one row per move. Like `settlePayout`, the database may fail
     * and play carries on: the failure is logged and the next save tries a full rewrite. Games
     * where every seat is a guest are not saved: guests get a new id each login, so nobody
     * could ever take those seats back.
     */
    private save(justTheLastMove: boolean) {
      if (!cfg.db || !this.setup || this.seats.every((s) => isGuestId(s.user.id))) return;
      try {
        const last = this.moves.length - 1;
        if (justTheLastMove && this.saved) {
          appendMove(cfg.db, this.instanceId, last, this.moves[last]!);
        } else {
          saveGame(cfg.db, {
            instanceId: this.instanceId,
            gameId: this.gameId,
            setup: this.setup,
            seats: this.seats,
            hostId: this.hostId,
            moves: this.moves,
          });
        }
        this.saved = true;
      } catch (err) {
        this.saved = false;
        console.error(`could not save game ${this.gameId}`, err);
      }
    }

    /** Drops the saved game: it has finished, or it could not be restored. */
    private forget() {
      if (!cfg.db) return;
      try {
        deleteGame(cfg.db, this.instanceId);
      } catch (err) {
        console.error(`could not delete the saved game of ${this.instanceId}`, err);
      }
    }

    /**
     * Brings back this instance's unfinished game after a restart. Games not played for
     * `RESUME_WINDOW_MS` are purged first. Anything wrong with what was saved is logged and
     * discarded, and the table starts as a fresh lobby.
     */
    private restore() {
      if (!cfg.db) return;
      try {
        purgeGames(cfg.db, new Date(Date.now() - RESUME_WINDOW_MS));
      } catch (err) {
        console.error('could not purge old saved games', err);
      }
      try {
        const saved = loadGame(cfg.db, this.instanceId);
        if (saved && !this.adopt(saved)) this.forget();
      } catch (err) {
        console.error(`could not restore the saved game of ${this.instanceId}`, err);
        this.forget();
      }
    }

    /**
     * Takes a saved game as this table's own, checking it first: the rules engine must accept
     * the setup and replay every move. Throws on anything malformed. Returns false for a game
     * that had already finished, which is not brought back. Seats come back with no one in
     * them; their players reclaim them by user id when they rejoin, as after a dropped
     * connection. The idle clocks (for nudges) start from now, not from the last move.
     * A game that was ended early counts as finished too, so it is not brought back either.
     */
    private adopt(saved: SavedGame): boolean {
      const setup = saved.setup as GameSetup;
      const rows: unknown[] = Array.isArray(saved.seats) ? saved.seats : [];
      const seats: Member[] = rows.map((row) => {
        const r = isObject(row) ? row : {};
        const { id, name, avatar, tint } = r;
        if (typeof id !== 'string' || typeof name !== 'string' || !isTint(tint)) {
          throw new Error('a saved seat is malformed');
        }
        const user: SessionUser = { id, name, avatar: typeof avatar === 'string' ? avatar : null };
        return { user, sessions: new Set(), tint, equipped: this.loadEquipped(id) };
      });
      const game = replay(setup, saved.moves as Move[]);
      if (
        seats.length !== setup.players ||
        new Set(seats.map((s) => s.user.id)).size !== seats.length ||
        !seats.some((s) => s.user.id === saved.hostId)
      ) {
        throw new Error('the saved seats do not fit the game');
      }
      if (game.finished) return false;
      this.setup = setup;
      this.game = game;
      this.moves = saved.moves as Move[];
      this.gameId = saved.gameId;
      this.hostId = saved.hostId;
      this.seats = seats;
      this.idleSince.clear();
      const now = Date.now();
      for (const p of activePlayers(game)) this.idleSince.set(p, now);
      this.settings = {
        cardsPerPlayer: setup.cardsPerPlayer,
        playStyle: setup.playStyle,
        multipliers: setup.multipliers,
        turnOrder: setup.turnOrder.every((seat, i) => seat === i) ? 'fixed' : 'random',
      };
      return true;
    }

    /**
     * Pays the finished game's coins. The server alone does this, from its own
     * copy of the game: no client message can start or change a payout. It
     * runs once, and if recording fails the game still ends normally with no
     * coins rather than taking the table down with it. A game the host ended
     * early has no payout rows, so nothing is recorded or sent for it.
     */
    private settlePayout() {
      if (this.paid || !cfg.db) return;
      this.paid = true;
      try {
        const rows: PayoutRow[] = computePayouts(this.game!).flatMap((p) => {
          const { user } = this.seats[p.player]!;
          if (isGuestId(user.id) && !cfg.guestPayouts) return [];
          return [{ userId: user.id, coins: p.total, breakdown: p.breakdown }];
        });
        if (rows.length > 0 && payOut(cfg.db, this.gameId, rows)) {
          this.settled = rows.map((r) => ({ userId: r.userId, coins: r.coins, ...r.breakdown }));
          for (const r of rows) this.balances.set(r.userId, getBalance(cfg.db, r.userId));
          for (const client of this.clients) client.send(MSG_PAYOUT, this.payoutFor(client));
          for (const r of rows) this.pushWallet(r.userId);
        }
      } catch (err) {
        console.error(`payout failed for game ${this.gameId}`, err);
      }
    }

    private armEmptyTimer() {
      this.emptyTimer?.clear();
      this.emptyTimer = this.clock.setTimeout(() => this.disconnect(), cfg.emptyTimeoutMs);
    }
  };
}
