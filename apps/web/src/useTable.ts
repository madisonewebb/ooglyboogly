import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Client, CloseCode, ErrorCode, type Room } from '@colyseus/sdk';
import { type GameState, type Move, replay } from '@rollhouse/rules';
import {
  type ErrorMessage,
  type JoinOptions,
  type Lobby,
  type MoveMessage,
  type PayoutMessage,
  type WalletMessage,
  MSG_WALLET,
  MSG_ERROR,
  MSG_LOBBY,
  MSG_MOVE,
  MSG_PAYOUT,
  MSG_NUDGED,
  type NudgedMessage,
  MSG_REACTION,
  type ReactionMessage,
  MSG_SNAPSHOT,
  type Snapshot,
  TABLE_ROOM,
} from '@rollhouse/shared';
import { type Auth, reportError } from './api';
import { errorText } from './errors';
import { loadTint } from './tintPrefs';
import { withPayoutBalance } from './shop/shopView';
import { type RestedDice, restedDice } from './restedDice';
import { store } from './storage';

export type Connection = 'connecting' | 'open' | 'reconnecting' | 'lost';

/** The latest roll seen live (not from a snapshot), for the dice animation. */
export interface LiveRoll {
  index: number;
  player: number;
  tumble: number;
}

export interface Table {
  connection: Connection;
  /** Why the connection was lost, for the error screen. */
  lostReason: string | null;
  snapshot: Snapshot | null;
  lobby: Lobby | null;
  game: GameState | null;
  /** The viewer's seat, or null when watching. */
  seat: number | null;
  error: ErrorMessage | null;
  lastRoll: LiveRoll | null;
  /** What the last finished turn left on the table. */
  rested: RestedDice | null;
  /** Stickers sent in this session, newest last (only the last few are kept). */
  reactions: ReactionMessage[];
  /** Nudges sent in this session, newest last (only the last few are kept). */
  nudges: NudgedMessage[];
  /** What the finished game paid, once it has: null until then, and when nobody was paid. */
  payout: PayoutMessage | null;
  /** The viewer's own coins, items and goal; null until the table has answered. */
  wallet: WalletMessage | null;
  clearError(): void;
  send(type: string, body?: unknown): void;
  rejoin(): void;
}

/** The game server: same origin in production and inside Discord; :8080 beside Vite in dev. */
function endpoint(): string {
  return import.meta.env.DEV ? `${location.protocol}//${location.hostname}:8080` : location.origin;
}

/**
 * A Colyseus client that uses URLs exactly as built. On discordsays.com the
 * SDK otherwise rewrites every URL to /.proxy/colyseus/..., which assumes a
 * /colyseus URL mapping. Ours maps / to the server, so everything is same-origin.
 */
export function tableClient(base: string): Client {
  return new Client(base, { urlBuilder: (url) => url.href });
}

/**
 * Whether a client built from `clientSha` should reload for a server running
 * `serverSha`. A client built without a SHA ('dev': local dev, e2e) never
 * reloads, and each server SHA is reloaded for at most once (`reloadedFor`).
 */
export function shouldReload(
  clientSha: string,
  serverSha: string,
  reloadedFor: string | null,
): boolean {
  if (clientSha === 'dev' || clientSha === serverSha) return false;
  return reloadedFor !== serverSha;
}

/** A client built from another commit than the server reloads once to pick up the new build. */
function reloadIfStale(serverSha: string) {
  const key = `rollhouse:reloaded-for`;
  if (!shouldReload(__BUILD_SHA__, serverSha, store.get(key))) return;
  store.set(key, serverSha);
  location.reload();
}

/** Pauses before each automatic rejoin after an unexpected close; running out gives up. */
export const REJOIN_DELAYS_MS: readonly number[] = [1000, 2000, 4000, 8000, 8000, 8000];

/** A rejoined connection that lasts this long is healthy again: the next close starts afresh. */
export const STABLE_MS = 10_000;

