import type { DatabaseSync } from 'node:sqlite';
import { type GameSetup, type GameState, type Move, replay } from '@rollhouse/rules';
import {
  isGuestId,
  isTint,
  type LobbySettings,
  type SessionUser,
  type TintId,
} from '@rollhouse/shared';
import { appendMove, deleteGame, loadGame, purgeGames, saveGame } from '../db';
import { isObject } from './settings';

/**
 * How long a started game waits, after its last move, to be picked up again after a restart
 * (or after its table closed empty). Long, because "Everyone at once" games may span days.
 */
export const RESUME_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** What the store needs to know about a seat to bring it back. */
export interface SavedSeat {
  user: SessionUser;
  tint: TintId;
}

/** A started game, as the room hands it over to be saved. */
export interface RunningGame {
  gameId: string;
  setup: GameSetup;
  /** The seats in seat order. */
  seats: readonly SavedSeat[];
  hostId: string;
  moves: readonly Move[];
}

/** A saved game that checked out: the engine accepted its setup and every one of its moves. */
export interface RestoredGame {
  gameId: string;
  setup: GameSetup;
  game: GameState;
  moves: Move[];
  hostId: string;
  /** Seats with no one in them; their players reclaim them by user id when they rejoin. */
  seats: SavedSeat[];
  settings: LobbySettings;
}

/**
 * One table's saved game: it survives a server restart. Like the payout, the database may
 * fail and play carries on: failures are logged, and the next save tries a full rewrite.
 */
export class GameStore {
  /** False after a failed save, so the next one rewrites the whole game, not just one move. */
  private saved = true;

  /** `instanceId` is the Discord instance the table is for: the key of its saved game. */
  constructor(
    private readonly db: DatabaseSync | null,
    private readonly instanceId: string,
  ) {}

  /**
   * Saves the started game so a restart does not lose it: the whole game when it starts (or
   * after a failed save), then one row per move. Games where every seat is a guest are not
   * saved: guests get a new id each login, so nobody could ever take those seats back.
   */
  save(game: RunningGame, justTheLastMove: boolean) {
    if (!this.db || game.seats.every((s) => isGuestId(s.user.id))) return;
    try {
      const last = game.moves.length - 1;
      if (justTheLastMove && this.saved) {
        appendMove(this.db, this.instanceId, last, game.moves[last]!);
      } else {
        saveGame(this.db, { instanceId: this.instanceId, ...game });
      }
      this.saved = true;
    } catch (err) {
      this.saved = false;
      console.error(`could not save game ${game.gameId}`, err);
    }
  }

  /** Drops the saved game: it has finished, or it could not be restored. */
  forget() {
    if (!this.db) return;
    try {
      deleteGame(this.db, this.instanceId);
    } catch (err) {
      console.error(`could not delete the saved game of ${this.instanceId}`, err);
    }
  }

  /**
   * Brings back this instance's unfinished game after a restart. Games not played for
   * `RESUME_WINDOW_MS` are purged first. Anything wrong with what was saved is logged and
   * discarded, and the table starts as a fresh lobby (null).
   */
  restore(): RestoredGame | null {
    if (!this.db) return null;
    try {
      purgeGames(this.db, new Date(Date.now() - RESUME_WINDOW_MS));
    } catch (err) {
      console.error('could not purge old saved games', err);
    }
    try {
      const restored = this.load(this.db);
      if (!restored) this.forget();
      return restored;
    } catch (err) {
      console.error(`could not restore the saved game of ${this.instanceId}`, err);
      this.forget();
      return null;
    }
  }

  /**
   * Reads the saved game and checks it: the rules engine must accept the setup and replay every
   * move. Throws on anything malformed. Returns null when there is nothing to bring back: no
   * saved game, or one that had already finished (which includes a game the host ended early).
   */
  private load(db: DatabaseSync): RestoredGame | null {
    const saved = loadGame(db, this.instanceId);
    if (!saved) return null;
    const setup = saved.setup as GameSetup;
    const rows: unknown[] = Array.isArray(saved.seats) ? saved.seats : [];
    const seats: SavedSeat[] = rows.map((row) => {
      const r = isObject(row) ? row : {};
      const { id, name, avatar, tint } = r;
      if (typeof id !== 'string' || typeof name !== 'string' || !isTint(tint)) {
        throw new Error('a saved seat is malformed');
      }
      const user: SessionUser = { id, name, avatar: typeof avatar === 'string' ? avatar : null };
      return { user, tint };
    });
    const game = replay(setup, saved.moves as Move[]);
    if (
      seats.length !== setup.players ||
      new Set(seats.map((s) => s.user.id)).size !== seats.length ||
      !seats.some((s) => s.user.id === saved.hostId)
    ) {
      throw new Error('the saved seats do not fit the game');
    }
    if (game.finished) return null;
    return {
      gameId: saved.gameId,
      setup,
      game,
      moves: saved.moves as Move[],
      hostId: saved.hostId,
      seats,
      settings: {
        cardsPerPlayer: setup.cardsPerPlayer,
        playStyle: setup.playStyle,
        multipliers: setup.multipliers,
        turnOrder: setup.turnOrder.every((seat, i) => seat === i) ? 'fixed' : 'random',
      },
    };
  }
}
