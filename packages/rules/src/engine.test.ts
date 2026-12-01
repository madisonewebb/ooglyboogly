import { describe, expect, it } from 'vitest';
import {
  activePlayers,
  applyMove,
  createGame,
  isPlayerDone,
  replay,
  tryMove,
  validateSetup,
} from './engine';
import { card, d, newGame, setup, withCard } from './test-helpers';
import {
  BOXES,
  type Box,
  type Die,
  type GameState,
  type Move,
  RuleError,
  type RuleErrorCode,
} from './types';

const play = (state: GameState, ...moves: Move[]) => moves.reduce(applyMove, state);
const roll = (player: number, faces: string): Move => ({ type: 'roll', player, values: d(faces) });
const score = (player: number, box: Box, cardIndex = 0): Move => ({
  type: 'score',
  player,
  card: cardIndex,
  box,
});
const hold = (player: number, die: number, held = true): Move => ({
  type: 'hold',
  player,
  die,
  held,
});
const undo = (player: number): Move => ({ type: 'undo', player });

function expectError(state: GameState, move: Move, code: RuleErrorCode) {
  const result = tryMove(state, move);
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.error.code).toBe(code);
}

describe('setup', () => {
  it('creates empty cards for every player', () => {
    const g = createGame(setup({ players: 3, cardsPerPlayer: 5 }));
    expect(g.players).toHaveLength(3);
    expect(g.players.every((p) => p.cards.length === 5)).toBe(true);
    expect(g.finished).toBe(false);
  });

  it.each([
    [{ players: 0 }],
    [{ players: 9 }],
    [{ players: 1.5 }],
    [{ cardsPerPlayer: 0 }],
    [{ cardsPerPlayer: 6 }],
    [{ playStyle: 'race' as never }],
    [{ multipliers: 'yes' as never }],
    [{ players: 2, turnOrder: [0] }],
    [{ players: 2, turnOrder: [0, 0] }],
    [{ players: 2, turnOrder: [1, 2] }],
    [{ players: 2, turnOrder: 'ab' as never }],
  ])('rejects %j', (over) => {
    expect(() => validateSetup(setup(over))).toThrow(RuleError);
  });

  it('accepts 1 to 8 players and 1 to 5 cards', () => {
    for (const players of [1, 8]) {
      for (const cardsPerPlayer of [1, 5]) {
        expect(() => validateSetup(setup({ players, cardsPerPlayer }))).not.toThrow();
      }
    }
  });

  it('does not share the turn order array with the caller', () => {
    const order = [1, 0];
    const g = createGame(setup({ players: 2, turnOrder: order }));
    order[0] = 0;
    expect(g.setup.turnOrder).toEqual([1, 0]);
  });
});

describe('rolling and holding', () => {
  it('rolls all five dice first, then only the free ones', () => {
    let g = play(newGame(), roll(0, '12345'), hold(0, 0), hold(0, 4));
    g = play(g, roll(0, '666'));
    expect(g.players[0]!.turn.dice).toEqual(d('16665'));
    expect(g.players[0]!.turn.rolls).toBe(2);
  });

  it('lets a held die be released', () => {
    const g = play(newGame(), roll(0, '12345'), hold(0, 2), hold(0, 2, false), roll(0, '66666'));
    expect(g.players[0]!.turn.dice).toEqual(d('66666'));
  });

  it('allows three rolls a turn', () => {
    const g = play(newGame(), roll(0, '11111'), roll(0, '22222'), roll(0, '33333'));
    expectError(g, roll(0, '44444'), 'NO_ROLLS_LEFT');
    expectError(g, hold(0, 1), 'NO_ROLLS_LEFT');
  });

  it('needs one value per free die, each 1 to 6', () => {
    const g = play(newGame(), roll(0, '12345'), hold(0, 0));
    expectError(g, roll(0, '12345'), 'BAD_VALUES');
    expectError(g, roll(0, '123'), 'BAD_VALUES');
    expectError(g, { type: 'roll', player: 0, values: [0, 1, 2, 3] as Die[] }, 'BAD_VALUES');
    expectError(g, { type: 'roll', player: 0, values: [7, 1, 2, 3] as Die[] }, 'BAD_VALUES');
    expectError(g, { type: 'roll', player: 0, values: [1.5, 1, 2, 3] as Die[] }, 'BAD_VALUES');
    expectError(g, { type: 'roll', player: 0, values: 'abcd' as never }, 'BAD_VALUES');
  });

  it('refuses a roll with every die held', () => {
    const g = play(newGame(), roll(0, '12345'), ...[0, 1, 2, 3, 4].map((i) => hold(0, i)));
    expectError(g, roll(0, ''), 'ALL_HELD');
  });

  it('only holds after a roll, and only real dice', () => {
    expectError(newGame(), hold(0, 0), 'MUST_ROLL_FIRST');
    const g = play(newGame(), roll(0, '12345'));
    expectError(g, hold(0, 5), 'BAD_DIE');
    expectError(g, hold(0, -1), 'BAD_DIE');
    expectError(g, { type: 'hold', player: 0, die: 0, held: 'yes' as never }, 'BAD_DIE');
  });

  it('starts each turn with fresh dice and no holds', () => {
    const g = play(newGame(), roll(0, '12345'), hold(0, 0), score(0, 'chance'));
    expect(g.players[0]!.turn).toEqual({
      dice: null,
      held: [false, false, false, false, false],
      rolls: 0,
    });
  });
});

