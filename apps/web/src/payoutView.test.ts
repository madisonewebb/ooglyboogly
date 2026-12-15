import { describe, expect, it } from 'vitest';
import type { PayoutMessage } from '@rollhouse/shared';
import { balanceText, coinLine, coinLineFor, coinsText, earnLine } from './payoutView';

const seat = (userId: string, finish: number, win: number, yatzy: number) => ({
  userId,
  coins: finish + win + yatzy,
  finish,
  win,
  yatzy,
});

const payout: PayoutMessage = {
  seats: [seat('winner', 10, 10, 3), seat('other', 10, 0, 0)],
  balance: 42,
};

describe('coinsText', () => {
  it('says 1 coin and N coins', () => {
    expect(coinsText(1)).toBe('1 coin');
    expect(coinsText(0)).toBe('0 coins');
    expect(coinsText(23)).toBe('23 coins');
  });
});

describe('coinLine', () => {
  it('shows the total and every part that paid', () => {
    expect(coinLine(payout.seats[0]!)).toEqual({
      label: '+23 coins',
      breakdown: '10 for finishing, 10 for winning, 3 for a Yatzy',
    });
  });

  it('leaves out parts that paid nothing', () => {
    expect(coinLine(payout.seats[1]!)).toEqual({
      label: '+10 coins',
      breakdown: '10 for finishing',
    });
    expect(coinLine(seat('x', 3, 0, 1)).breakdown).toBe('3 for finishing, 1 for a Yatzy');
  });

  it('says +1 coin for a solo game', () => {
    expect(coinLine(seat('solo', 1, 0, 0))).toEqual({
      label: '+1 coin',
      breakdown: '1 for finishing',
    });
  });
});

describe('coinLineFor', () => {
  it('finds the line for a paid player', () => {
    expect(coinLineFor(payout, 'other')!.label).toBe('+10 coins');
  });

  it('is null with no payout at all', () => {
    expect(coinLineFor(null, 'winner')).toBeNull();
  });

  it('is null for someone who was not paid', () => {
    expect(coinLineFor(payout, 'a-spectator')).toBeNull();
  });
});

describe('balanceText', () => {
  it('shows the viewer their new total', () => {
    expect(balanceText(payout)).toBe('You now have 42 coins');
    expect(balanceText({ ...payout, balance: 1 })).toBe('You now have 1 coin');
  });

  it('shows nothing to a spectator or when there is no payout', () => {
    expect(balanceText({ ...payout, balance: null })).toBeNull();
    expect(balanceText(null)).toBeNull();
  });
});

describe('earnLine', () => {
  it('quotes what the game being set up will pay', () => {
    expect(earnLine(3, 2)).toBe(
      'This game pays 10 coins for finishing, 10 more for winning and 3 for a Yatzy.',
    );
    expect(earnLine(1, 4)).toBe(
      'This game pays 3 coins for finishing, 3 more for winning and 1 for a Yatzy.',
    );
    expect(earnLine(5, 1)).toBe('Playing alone earns 1 coin.');
  });
});
