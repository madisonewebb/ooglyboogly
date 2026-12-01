import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { createGame } from '@rollhouse/rules';
import type { Lobby, NudgedMessage } from '@rollhouse/shared';
import { NudgeBar } from './Nudge';
import { PrefsProvider } from './theme/prefs';

const user = (id: string, name: string) => ({ id, name, avatar: null });
const lobby = {
  seats: [user('a', 'Madi'), user('b', 'Mom')].map((u) => ({ user: u })),
  spectators: [],
} as unknown as Lobby;
const game = createGame({
  players: 2,
  cardsPerPlayer: 1,
  playStyle: 'turns',
  multipliers: false,
  turnOrder: [0, 1],
});

const render = (seat: number | null, nudges: NudgedMessage[] = []) =>
  renderToString(
    <PrefsProvider>
      <NudgeBar game={game} lobby={lobby} seat={seat} table={{ nudges, send: () => {} }} />
    </PrefsProvider>,
  );

describe('the nudge bar', () => {
  it('has no button the moment a turn starts: it waits for the delay', () => {
    expect(render(1)).not.toContain('<button');
  });

  it('is a polite live region, empty until a nudge arrives', () => {
    const html = render(null);
    expect(html).toContain('aria-live="polite"');
    expect(html).not.toContain('nudged');
  });
});

describe('the host’s skip button', () => {
  // Madi hosts and sits at seat 0; it is Mom's turn (seat 1).
  const momUp = createGame({ ...game.setup, turnOrder: [1, 0] });
  const lobbyOf = (hostId: string, momHere: boolean) =>
    ({
      seats: [
        { user: user('a', 'Madi'), connected: true },
        { user: user('b', 'Mom'), connected: momHere },
      ],
      hostId,
      spectators: [],
    }) as unknown as Lobby;
  const renderAs = (seat: number | null, l: Lobby) =>
    renderToString(
      <PrefsProvider>
        <NudgeBar game={momUp} lobby={l} seat={seat} table={{ nudges: [], send: () => {} }} />
      </PrefsProvider>,
    );

  it('shows at once to the host when the player who is up is away', () => {
    expect(renderAs(0, lobbyOf('a', false))).toContain('Skip Mom&#x27;s turn');
  });

  it('waits for the delay when the player who is up is here', () => {
    expect(renderAs(0, lobbyOf('a', true))).not.toContain('Skip');
  });

  it('is never shown to anyone but the host', () => {
    expect(renderAs(0, lobbyOf('b', false))).not.toContain('Skip');
    expect(renderAs(null, lobbyOf('a', false))).not.toContain('Skip');
  });
});