describe('scoring', () => {
  it('writes the roll into one box on the chosen card', () => {
    const g = play(newGame({ cardsPerPlayer: 3 }), roll(0, '33322'), score(0, 'fullHouse', 2));
    expect(g.players[0]!.cards[2]!.boxes).toEqual({ fullHouse: 25 });
    expect(g.players[0]!.cards[0]!.boxes).toEqual({});
  });

  it('can write a 0', () => {
    const g = play(newGame(), roll(0, '12346'), score(0, 'largeStraight'));
    expect(g.players[0]!.cards[0]!.boxes.largeStraight).toBe(0);
  });

  it('rejects scoring before rolling, bad cards, bad boxes and filled boxes', () => {
    expectError(newGame(), score(0, 'chance'), 'MUST_ROLL_FIRST');
    const g = play(newGame({ cardsPerPlayer: 2 }), roll(0, '12345'));
    expectError(g, score(0, 'chance', 2), 'BAD_CARD');
    expectError(g, score(0, 'chance', -1), 'BAD_CARD');
    expectError(g, score(0, 'bogus' as Box), 'BAD_BOX');
    const filled = withCard(g, 0, 1, card({ chance: 20 }));
    expectError(filled, score(0, 'chance', 1), 'BOX_FILLED');
  });

  it('enforces the joker order', () => {
    const g = withCard(play(newGame(), roll(0, '44444')), 0, 0, card({ yatzy: 50 }));
    expectError(g, score(0, 'chance'), 'JOKER_FORCED');
    const next = applyMove(g, score(0, 'fours'));
    expect(next.players[0]!.cards[0]).toEqual({
      boxes: { yatzy: 50, fours: 20 },
      yatzyBonuses: 1,
    });
  });

  it('awards the bonus per card: a 50 on card 1 earns nothing on card 2', () => {
    let g = play(newGame({ cardsPerPlayer: 2 }), roll(0, '55555'), score(0, 'yatzy', 0));
    g = play(g, roll(0, '55555'), score(0, 'yatzy', 1));
    expect(g.players[0]!.cards[1]).toEqual({ boxes: { yatzy: 50 }, yatzyBonuses: 0 });
    g = play(g, roll(0, '55555'), score(0, 'fives', 0));
    expect(g.players[0]!.cards[0]!.yatzyBonuses).toBe(1);
  });

  it('keeps adding bonuses past three on a card', () => {
    let g = play(newGame(), roll(0, '55555'), score(0, 'yatzy'));
    for (const box of ['fives', 'chance', 'fullHouse', 'smallStraight'] as const) {
      g = play(g, roll(0, '55555'), score(0, box));
    }
    expect(g.players[0]!.cards[0]!.yatzyBonuses).toBe(4);
    expect(g.players[0]!.cards[0]!.boxes).toMatchObject({
      chance: 25,
      fullHouse: 25,
      smallStraight: 30,
    });
  });

  it('applies the joker without a bonus when the card’s box holds 0', () => {
    let g = play(newGame(), roll(0, '12346'), score(0, 'yatzy'));
    g = play(g, roll(0, '22222'));
    expectError(g, score(0, 'chance'), 'JOKER_FORCED');
    g = applyMove(g, score(0, 'twos'));
    expect(g.players[0]!.cards[0]).toEqual({
      boxes: { yatzy: 0, twos: 10 },
      yatzyBonuses: 0,
    });
  });
});