/**
 * Whether a close is worth rejoining after. Not one that was meant: ours, or the
 * server's on purpose (consented), or the server dropping us over an error.
 * A server shutdown, a lost connection and the SDK giving up on reconnecting are.
 */
export function canRejoinAfter(code: number): boolean {
  return code !== CloseCode.CONSENTED && code !== CloseCode.WITH_ERROR;
}

/**
 * A join the server refused for who we are or what we asked (401 "sign in
 * again", any 4xx, Colyseus auth and application errors): trying again cannot
 * help. A network error or a proxy 5xx while the server restarts can.
 */
export function isRejection(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  if (typeof code !== 'number') return false;
  return (
    (code >= 400 && code < 500) ||
    code === ErrorCode.AUTH_FAILED ||
    code === ErrorCode.APPLICATION_ERROR
  );
}

/** What keepTable needs of a joined room. */
export interface LinkedRoom {
  onLeave(listener: (code: number, reason?: string) => void): unknown;
  leave(): unknown;
}

export interface TableLink<R extends LinkedRoom> {
  join(): Promise<R>;
  /** Wires up a freshly joined room (messages, drops). Called again for every rejoin. */
  attach(room: R): void;
  setConnection(connection: Connection): void;
  /** Gives up: nothing more is tried until the player presses Rejoin. */
  lose(where: string, message: string): void;
  /** Pauses before each rejoin attempt; defaults to REJOIN_DELAYS_MS. */
  delaysMs?: readonly number[];
}

/**
 * Joins the table and keeps it joined. After an unexpected close it shows
 * `reconnecting` and rejoins with backoff, and gives up (one `lose`) when the
 * attempts run out or the server refuses the join. A first join that fails is
 * lost at once. The returned function cancels everything still pending.
 */
