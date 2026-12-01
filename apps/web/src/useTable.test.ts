import { afterEach, describe, expect, it, vi } from 'vitest';
import { shouldReload, tableClient } from './useTable';

afterEach(() => vi.unstubAllGlobals());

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
