import { afterEach, describe, expect, it, vi } from 'vitest';
import { CloseCode, MatchMakeError } from '@colyseus/sdk';
import {
  canRejoinAfter,
  isRejection,
  keepTable,
  REJOIN_DELAYS_MS,
  shouldReload,
  STABLE_MS,
  tableClient,
  type Connection,
} from './useTable';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('tableClient', () => {
  it('keeps URLs same-origin inside Discord (no /.proxy/colyseus rewrite)', () => {
    const origin = 'https://1572818186158481522.discordsays.com';
    vi.stubGlobal('window', { location: new URL(`${origin}/?frame_id=x`) });
    const client = tableClient(origin) as unknown as {
      getHttpEndpoint(path: string): string;
      buildEndpoint(seat: { processId: string; roomId: string; sessionId: string }): string;
    };
    expect(client.getHttpEndpoint('matchmake/joinOrCreate/table')).toBe(
      `${origin}/matchmake/joinOrCreate/table`,
    );
    const ws = client.buildEndpoint({ processId: 'p', roomId: 'r', sessionId: 's' });
    expect(ws.startsWith('wss://1572818186158481522.discordsays.com/p/r?')).toBe(true);
  });
});

describe('shouldReload', () => {
  it('never reloads a client built without a SHA (local dev, e2e)', () => {
    expect(shouldReload('dev', 'abc1234', null)).toBe(false);
    expect(shouldReload('dev', 'e2e', null)).toBe(false);
    expect(shouldReload('dev', 'dev', null)).toBe(false);
  });

  it('stays put when the client and the server run the same build', () => {
    expect(shouldReload('abc1234', 'abc1234', null)).toBe(false);
  });

  it('reloads when the server runs another build', () => {
    expect(shouldReload('abc1234', 'def5678', null)).toBe(true);
    expect(shouldReload('abc1234', 'def5678', 'older0')).toBe(true);
  });

  it('reloads only once per server build, so a stale cache cannot loop', () => {
    expect(shouldReload('abc1234', 'def5678', 'def5678')).toBe(false);
  });
});

describe('which closes and refusals are worth a rejoin', () => {
  it('rejoins after a server shutdown, a lost connection or a failed SDK reconnect', () => {
    for (const code of [
      CloseCode.SERVER_SHUTDOWN,
      CloseCode.FAILED_TO_RECONNECT,
      CloseCode.ABNORMAL_CLOSURE,
      CloseCode.GOING_AWAY,
      CloseCode.NORMAL_CLOSURE,
    ]) {
      expect(canRejoinAfter(code)).toBe(true);
    }
  });

  it('does not rejoin after a close that was meant', () => {
    expect(canRejoinAfter(CloseCode.CONSENTED)).toBe(false);
    expect(canRejoinAfter(CloseCode.WITH_ERROR)).toBe(false);
  });

  it('treats 401 and other refusals as final, and a network error or proxy 5xx as transient', () => {
    expect(isRejection(new MatchMakeError('sign in again', 401))).toBe(true);
    expect(isRejection(new MatchMakeError('forbidden', 403))).toBe(true);
    expect(isRejection({ code: 525 })).toBe(true); // Colyseus AUTH_FAILED
    expect(isRejection({ code: 526 })).toBe(true); // Colyseus APPLICATION_ERROR
    expect(isRejection(new MatchMakeError('Bad Gateway', 502))).toBe(false);
    expect(isRejection(new MatchMakeError('Service Unavailable', 503))).toBe(false);
    expect(isRejection(new MatchMakeError('Failed to fetch', undefined as never))).toBe(false);
    expect(isRejection({ code: 'ECONNREFUSED' })).toBe(false);
    expect(isRejection(new TypeError('Failed to fetch'))).toBe(false);
    expect(isRejection(null)).toBe(false);
    expect(isRejection('boom')).toBe(false);
  });
});

/** A joined room that closes when the test says so. */
function fakeRoom() {
  let listener: ((code: number, reason?: string) => void) | undefined;
  return {
    leave: vi.fn(),
    onLeave: vi.fn((l: (code: number, reason?: string) => void) => {
      listener = l;
    }),
    close: (code: number, reason?: string) => listener?.(code, reason),
  };
}
type FakeRoom = ReturnType<typeof fakeRoom>;

