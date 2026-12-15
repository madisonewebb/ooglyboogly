import { animate, motion, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import {
  type GameState,
  LOWER_BOXES,
  playerTotal,
  type PlayerTotal,
  UPPER_BOXES,
} from '@rollhouse/rules';
import type { Lobby, PayoutMessage, Seat } from '@rollhouse/shared';
import { Avatar } from '../Avatar';
import { BrandBar } from '../Brand';
import { Choice } from '../Choice';
import { Sparkles } from '../Sparkles';
import { tintOf, tintVars } from '../tint';
import { CauldronCoinIcon, CrownIcon } from '../icons';
import { ENDED_EARLY, resultsHeadline } from '../hostView';
import { BOX_LABELS } from '../labels';
import { balanceText, coinLineFor } from '../payoutView';
import { playCelebrate } from '../sound';
import { SPRING } from '../theme/motion';
import { TEXT_SCALE, usePrefs } from '../theme/prefs';
import { useMatches } from '../useMatches';
import '../payout.css';
import './results.css';

interface Props {
  game: GameState;
  lobby: Lobby;
  cdnBase: string;
  /** What the game paid; null until it arrives, and when nobody was paid. */
  payout: PayoutMessage | null;
  /** The viewer. */
  userId: string;
  /** Asks the server to open the lobby again. */
  onPlayAgain(): void;
}

/** With more players than this the columns get too narrow, so each gets a row instead. */
const COLUMN_SEATS = 4;

/**
 * The window too narrow for a column each: a label column and about 5rem a player, at the
 * chosen text size. Media queries count in unscaled em, hence the multiplication.
 */
const crampedQuery = (players: number, scale: string) =>
  `(max-width: ${(((6.9 + players * 5) * parseFloat(scale)) / 100 - 0.01).toFixed(2)}em)`;

/** One player's line on the score card. */
interface Standing {
  seat: Seat;
  totals: PlayerTotal;
  upperBonus: number;
  yatzys: number;
  top: boolean;
}

/** A number that counts up to its value, after a delay. */
function CountUp({ value, delay }: { value: number; delay: number }) {
  const still = useReducedMotion();
  const [shown, setShown] = useState(still ? value : 0);
  useEffect(() => {
    if (still) return setShown(value);
    const run = animate(0, value, {
      duration: 1.1,
      delay,
      ease: [0.16, 1, 0.3, 1],
      onUpdate: (v) => setShown(Math.round(v)),
    });
    return () => run.stop();
  }, [value, delay, still]);
  return <>{shown}</>;
}

/** What one player earned. The payout can land just after the final move, so it fades in. */
function Earned({ payout, seat }: { payout: PayoutMessage | null; seat: Seat }) {
  const still = useReducedMotion();
  const line = coinLineFor(payout, seat.user.id);
  if (!line) return null;
  return (
    <motion.span
      className="earned"
      data-testid="coin-line"
      data-name={seat.user.name}
      initial={still ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
    >
      <span aria-hidden="true">{line.label.split(' ')[0]}</span>
      <span className="sr-only">
        {line.label}: {line.breakdown}
      </span>
    </motion.span>
  );
}

function Face({ standing, cdnBase }: { standing: Standing; cdnBase: string }) {
  return (
    <span className="score-face">
      <Avatar user={standing.seat.user} cdnBase={cdnBase} tint={standing.seat.tint} />
      {standing.top && (
        <span className="score-crown" role="img" aria-label="winner">
          <CrownIcon />
        </span>
      )}
    </span>
  );
}

interface ScoresProps {
  standings: Standing[];
  cards: number;
  payout: PayoutMessage | null;
  cdnBase: string;
}

/** Up to four players: a column each, so the card reads like the paper pad. */
function ScoreColumns({ standings, cards, payout, cdnBase }: ScoresProps) {
  const { theme } = usePrefs();
  const first = standings[0]!.totals.cards;
  const mark = (s: Standing) => (s.top ? 'top' : undefined);
  return (
    <table className="score-columns">
      <thead>
        <tr>
          <td />
          {standings.map((s) => (
            <th
              key={s.seat.user.id}
              scope="col"
              className={`standing${s.top ? ' top' : ''}`}
              style={tintVars(s.seat.tint, theme)}
            >
              <Face standing={s} cdnBase={cdnBase} />
              <span className="score-name">{s.seat.user.name}</span>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {cards > 1 &&
          first.map((card, i) => (
            <tr key={i}>
              <th scope="row">Card {i + 1}</th>
              {standings.map((s) => (
                <td key={s.seat.user.id} className={mark(s)}>
                  {s.totals.cards[i]!.total}
                  {card.multiplier > 1 && (
                    <small>
                      {s.totals.cards[i]!.raw} ×{card.multiplier}
                    </small>
                  )}
                </td>
              ))}
            </tr>
          ))}
        {standings.some((s) => s.upperBonus > 0) && (
          <tr>
            <th scope="row">Upper bonus</th>
            {standings.map((s) => (
              <td key={s.seat.user.id} className={mark(s)}>
                {s.upperBonus > 0 ? `+${s.upperBonus}` : '–'}
              </td>
            ))}
          </tr>
        )}
        <tr>
          <th scope="row">Yatzys</th>
          {standings.map((s) => (
            <td key={s.seat.user.id} className={mark(s)}>
              {s.yatzys}
            </td>
          ))}
        </tr>
      </tbody>
      <tfoot>
        <tr className="score-totals">
          <th scope="row">Total</th>
          {standings.map((s, rank) => (
            <td key={s.seat.user.id} className={mark(s)} style={tintVars(s.seat.tint, theme)}>
              <CountUp value={s.totals.total} delay={0.35 + rank * 0.12} />
            </td>
          ))}
        </tr>
        {payout && payout.seats.length > 0 && (
          <tr>
            <th scope="row">Coins</th>
            {standings.map((s) => (
              <td key={s.seat.user.id} className={mark(s)}>
                <Earned payout={payout} seat={s.seat} />
              </td>
            ))}
          </tr>
        )}
      </tfoot>
    </table>
  );
}

/** Five to eight players, or a screen too narrow for columns: a row each. */
function ScoreRows({ standings, cards, payout, cdnBase }: ScoresProps) {
  const { theme } = usePrefs();
  return (
    <ol className="score-rows">
      {standings.map((s, rank) => (
        <li
          key={s.seat.user.id}
          className={`standing${s.top ? ' top' : ''}`}
          style={tintVars(s.seat.tint, theme)}
        >
          <Face standing={s} cdnBase={cdnBase} />
          <span className="score-who">
            <span className="score-name">{s.seat.user.name}</span>
            <span className="quiet">
              {cards > 1 && `Cards: ${s.totals.cards.map((c) => c.total).join(' · ')} `}
              {s.upperBonus > 0 && `Upper bonus +${s.upperBonus} `}
              {s.yatzys > 0 && `${s.yatzys} ${s.yatzys === 1 ? 'Yatzy' : 'Yatzys'}`}
            </span>
          </span>
          <span className="score-sum">
            <strong>
              <CountUp value={s.totals.total} delay={0.35 + rank * 0.12} />
            </strong>
            <Earned payout={payout} seat={s.seat} />
          </span>
        </li>
      ))}
    </ol>
  );
}

/** Every box of one player's pad, read only. */
function FullPads({ game, lobby }: { game: GameState; lobby: Lobby }) {
  const [who, setWho] = useState(0);
  const player = game.players[who]!;
  const totals = playerTotal(game, who);
  const boxRows = (boxes: typeof UPPER_BOXES | typeof LOWER_BOXES) =>
    boxes.map((box) => (
      <tr key={box}>
        <th scope="row">{BOX_LABELS[box].short}</th>
        {player.cards.map((card, i) => (
          <td key={i}>{card.boxes[box] ?? '–'}</td>
        ))}
      </tr>
    ));
  return (
    <section
      className={player.cards.length > 3 ? 'panel full-pads many' : 'panel full-pads'}
      aria-label="Full score pads"
    >
      <Choice<number>
        label="Whose pad"
        value={who}
        options={lobby.seats.map((s, i) => ({ value: i, label: s.user.name }))}
        onChange={setWho}
      />
      <div className="pad-scroll">
        <table>
          <thead>
            <tr>
              <td />
              {player.cards.map((_, i) => (
                <th key={i} scope="col">
                  <span className="card-word">Card </span>
                  {i + 1}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {boxRows(UPPER_BOXES)}
            <tr className="sum">
              <th scope="row">Upper bonus</th>
              {totals.cards.map((c, i) => (
                <td key={i}>{c.upperBonus}</td>
              ))}
            </tr>
            {boxRows(LOWER_BOXES)}
            <tr>
              <th scope="row">Yatzy bonus</th>
              {totals.cards.map((c, i) => (
                <td key={i}>{c.yatzyBonus}</td>
              ))}
            </tr>
            <tr className="sum">
              <th scope="row">Card total</th>
              {totals.cards.map((c, i) => (
                <td key={i}>{c.raw}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function Results({ game, lobby, cdnBase, payout, userId, onPlayAgain }: Props) {
  const host = lobby.seats.find((s) => s.user.id === lobby.hostId);
  // The host starts the next one; if they've left, anyone who played can.
  const mayRestart =
    lobby.seats.some((s) => s.user.id === userId) && (lobby.hostId === userId || !host?.connected);
  const still = useReducedMotion();
  const [pads, setPads] = useState(false);
  const balance = balanceText(payout);
  const mine = coinLineFor(payout, userId);
  const cards = game.setup.cardsPerPlayer;
  const totals = lobby.seats.map((_, i) => playerTotal(game, i));
  const best = Math.max(0, ...totals.map((t) => t.total));
  const standings: Standing[] = lobby.seats
    .map((seat, i) => ({
      seat,
      totals: totals[i]!,
      upperBonus: totals[i]!.cards.reduce((sum, c) => sum + c.upperBonus, 0),
      yatzys: game.players[i]!.cards.reduce(
        (sum, c) => sum + (c.boxes.yatzy ? 1 : 0) + c.yatzyBonuses,
        0,
      ),
      top: totals[i]!.total === best,
    }))
    .sort((a, b) => b.totals.total - a.totals.total);
  const winners = standings.filter((s) => s.top);
  const when = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  });
  const { prefs } = usePrefs();
  const cramped = useMatches(crampedQuery(standings.length, TEXT_SCALE[prefs.textSize]));
  const Scores = standings.length <= COLUMN_SEATS && !cramped ? ScoreColumns : ScoreRows;

  useEffect(() => playCelebrate(), []);

  return (
    <>
      <BrandBar />
      <main className="screen results">
        <section className="score-card" aria-label="Final scores">
          <header className="winner-banner">
            <Sparkles
              colors={[
                ...winners.map((s) => tintOf(s.seat.tint).hue),
                'var(--accent)',
                'var(--strong)',
              ]}
              count={30}
            />
            <motion.h1
              className="wordmark"
              data-testid="winner"
              initial={{ opacity: 0, scale: 0.6, rotate: -4 }}
              animate={{ opacity: 1, scale: 1, rotate: 0 }}
              transition={SPRING.pop}
            >
              {resultsHeadline(
                winners.map((s) => s.seat.user.name),
                game.abandoned,
              )}
            </motion.h1>
            <p className="when">
              {when} · {cards === 1 ? '1 card each' : `${cards} cards each`}
            </p>
          </header>
          {game.abandoned && (
            <p className="early-note" role="status" data-testid="ended-early">
              {ENDED_EARLY}
            </p>
          )}
          <Scores standings={standings} cards={cards} payout={payout} cdnBase={cdnBase} />
        </section>

        {(mine || balance) && (
          <motion.div
            className="coin-summary"
            initial={still ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.4 }}
          >
            {mine && (
              <p className="quiet">
                {mine.label}: {mine.breakdown}
              </p>
            )}
            {balance && (
              <p className="coin-balance" data-testid="coin-balance">
                <span className="coin-icon">
                  <CauldronCoinIcon />
                </span>
                {balance}
              </p>
            )}
          </motion.div>
        )}

        <div className="after-game">
          {mayRestart && (
            <button type="button" className="primary big" onClick={onPlayAgain}>
              Play again
            </button>
          )}
          <button type="button" aria-expanded={pads} onClick={() => setPads((open) => !open)}>
            {pads ? 'Hide the full pads' : 'Open the full pads'}
          </button>
        </div>
        <p className="quiet rematch">
          {mayRestart
            ? 'Everyone goes back to the table to start another.'
            : `Waiting for ${host?.user.name ?? 'the host'} to start another game…`}
        </p>
        {pads && <FullPads game={game} lobby={lobby} />}
      </main>
    </>
  );
}
