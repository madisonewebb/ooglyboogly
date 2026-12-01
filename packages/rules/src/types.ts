/** A die face, 1 to 6. */
export type Die = 1 | 2 | 3 | 4 | 5 | 6;

export const DICE_PER_ROLL = 5;
export const FACES = 6;
export const ROLLS_PER_TURN = 3;

export const UPPER_BOXES = ['ones', 'twos', 'threes', 'fours', 'fives', 'sixes'] as const;
export const LOWER_BOXES = [
  'threeKind',
  'fourKind',
  'fullHouse',
  'smallStraight',
  'largeStraight',
  'yatzy',
  'chance',
] as const;
export const BOXES = [...UPPER_BOXES, ...LOWER_BOXES] as const;

export type UpperBox = (typeof UPPER_BOXES)[number];
export type LowerBox = (typeof LOWER_BOXES)[number];
export type Box = (typeof BOXES)[number];

export const UPPER_BONUS = 35;
export const UPPER_BONUS_THRESHOLD = 63;
export const FULL_HOUSE = 25;
export const SMALL_STRAIGHT = 30;
export const LARGE_STRAIGHT = 40;
export const YATZY = 50;
/** Every further Yatzy on a card whose Yatzy box holds 50, with no limit (official rules). */
export const YATZY_BONUS = 100;

export const MIN_CARDS = 1;
export const MAX_CARDS = 5;
export const MIN_PLAYERS = 1;
export const MAX_PLAYERS = 8;

/** Take turns, or everyone at once (which also covers multi-day games). */
export type PlayStyle = 'turns' | 'together';

export interface GameSetup {
  /** Seats at the table, 1 to 8. Moves refer to players by seat index. */
  players: number;
  /** Scorecards per player, 1 to 5, the same for everyone. */
  cardsPerPlayer: number;
  playStyle: PlayStyle;
  /** Classic multipliers: card n's total counts n times. */
  multipliers: boolean;
  /**
   * Seat order for Take turns, a permutation of 0..players-1. The server
   * decides it (fixed, or shuffled at start) and records it here. Ignored in
   * Everyone at once.
   */
  turnOrder: readonly number[];
}

/** A roll records only the new values, one per free (unheld) die, left to right. */
export interface RollMove {
  type: 'roll';
  player: number;
  values: readonly Die[];
}

export interface HoldMove {
  type: 'hold';
  player: number;
  die: number;
  held: boolean;
}

export interface ScoreMove {
  type: 'score';
  player: number;
  card: number;
  box: Box;
}

/** Takes back the player's last score, until the next roll closes the window. */
export interface UndoMove {
  type: 'undo';
  player: number;
}

/**
 * Super power: once the rolls are spent, the player gets a fresh set of rolls
 * this turn, keeping the dice and holds they have.
 */
export interface ExtraTurnMove {
  type: 'extraTurn';
  player: number;
}

/** Super power: reopens a box on the player's own card that was scratched (scored 0). */
export interface UnscratchMove {
  type: 'unscratch';
  player: number;
  card: number;
  box: Box;
}

/**
 * Take turns: the seat that is up gives up its turn without scoring, because it
 * is stalled (the host's call). The turn passes on; the seat's boxes stay open
 * and it simply gets another turn later. `player` is the seat being skipped.
 */
export interface SkipMove {
  type: 'skip';
  player: number;
}

/**
 * Ends the game right now with the scores as they stand (the host's call).
 * `player` is the seat that ended it. An ended game is `abandoned`: it shows
 * its scores but pays nothing.
 */
export interface EndMove {
  type: 'end';
  player: number;
}

export type Move =
  RollMove | HoldMove | ScoreMove | UndoMove | ExtraTurnMove | UnscratchMove | SkipMove | EndMove;

export interface Card {
  /** Filled boxes and the points written in them. */
  readonly boxes: Readonly<Partial<Record<Box, number>>>;
  /** Extra Yatzys written on this card while its box held 50. */
  readonly yatzyBonuses: number;
}

export interface Turn {
  /** Null until the first roll of the turn. */
  readonly dice: readonly Die[] | null;
  readonly held: readonly boolean[];
  readonly rolls: number;
}

/** What an undo needs to put back. */
export interface UndoRecord {
  readonly card: number;
  readonly box: Box;
  readonly bonus: boolean;
  readonly turn: Turn;
  readonly pointer: number;
}

export interface PlayerState {
  readonly cards: readonly Card[];
  readonly turn: Turn;
  readonly lastScore: UndoRecord | null;
}

export interface GameState {
  readonly setup: GameSetup;
  readonly players: readonly PlayerState[];
  /** Index into setup.turnOrder of whoever is up (Take turns only). */
  readonly pointer: number;
  readonly finished: boolean;
  /** Finished early by an `end` move, not by filling every box: pays no coins. */
  readonly abandoned: boolean;
}

export type RuleErrorCode =
  | 'BAD_SETUP'
  | 'BAD_MOVE'
  | 'BAD_PLAYER'
  | 'GAME_OVER'
  | 'NOT_YOUR_TURN'
  | 'PLAYER_DONE'
  | 'NO_ROLLS_LEFT'
  | 'ALL_HELD'
  | 'BAD_VALUES'
  | 'MUST_ROLL_FIRST'
  | 'BAD_DIE'
  | 'BAD_CARD'
  | 'BAD_BOX'
  | 'BOX_FILLED'
  | 'JOKER_FORCED'
  | 'NOTHING_TO_UNDO'
  | 'ROLLS_LEFT'
  | 'NOT_A_ZERO'
  | 'NOT_TAKE_TURNS';

export class RuleError extends Error {
  readonly code: RuleErrorCode;
  constructor(code: RuleErrorCode, message: string) {
    super(message);
    this.name = 'RuleError';
    this.code = code;
  }
}
