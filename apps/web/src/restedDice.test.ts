import { describe, expect, it } from 'vitest';
import type { GameSetup, Move } from '@rollhouse/rules';
import { restedDice } from './restedDice';

const setup: GameSetup = {
  players: 2,
  cardsPerPlayer: 1,
  playStyle: 'turns',
  turnOrder: [0, 1],
  multipliers: false,
};

const roll = (player: number): Move => ({ type: 'roll', player, values: [5, 3, 6, 2, 4] });

describe('restedDice', () => {
  it('is empty before any turn has ended', () => {
    expect(restedDice(setup, [])).toBeNull();
    expect(restedDice(setup, [roll(0)])).toBeNull();
  });

  it('keeps the dice of the turn just scored', () => {
    const moves: Move[] = [roll(0), { type: 'score', player: 0, card: 0, box: 'chance' }];
    expect(restedDice(setup, moves)).toEqual({ player: 0, values: [5, 3, 6, 2, 4] });
  });

  it('keeps the earlier dice when a turn is skipped without a roll', () => {
    const moves: Move[] = [
      roll(0),
      { type: 'score', player: 0, card: 0, box: 'chance' },
      { type: 'skip', player: 1 },
    ];
    expect(restedDice(setup, moves)?.player).toBe(0);
  });
});