describe('take turns', () => {
  const game = () => newGame({ players: 3, turnOrder: [2, 0, 1] });

  it('follows the turn order and wraps around', () => {
    let g = game();
    expect(activePlayers(g)).toEqual([2]);
    expectError(g, roll(0, '12345'), 'NOT_YOUR_TURN');
    g = play(g, roll(2, '12345'), score(2, 'chance'));
    expect(activePlayers(g)).toEqual([0]);
    g = play(g, roll(0, '12345'), score(0, 'chance'), roll(1, '12345'), score(1, 'chance'));
    expect(activePlayers(g)).toEqual([2]);
  });

  it('lets the scorer undo until the next player rolls', () => {
    const before = play(game(), roll(2, '33322'), hold(2, 0));
    const scored = applyMove(before, score(2, 'fullHouse'));
    expect(activePlayers(scored)).toEqual([0]);
    expectError(scored, undo(0), 'NOTHING_TO_UNDO'); // not seat 0's score
    const undone = applyMove(scored, undo(2));
    expect(undone).toEqual(before);
    expect(activePlayers(undone)).toEqual([2]);

    const rolled = applyMove(scored, roll(0, '12345'));
    expectError(rolled, undo(2), 'NOTHING_TO_UNDO');
  });

  it('can undo, rescore elsewhere, and undo again', () => {
    let g = play(game(), roll(2, '33322'), score(2, 'fullHouse'), undo(2));
    g = play(g, score(2, 'threes'));
    expect(g.players[2]!.cards[0]!.boxes).toEqual({ threes: 9 });
    g = applyMove(g, undo(2));
    expect(g.players[2]!.cards[0]!.boxes).toEqual({});
    expectError(g, undo(2), 'NOTHING_TO_UNDO');
  });

  it('takes the bonus back on undo', () => {
    const base = withCard(play(game(), roll(2, '66666')), 2, 0, card({ yatzy: 50 }));
    const g = play(base, score(2, 'sixes'), undo(2));
    expect(g).toEqual(base);
  });
});

describe('everyone at once', () => {
  const game = () => newGame({ players: 2, playStyle: 'together' });

  it('lets every player act at their own pace', () => {
    let g = game();
    expect(activePlayers(g)).toEqual([0, 1]);
    g = play(g, roll(1, '12345'), roll(0, '66666'), score(0, 'yatzy'), roll(0, '11111'));
    expect(g.players[1]!.turn.rolls).toBe(1);
    expect(g.players[0]!.turn.rolls).toBe(1);
  });

  it('keeps your undo open while others roll, and closes it on your own roll', () => {
    const before = play(game(), roll(0, '12345'));
    let g = play(before, score(0, 'largeStraight'), roll(1, '22222'));
    const undone = applyMove(g, undo(0));
    expect(undone.players[0]).toEqual(before.players[0]);
    g = applyMove(g, roll(0, '12345'));
    expectError(g, undo(0), 'NOTHING_TO_UNDO');
  });

  it('stops a finished player but lets the others carry on', () => {
    const full = Object.fromEntries(BOXES.filter((b) => b !== 'chance').map((b) => [b, 0]));
    let g = withCard(game(), 0, 0, card(full));
    g = withCard(g, 1, 0, card(full));
    g = play(g, roll(0, '12345'), score(0, 'chance'));
    expect(isPlayerDone(g, 0)).toBe(true);
    expect(activePlayers(g)).toEqual([1]);
    expectError(g, roll(0, '12345'), 'PLAYER_DONE');
    g = play(g, roll(1, '12345'), score(1, 'chance'));
    expect(g.finished).toBe(true);
  });
});

describe('game over', () => {
  it('ends when every box on every card is filled, and refuses further moves', () => {
    let g = newGame();
    for (const box of BOXES) g = play(g, roll(0, '12346'), score(0, box));
    expect(g.finished).toBe(true);
    expect(activePlayers(g)).toEqual([]);
    expectError(g, roll(0, '12345'), 'GAME_OVER');
    expectError(g, undo(0), 'GAME_OVER');
  });
});

