import { FINISH_COINS, scaled, SOLO_COINS, YATZY_COINS } from '@rollhouse/rules';
import type { PayoutMessage, SeatPayoutInfo } from '@rollhouse/shared';

/** "1 coin", "20 coins". */
export const coinsText = (n: number): string => `${n} ${n === 1 ? 'coin' : 'coins'}`;

/** How coins are earned in the game being set up, in the rules' own numbers. */
export function earnLine(cards: number, players: number): string {
  if (players === 1) return `Playing alone earns ${coinsText(SOLO_COINS)}.`;
  const finish = scaled(FINISH_COINS, cards);
  return `This game pays ${coinsText(finish)} for finishing, ${finish} more for winning and ${scaled(YATZY_COINS, cards)} for a Yatzy.`;
}

/** What one seat earned and why, ready to print under their name. */
export interface CoinLine {
  /** "+20 coins". */
  label: string;
  /** "10 for finishing, 10 for winning, 3 for a Yatzy", leaving out whatever was zero. */
  breakdown: string;
}

export function coinLine(seat: SeatPayoutInfo): CoinLine {
  const parts = [
    seat.finish > 0 ? `${seat.finish} for finishing` : '',
    seat.win > 0 ? `${seat.win} for winning` : '',
    seat.yatzy > 0 ? `${seat.yatzy} for a Yatzy` : '',
  ].filter(Boolean);
  return { label: `+${coinsText(seat.coins)}`, breakdown: parts.join(', ') };
}

/** The coin line for one player, or null when there is no payout or they were not paid. */
export function coinLineFor(payout: PayoutMessage | null, userId: string): CoinLine | null {
  const seat = payout?.seats.find((s) => s.userId === userId);
  return seat ? coinLine(seat) : null;
}

/** "You now have 42 coins", or null for someone with no balance (watching). */
export function balanceText(payout: PayoutMessage | null): string | null {
  return payout?.balance == null ? null : `You now have ${coinsText(payout.balance)}`;
}
