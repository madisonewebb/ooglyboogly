import { applyMove, createGame, type Die, type GameSetup, type Move } from '@rollhouse/rules';

/** The dice left lying by the turn that ended last: who rolled them and what they showed. */
export interface RestedDice {
  player: number;
  values: readonly Die[];
}

/** Reads the log for the dice of the last turn that ended with dice on the table. */
export function restedDice(setup: GameSetup, moves: readonly Move[]): RestedDice | null {
  let state = createGame(setup);
  let rested: RestedDice | null = null;
  for (const move of moves) {
    if (move.type === 'score' || move.type === 'skip') {
      const dice = state.players[move.player]?.turn.dice;
      if (dice) rested = { player: move.player, values: dice };
    }
    state = applyMove(state, move);
  }
  return rested;
}