export function keepTable<R extends LinkedRoom>(link: TableLink<R>): () => void {
  const delays = link.delaysMs ?? REJOIN_DELAYS_MS;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** `used` is how many rejoin attempts it took to get here (0 for the first join). */
  const connect = async (used = 0) => {
    const room = await link.join();
    if (stopped) return void room.leave();
    const joinedAt = Date.now();
    link.attach(room);
    link.setConnection('open');
    room.onLeave((code, reason) => {
      if (stopped) return;
      const why = `closed with code ${code}${reason ? `: ${reason}` : ''}`;
      if (!canRejoinAfter(code)) return link.lose('table left', why);
      link.setConnection('reconnecting');
      // A connection that drops again at once does not earn fresh attempts, so a
      // server that accepts every join and then closes it cannot keep us looping.
      rejoin(Date.now() - joinedAt >= STABLE_MS ? 0 : used, why);
    });
  };

  /** Waits delays[tried], then joins again; `tried` rejoin attempts are used up so far. */
  const rejoin = (tried: number, why: string, lastError = 'it closed again') => {
    if (tried >= delays.length) {
      return link.lose('table left', `${why}; could not rejoin: ${lastError}`);
    }
    timer = setTimeout(() => {
      connect(tried + 1).catch((err: unknown) => {
        if (stopped) return;
        if (isRejection(err)) return link.lose('table left', `${why}; ${errorText(err)}`);
        rejoin(tried + 1, why, errorText(err));
      });
    }, delays[tried]);
  };

  connect().catch((err: unknown) => {
    if (stopped) return;
    console.error('could not join the table', err);
    link.lose('table join', errorText(err));
  });
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

export function useTable(auth: Auth): Table {
  const [connection, setConnection] = useState<Connection>('connecting');
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [lobby, setLobby] = useState<Lobby | null>(null);
  const [moves, setMoves] = useState<Move[]>([]);
  const [error, setError] = useState<ErrorMessage | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [lostReason, setLostReason] = useState<string | null>(null);
  const [lastRoll, setLastRoll] = useState<LiveRoll | null>(null);
  const [reactions, setReactions] = useState<ReactionMessage[]>([]);
  const [nudges, setNudges] = useState<NudgedMessage[]>([]);
  const [payout, setPayout] = useState<PayoutMessage | null>(null);
  const [wallet, setWallet] = useState<WalletMessage | null>(null);
  const roomRef = useRef<Room | null>(null);

  useEffect(() => {
    setConnection('connecting');
    setLostReason(null);
    const lose = (where: string, message: string) => {
      setConnection('lost');
      setLostReason(message);
      reportError(where, message);
    };
    const options: JoinOptions = {
      instanceId: auth.instanceId,
      session: auth.session,
      ...loadTint(),
    };
    // Keeps the table joined, rejoining by itself after an unexpected close (a server restart).
    const stop = keepTable({
      join: () => tableClient(endpoint()).joinOrCreate(TABLE_ROOM, options),
      setConnection,
      lose,
      attach: (room) => {
        roomRef.current = room;
        room.onMessage(MSG_SNAPSHOT, (s: Snapshot) => {
          reloadIfStale(s.sha);
          setSnapshot(s);
          setLobby(s.lobby);
          setMoves(s.moves);
          setPayout(s.payout ?? null);
          setWallet(s.wallet ?? null);
          // A lobby has no game: nothing from the last one may play into the next.
          if (!s.setup) {
            setLastRoll(null);
            setReactions([]);
            setNudges([]);
          }
        });
        room.onMessage(MSG_LOBBY, (l: Lobby) => setLobby(l));
        room.onMessage(MSG_MOVE, ({ index, move, tumble }: MoveMessage) => {
          // Ignore anything already in the log (a snapshot can overlap a move).
          setMoves((prev) => (index === prev.length ? [...prev, move] : prev));
          if (move.type === 'roll') {
            setLastRoll((r) =>
              r && r.index >= index ? r : { index, player: move.player, tumble: tumble ?? index },
            );
          }
        });
        room.onMessage(MSG_REACTION, (r: ReactionMessage) =>
          setReactions((prev) => [...prev.slice(-11), r]),
        );
        room.onMessage(MSG_NUDGED, (n: NudgedMessage) =>
          setNudges((prev) => [...prev.slice(-5), n]),
        );
        room.onMessage(MSG_PAYOUT, (p: PayoutMessage) => {
          setPayout(p);
          // The band shows the balance on every screen, so it must move the moment the game pays.
          setWallet((w) => withPayoutBalance(w, p));
        });
        room.onMessage(MSG_WALLET, (w: WalletMessage) => setWallet(w));
        room.onMessage(MSG_ERROR, (e: ErrorMessage) => setError(e));
        room.onDrop(() => setConnection('reconnecting'));
        room.onReconnect(() => setConnection('open'));
      },
    });
    return () => {
      stop();
      void roomRef.current?.leave();
      roomRef.current = null;
    };
  }, [auth, attempt]);

  const game = useMemo(
    () => (snapshot?.setup ? replay(snapshot.setup, moves) : null),
    [snapshot, moves],
  );
  const rested = useMemo(
    () => (snapshot?.setup ? restedDice(snapshot.setup, moves) : null),
    [snapshot, moves],
  );
  const seat = useMemo(() => {
    const i = lobby?.seats.findIndex((s) => s.user.id === auth.user.id) ?? -1;
    return i < 0 ? null : i;
  }, [lobby, auth.user.id]);

  const send = useCallback((type: string, body?: unknown) => {
    setError(null);
    roomRef.current?.send(type, body);
  }, []);

  return {
    connection,
    lostReason,
    snapshot,
    lobby,
    game,
    seat,
    error,
    lastRoll,
    rested,
    reactions,
    nudges,
    payout,
    wallet,
    clearError: useCallback(() => setError(null), []),
    send,
    rejoin: useCallback(() => setAttempt((n) => n + 1), []),
  };
}