/** keepTable wired to fakes: each join takes the next outcome, a room or an error to reject with. */
function link(outcomes: (FakeRoom | Error | 'hang')[]) {
  const queue = [...outcomes];
  const resolvers: ((room: FakeRoom) => void)[] = [];
  const connections: Connection[] = [];
  const handlers = {
    join: vi.fn((): Promise<FakeRoom> => {
      const next = queue.shift();
      if (next === 'hang') return new Promise((resolve) => resolvers.push(resolve));
      return next instanceof Error ? Promise.reject(next) : Promise.resolve(next!);
    }),
    attach: vi.fn<(room: FakeRoom) => void>(),
    setConnection: vi.fn((c: Connection) => void connections.push(c)),
    lose: vi.fn<(where: string, message: string) => void>(),
  };
  return { ...handlers, connections, resolvers, start: () => keepTable(handlers) };
}

const flush = () => vi.advanceTimersByTimeAsync(0);
const network = () => new MatchMakeError('Failed to fetch', undefined as never);

describe('keepTable', () => {
  it('joins once and reports the table open', async () => {
    vi.useFakeTimers();
    const room = fakeRoom();
    const t = link([room]);
    t.start();
    await flush();
    expect(t.attach).toHaveBeenCalledExactlyOnceWith(room);
    expect(t.connections).toEqual(['open']);
    expect(t.lose).not.toHaveBeenCalled();
  });

  it('is lost at once when the first join fails (no automatic retry)', async () => {
    vi.useFakeTimers();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const t = link([network()]);
    t.start();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.join).toHaveBeenCalledOnce();
    expect(t.lose).toHaveBeenCalledExactlyOnceWith('table join', 'Failed to fetch');
  });

  it('rejoins by itself after the server shuts down, showing reconnecting meanwhile', async () => {
    vi.useFakeTimers();
    const [first, second] = [fakeRoom(), fakeRoom()];
    const t = link([first, second]);
    t.start();
    await flush();
    first.close(CloseCode.SERVER_SHUTDOWN);
    expect(t.connections).toEqual(['open', 'reconnecting']);
    expect(t.join).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(REJOIN_DELAYS_MS[0]! - 1);
    expect(t.join).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1);
    expect(t.join).toHaveBeenCalledTimes(2);
    expect(t.attach).toHaveBeenLastCalledWith(second);
    expect(t.connections).toEqual(['open', 'reconnecting', 'open']);
    expect(t.lose).not.toHaveBeenCalled();
  });

  it('backs off between attempts while the server is down, then gives up once', async () => {
    vi.useFakeTimers();
    const room = fakeRoom();
    const t = link([room, ...REJOIN_DELAYS_MS.map(network)]);
    t.start();
    await flush();
    room.close(CloseCode.ABNORMAL_CLOSURE, 'gone');
    let joins = 1;
    for (const delay of REJOIN_DELAYS_MS) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(t.join).toHaveBeenCalledTimes(joins);
      await vi.advanceTimersByTimeAsync(1);
      expect(t.join).toHaveBeenCalledTimes(++joins);
    }
    expect(t.lose).toHaveBeenCalledExactlyOnceWith(
      'table left',
      'closed with code 1006: gone; could not rejoin: Failed to fetch',
    );
    // Nothing is tried after giving up, however long we wait.
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(t.join).toHaveBeenCalledTimes(1 + REJOIN_DELAYS_MS.length);
    expect(t.lose).toHaveBeenCalledOnce();
    expect(t.connections).toEqual(['open', 'reconnecting']);
  });

  it('keeps going past a few failures and recovers when the server is back', async () => {
    vi.useFakeTimers();
    const [first, back] = [fakeRoom(), fakeRoom()];
    const t = link([first, network(), network(), back]);
    t.start();
    await flush();
    first.close(CloseCode.SERVER_SHUTDOWN);
    await vi.advanceTimersByTimeAsync(
      REJOIN_DELAYS_MS[0]! + REJOIN_DELAYS_MS[1]! + REJOIN_DELAYS_MS[2]!,
    );
    expect(t.attach).toHaveBeenLastCalledWith(back);
    expect(t.connections.at(-1)).toBe('open');
    expect(t.lose).not.toHaveBeenCalled();
  });

  it('does not rejoin after a close that was meant', async () => {
    vi.useFakeTimers();
    for (const code of [CloseCode.CONSENTED, CloseCode.WITH_ERROR]) {
      const room = fakeRoom();
      const t = link([room]);
      t.start();
      await flush();
      room.close(code, 'bye');
      await vi.advanceTimersByTimeAsync(60_000);
      expect(t.join).toHaveBeenCalledOnce();
      expect(t.lose).toHaveBeenCalledExactlyOnceWith('table left', `closed with code ${code}: bye`);
    }
  });

  it('gives up at once when the server refuses the rejoin (sign in again)', async () => {
    vi.useFakeTimers();
    const room = fakeRoom();
    const t = link([room, new MatchMakeError('sign in again', 401)]);
    t.start();
    await flush();
    room.close(CloseCode.SERVER_SHUTDOWN);
    await vi.advanceTimersByTimeAsync(REJOIN_DELAYS_MS[0]!);
    expect(t.lose).toHaveBeenCalledExactlyOnceWith(
      'table left',
      'closed with code 4001; sign in again (code 401)',
    );
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.join).toHaveBeenCalledTimes(2);
  });

  it('starts counting afresh once a rejoined connection has been stable', async () => {
    vi.useFakeTimers();
    const [a, b, c] = [fakeRoom(), fakeRoom(), fakeRoom()];
    const t = link([a, network(), b, c]);
    t.start();
    await flush();
    a.close(CloseCode.SERVER_SHUTDOWN);
    await vi.advanceTimersByTimeAsync(REJOIN_DELAYS_MS[0]! + REJOIN_DELAYS_MS[1]!);
    expect(t.attach).toHaveBeenLastCalledWith(b);
    await vi.advanceTimersByTimeAsync(STABLE_MS);
    b.close(CloseCode.SERVER_SHUTDOWN);
    // Back to the first (shortest) pause, not the third.
    await vi.advanceTimersByTimeAsync(REJOIN_DELAYS_MS[0]!);
    expect(t.attach).toHaveBeenLastCalledWith(c);
  });

  it('cannot loop forever on a server that accepts every join and closes it again', async () => {
    vi.useFakeTimers();
    const rooms = Array.from({ length: 20 }, fakeRoom);
    const t = link(rooms);
    t.start();
    await flush();
    for (let i = 0; i < rooms.length && t.lose.mock.calls.length === 0; i++) {
      rooms[i]!.close(CloseCode.SERVER_SHUTDOWN);
      await vi.advanceTimersByTimeAsync(10_000);
    }
    expect(t.lose).toHaveBeenCalledOnce();
    expect(t.join).toHaveBeenCalledTimes(1 + REJOIN_DELAYS_MS.length);
  });

  it('stops everything when cancelled: no pending rejoin, no late attach', async () => {
    vi.useFakeTimers();
    const room = fakeRoom();
    const t = link([room, fakeRoom()]);
    const stop = t.start();
    await flush();
    room.close(CloseCode.SERVER_SHUTDOWN);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.join).toHaveBeenCalledOnce();
    expect(t.lose).not.toHaveBeenCalled();
    // Our own cleanup leaving the room fires its onLeave too; that must not start a rejoin.
    room.close(CloseCode.CONSENTED);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(t.join).toHaveBeenCalledOnce();
    expect(t.lose).not.toHaveBeenCalled();
  });

  it('leaves a room that finishes joining after cancellation, and stays quiet about failures', async () => {
    vi.useFakeTimers();
    const slow = link(['hang']);
    const stop = slow.start();
    stop();
    const late = fakeRoom();
    slow.resolvers[0]!(late);
    await flush();
    expect(late.leave).toHaveBeenCalledOnce();
    expect(slow.attach).not.toHaveBeenCalled();

    const failing = link([network()]);
    failing.start()();
    await flush();
    expect(failing.lose).not.toHaveBeenCalled();
  });

  it('leaves a room that a rejoin finishes joining after cancellation', async () => {
    vi.useFakeTimers();
    const room = fakeRoom();
    const t = link([room, 'hang']);
    const stop = t.start();
    await flush();
    room.close(CloseCode.SERVER_SHUTDOWN);
    await vi.advanceTimersByTimeAsync(REJOIN_DELAYS_MS[0]!);
    expect(t.join).toHaveBeenCalledTimes(2);
    stop();
    const late = fakeRoom();
    t.resolvers[0]!(late);
    await flush();
    expect(late.leave).toHaveBeenCalledOnce();
    expect(t.lose).not.toHaveBeenCalled();
  });
});
