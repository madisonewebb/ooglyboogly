import type { GameState } from '@rollhouse/rules';
import type { Lobby } from '@rollhouse/shared';

/** Whether the viewer, sitting at `seat`, is the host. Spectators never are. */
export function isHost(lobby: Lobby, seat: number | null): boolean {
  return seat !== null && lobby.seats[seat]?.user.id === lobby.hostId;
}

/** The host can end a game that is still going; nobody else can. */
export function canEndGame(game: GameState, lobby: Lobby, seat: number | null): boolean {
  return !game.finished && isHost(lobby, seat);
}

/**
 * The seat the host could skip right now, or null. Only in Take turns, only
 * for someone else, and only once they are stalled: away from the table, or
 * (`waited`) idle as long as a nudge waits. The server checks all of this
 * again, with its own clock.
 */
export function skipTarget(
  game: GameState,
  lobby: Lobby,
  seat: number | null,
  waited: boolean,
): number | null {
  if (game.finished || game.setup.playStyle !== 'turns' || !isHost(lobby, seat)) return null;
  const up = game.setup.turnOrder[game.pointer]!;
  if (up === seat) return null;
  return lobby.seats[up]?.connected === false || waited ? up : null;
}

export const skipLabel = (name: string): string => `Skip ${name}'s turn`;

export const END_PROMPT =
  'End the game for everyone? Scores stay as they are, and no coins are paid.';

/** What the Results screen says when the host ended the game early. */
export const ENDED_EARLY = 'Game ended early. No coins this time.';

/**
 * The big line on the Results screen. A finished game names its winner; one
 * that was ended early only says who was ahead, because nobody won.
 */
export function resultsHeadline(names: readonly string[], endedEarly: boolean): string {
  if (names.length !== 1) return `A tie: ${names.join(' and ')}!`;
  return endedEarly ? `${names[0]} was ahead!` : `${names[0]} wins!`;
}