describe('moves in general', () => {
  it('rejects unknown seats and unknown move types', () => {
    expectError(newGame(), roll(1, '12345'), 'BAD_PLAYER');
    expectError(newGame(), roll(-1, '12345'), 'BAD_PLAYER');
    expectError(newGame(), { type: 'cheat', player: 0 } as never, 'BAD_MOVE');
  });

  it('never mutates the state it is given', () => {
    const g = play(newGame({ players: 2 }), roll(0, '12345'));
    const snapshot = JSON.parse(JSON.stringify(g)) as GameState;
    applyMove(g, hold(0, 1));
    applyMove(g, score(0, 'chance'));
    expect(g).toEqual(snapshot);
  });

  it('rethrows errors that are not rule errors', () => {
    const broken = { ...newGame(), players: null } as unknown as GameState;
    expect(() => tryMove(broken, roll(0, '12345'))).toThrow(TypeError);
  });

  it('rebuilds the same state from the move list', () => {
    const s = setup({ players: 2, cardsPerPlayer: 2, turnOrder: [1, 0] });
    const moves: Move[] = [roll(1, '12345'), hold(1, 0), roll(1, '6543'), score(1, 'chance', 1)];
    const live = moves.reduce(applyMove, createGame(s));
    expect(replay(s, moves)).toEqual(live);
  });
});

describe('extra turn', () => {
  const spent = (over = {}) =>
    play(newGame(over), roll(0, '12345'), hold(0, 0), roll(0, '6666'), roll(0, '6666'));

  it('gives a fresh set of rolls and keeps the dice and holds', () => {
    const g = spent();
    expect(g.players[0]!.turn.rolls).toBe(3);
    const after = applyMove(g, { type: 'extraTurn', player: 0 });
    expect(after.players[0]!.turn.rolls).toBe(0);
    expect(after.players[0]!.turn.dice).toEqual(g.players[0]!.turn.dice);
    expect(after.players[0]!.turn.held).toEqual(g.players[0]!.turn.held);
    // Holding works again, and so do three more rolls.
    const more = play(after, hold(0, 1), roll(0, '666'), roll(0, '666'), roll(0, '666'));
    expect(more.players[0]!.turn.rolls).toBe(3);
    expectError(more, roll(0, '666'), 'NO_ROLLS_LEFT');
  });

  it('is only for spent rolls', () => {
    expectError(newGame(), { type: 'extraTurn', player: 0 }, 'ROLLS_LEFT');
    expectError(play(newGame(), roll(0, '12345')), { type: 'extraTurn', player: 0 }, 'ROLLS_LEFT');
  });

  it('needs it to be your turn in Take turns', () => {
    const g = play(newGame({ players: 2 }), roll(0, '12345'));
    expectError(g, { type: 'extraTurn', player: 1 }, 'NOT_YOUR_TURN');
  });

  it('works in Everyone at once, until you are done', () => {
    const g = play(newGame({ players: 2, playStyle: 'together' }), roll(1, '1'.repeat(5)));
    const spent1 = play(g, roll(1, '22222'), roll(1, '33333'));
    expect(applyMove(spent1, { type: 'extraTurn', player: 1 }).players[1]!.turn.rolls).toBe(0);
    const full = Object.fromEntries(BOXES.map((b) => [b, 1]));
    const done = withCard(spent1, 1, 0, card(full));
    expectError(done, { type: 'extraTurn', player: 1 }, 'PLAYER_DONE');
  });

  it('is refused once the game is over', () => {
    const g = { ...spent(), finished: true };
    expectError(g, { type: 'extraTurn', player: 0 }, 'GAME_OVER');
  });

  it('can still score afterwards, and score undoes as before', () => {
    const g = play(spent(), { type: 'extraTurn', player: 0 }, score(0, 'chance'));
    expect(g.players[0]!.cards[0]!.boxes.chance).toBe(25);
    expect(applyMove(g, undo(0)).players[0]!.turn.rolls).toBe(0);
  });
});

