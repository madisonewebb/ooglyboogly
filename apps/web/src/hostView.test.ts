import { describe, expect, it } from 'vitest';
import { applyMove, createGame, type GameSetup } from '@rollhouse/rules';
import type { Lobby } from '@rollhouse/shared';
import {
  canEndGame,
  ENDED_EARLY,
  END_PROMPT,
  isHost,
  resultsHeadline,
  skipLabel,
  skipTarget,
} from './hostView';

const setup = (playStyle: 'turns' | 'together'): GameSetup => ({
  players: 3,
  cardsPerPlayer: 1,
  playStyle,
  multipliers: false,
  turnOrder: [0, 1, 2],
});

const user = (id: string, name: string) => ({ id, name, avatar: null });
/** Madi (host) at seat 0, Mom at 1, Nana at 2; `away` seats are not connected. */
const lobbyWith = (away: number[] = []): Lobby =>
  ({
    seats: [user('a', 'Madi'), user('b', 'Mom'), user('c', 'Nana')].map((u, i) => ({
      user: u,
      connected: !away.includes(i),
    })),
    hostId: 'a',
    spectators: [],
  }) as unknown as Lobby;

/** A Take turns game where it is `up`'s turn (the first seats have each scored). */
const turnsGame = (up: number) => {
  let game = createGame(setup('turns'));
  for (let seat = 0; seat < up; seat++) {
    game = applyMove(game, { type: 'roll', player: seat, values: [1, 2, 3, 4, 5] });
    game = applyMove(game, { type: 'score', player: seat, card: 0, box: 'chance' });
  }
  return game;
};

describe('isHost', () => {
  it('is the seat whose user hosts the table, and never a spectator', () => {
    expect(isHost(lobbyWith(), 0)).toBe(true);
    expect(isHost(lobbyWith(), 1)).toBe(false);
    expect(isHost(lobbyWith(), null)).toBe(false);
    expect(isHost(lobbyWith(), 7)).toBe(false);
  });
});

describe('canEndGame', () => {
  it('is for the host, while the game is still going', () => {
    const game = createGame(setup('turns'));
    expect(canEndGame(game, lobbyWith(), 0)).toBe(true);
    expect(canEndGame(game, lobbyWith(), 1)).toBe(false);
    expect(canEndGame(game, lobbyWith(), null)).toBe(false);
    expect(canEndGame(applyMove(game, { type: 'end', player: 0 }), lobbyWith(), 0)).toBe(false);
  });
});

describe('skipTarget', () => {
  it('waits for the player who is up to be stalled', () => {
    const game = turnsGame(1);
    expect(skipTarget(game, lobbyWith(), 0, false)).toBeNull();
    expect(skipTarget(game, lobbyWith(), 0, true)).toBe(1);
  });

  it('does not wait for someone who is away', () => {
    expect(skipTarget(turnsGame(1), lobbyWith([1]), 0, false)).toBe(1);
    // Someone else being away does not matter: it is Mom's turn.
    expect(skipTarget(turnsGame(1), lobbyWith([2]), 0, false)).toBeNull();
  });

  it('is only for the host', () => {
    expect(skipTarget(turnsGame(2), lobbyWith([2]), 1, true)).toBeNull();
    expect(skipTarget(turnsGame(2), lobbyWith([2]), null, true)).toBeNull();
  });

  it('never offers the host their own turn', () => {
    expect(skipTarget(turnsGame(0), lobbyWith(), 0, true)).toBeNull();
  });

  it('is for Take turns, and for a game that is still going', () => {
    const together = createGame(setup('together'));
    expect(skipTarget(together, lobbyWith([1]), 0, true)).toBeNull();
    const over = applyMove(turnsGame(1), { type: 'end', player: 0 });
    expect(skipTarget(over, lobbyWith([1]), 0, true)).toBeNull();
  });
});

describe('wording', () => {
  it('names whose turn is skipped', () => {
    expect(skipLabel('Mom')).toBe("Skip Mom's turn");
  });

  it('asks plainly before ending, and says plainly afterwards', () => {
    expect(END_PROMPT).toContain('no coins');
    expect(ENDED_EARLY).toBe('Game ended early. No coins this time.');
  });

  it('calls the leader of an early end "ahead", not the winner', () => {
    expect(resultsHeadline(['Madi'], false)).toBe('Madi wins!');
    expect(resultsHeadline(['Madi'], true)).toBe('Madi was ahead!');
    expect(resultsHeadline(['Madi', 'Mom'], false)).toBe('A tie: Madi and Mom!');
    expect(resultsHeadline(['Madi', 'Mom'], true)).toBe('A tie: Madi and Mom!');
  });
});