describe('unscratch', () => {
  const un = (card: number, box: Box, player = 0): Move => ({
    type: 'unscratch',
    player,
    card,
    box,
  });
  const scratched = () =>
    withCard(newGame({ cardsPerPlayer: 2 }), 0, 1, card({ yatzy: 0, ones: 3 }));

  it('reopens a scratched box so it can be scored again', () => {
    const g = applyMove(scratched(), un(1, 'yatzy'));
    expect(g.players[0]!.cards[1]!.boxes).toEqual({ ones: 3 });
    const again = play(g, roll(0, '11111'), score(0, 'yatzy', 1));
    expect(again.players[0]!.cards[1]!.boxes.yatzy).toBe(50);
  });

  it('only reopens a box holding a zero', () => {
    expectError(scratched(), un(1, 'ones'), 'NOT_A_ZERO');
    expectError(scratched(), un(1, 'twos'), 'NOT_A_ZERO');
  });

  it('needs a real card and box', () => {
    expectError(scratched(), un(2, 'yatzy'), 'BAD_CARD');
    expectError(scratched(), un(-1, 'yatzy'), 'BAD_CARD');
    expectError(scratched(), un(1, 'nope' as Box), 'BAD_BOX');
    expectError(scratched(), un(1, 'yatzy', 3), 'BAD_PLAYER');
  });

  it('is refused once the game is over', () => {
    expectError({ ...scratched(), finished: true }, un(1, 'yatzy'), 'GAME_OVER');
  });

  it('works on a player who is done in Everyone at once', () => {
    const full = { ...Object.fromEntries(BOXES.map((b) => [b, 1])), yatzy: 0 };
    const g = withCard(newGame({ players: 2, playStyle: 'together' }), 0, 0, card(full));
    expect(isPlayerDone(g, 0)).toBe(true);
    expect(isPlayerDone(applyMove(g, un(0, 'yatzy')), 0)).toBe(false);
  });

  it('drops the undo window of the score it reopened, and only that one', () => {
    // Scratch chance with 12345?? Score 'yatzy' with no yatzy: a zero, undoable.
    const rolled = play(newGame({ cardsPerPlayer: 2 }), roll(0, '12346'));
    const scored = applyMove(rolled, score(0, 'yatzy', 0));
    expect(scored.players[0]!.cards[0]!.boxes.yatzy).toBe(0);
    expect(scored.players[0]!.lastScore).not.toBeNull();
    // Reopening another card's box leaves the undo alone.
    const other = withCard(scored, 0, 1, card({ yatzy: 0 }));
    expect(applyMove(other, un(1, 'yatzy')).players[0]!.lastScore).not.toBeNull();
    // Reopening the very box clears it, so undo is refused.
    const reopened = applyMove(scored, un(0, 'yatzy'));
    expect(reopened.players[0]!.lastScore).toBeNull();
    expectError(reopened, undo(0), 'NOTHING_TO_UNDO');
  });

  it('replays with the rest of the moves', () => {
    const s = setup({ cardsPerPlayer: 1 });
    const moves: Move[] = [roll(0, '12346'), score(0, 'yatzy'), un(0, 'yatzy'), roll(0, '11111')];
    expect(replay(s, moves).players[0]!.cards[0]!.boxes).toEqual({});
  });
});

describe('turns after a super power', () => {
  it('skips a player whose cards are full while others still play', () => {
    const full = Object.fromEntries(BOXES.map((b) => [b, 1]));
    const almost = { ...full, chance: undefined } as never;
    delete (almost as Record<string, unknown>)['chance'];
    let g = newGame({ players: 3 });
    g = withCard(g, 1, 0, card(full));
    g = withCard(g, 2, 0, card(almost));
    g = play(g, roll(0, '12345'), score(0, 'chance'));
    expect(g.pointer).toBe(2);
    g = play(g, roll(2, '12345'), score(2, 'chance'));
    // Seat 0 still has boxes; seat 1 is done and is passed over.
    expect(g.pointer).toBe(0);
  });
});

describe('skip', () => {
  const skip = (player: number): Move => ({ type: 'skip', player });
  const game = () => newGame({ players: 3, turnOrder: [2, 0, 1] });

  it('ends the turn of the seat that is up without scoring, and passes it on', () => {
    const before = play(game(), roll(2, '12345'), hold(2, 0));
    const g = applyMove(before, skip(2));
    expect(g.pointer).toBe(1);
    expect(activePlayers(g)).toEqual([0]);
    // The skipped seat's dice are gone and nothing was written.
    expect(g.players[2]!.turn).toEqual({
      dice: null,
      held: [false, false, false, false, false],
      rolls: 0,
    });
    expect(g.players[2]!.cards).toEqual(before.players[2]!.cards);
    expect(g.finished).toBe(false);
  });

  it('works before the seat has rolled at all', () => {
    const g = applyMove(game(), skip(2));
    expect(activePlayers(g)).toEqual([0]);
    expect(g.players[2]!.turn.rolls).toBe(0);
  });

  it('gives the skipped seat another turn later, when the order comes round', () => {
    let g = play(game(), skip(2), roll(0, '12345'), score(0, 'chance'));
    g = play(g, roll(1, '12345'), score(1, 'chance'));
    expect(activePlayers(g)).toEqual([2]);
    g = play(g, roll(2, '12345'), score(2, 'chance'));
    expect(g.players[2]!.cards[0]!.boxes).toEqual({ chance: 15 });
  });

  it('closes everyone’s undo window, like a roll does', () => {
    const scored = play(game(), roll(2, '12345'), score(2, 'chance'));
    const g = applyMove(scored, skip(0));
    expectError(g, undo(2), 'NOTHING_TO_UNDO');
    expect(g.players.every((p) => p.lastScore === null)).toBe(true);
  });

  it('only works for the seat whose turn it is', () => {
    expectError(game(), skip(0), 'NOT_YOUR_TURN');
    expectError(game(), skip(1), 'NOT_YOUR_TURN');
  });

  it('needs a real seat, and a game that is not over', () => {
    expectError(game(), skip(3), 'BAD_PLAYER');
    expectError(game(), skip(-1), 'BAD_PLAYER');
    const over = applyMove(game(), { type: 'end', player: 0 });
    expectError(over, skip(2), 'GAME_OVER');
  });

  it('is for Take turns only', () => {
    expectError(newGame({ players: 2, playStyle: 'together' }), skip(0), 'NOT_TAKE_TURNS');
  });

  it('passes over a seat whose cards are full, and stays put when nobody else is left', () => {
    const full = Object.fromEntries(BOXES.map((b) => [b, 1]));
    let g = withCard(newGame({ players: 3 }), 1, 0, card(full));
    expect(applyMove(g, skip(0)).pointer).toBe(2);
    // Only seat 0 has boxes left: skipping hands the turn straight back to them.
    g = withCard(g, 2, 0, card(full));
    const again = applyMove(g, skip(0));
    expect(again.pointer).toBe(0);
    expect(again.players[0]!.turn.rolls).toBe(0);
  });

  it('is a move like any other: it replays', () => {
    const s = setup({ players: 3, turnOrder: [2, 0, 1] });
    const moves: Move[] = [roll(2, '12345'), skip(2), roll(0, '66666'), skip(0), skip(1)];
    const live = moves.reduce(applyMove, createGame(s));
    expect(replay(s, moves)).toEqual(live);
    expect(live.pointer).toBe(0);
  });

  it('never mutates the state it is given', () => {
    const g = play(game(), roll(2, '12345'));
    const snapshot = JSON.parse(JSON.stringify(g)) as GameState;
    applyMove(g, skip(2));
    expect(g).toEqual(snapshot);
  });
});

describe('end', () => {
  const end = (player: number): Move => ({ type: 'end', player });

  it('finishes the game where it stands, flagged as abandoned', () => {
    const before = play(newGame({ players: 2 }), roll(0, '12345'), score(0, 'chance'));
    const g = applyMove(before, end(1));
    expect(g.finished).toBe(true);
    expect(g.abandoned).toBe(true);
    expect(activePlayers(g)).toEqual([]);
    // Scores stay exactly as they were.
    expect(g.players.map((p) => p.cards)).toEqual(before.players.map((p) => p.cards));
  });

  it('works in either play style, and on a game nobody has rolled in', () => {
    expect(applyMove(newGame({ players: 2, playStyle: 'together' }), end(0)).abandoned).toBe(true);
    expect(applyMove(newGame(), end(0)).abandoned).toBe(true);
  });

  it('is only legal for a real seat in a live game', () => {
    expectError(newGame({ players: 2 }), end(2), 'BAD_PLAYER');
    const over = applyMove(newGame(), end(0));
    expectError(over, end(0), 'GAME_OVER');
    expectError(over, roll(0, '12345'), 'GAME_OVER');
    expectError(over, undo(0), 'GAME_OVER');
  });

  it('leaves a game that is played out marked as not abandoned', () => {
    let g = newGame();
    expect(g.abandoned).toBe(false);
    for (const box of BOXES) g = play(g, roll(0, '12346'), score(0, box));
    expect(g.finished).toBe(true);
    expect(g.abandoned).toBe(false);
  });

  it('is a move like any other: it replays', () => {
    const s = setup({ players: 2 });
    const moves: Move[] = [roll(0, '12345'), score(0, 'chance'), end(0)];
    const live = moves.reduce(applyMove, createGame(s));
    expect(replay(s, moves)).toEqual(live);
    expect(live.abandoned).toBe(true);
  });
});
