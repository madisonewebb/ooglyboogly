import { beforeEach, describe, expect, it, vi } from 'vitest';
import { discordSignIn } from './discord';

const calls: string[] = [];
const setOrientationLockState = vi.fn<(args: unknown) => Promise<null>>();

vi.mock('@discord/embedded-app-sdk', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@discord/embedded-app-sdk')>()),
  DiscordSDK: class {
    instanceId = 'instance-1';
    ready = async () => void calls.push('ready');
    commands = {
      setOrientationLockState: (args: unknown) => {
        calls.push('orientation');
        return setOrientationLockState(args);
      },
      authorize: async () => ({ code: 'code' }),
      authenticate: async () => ({}),
    };
  },
}));
vi.mock('./api', () => ({
  exchangeCode: async () => ({ accessToken: 'token', session: 'session', user: { id: '1' } }),
}));

describe('discordSignIn', () => {
  beforeEach(() => {
    calls.length = 0;
    setOrientationLockState.mockReset().mockResolvedValue(null);
  });

  it('lets a phone turn the Activity either way, as soon as Discord is ready', async () => {
    await discordSignIn('client');
    // 1 is UNLOCKED.
    expect(setOrientationLockState).toHaveBeenCalledWith({ lock_state: 1 });
    expect(calls).toEqual(['ready', 'orientation']);
  });

  it('still signs in where the orientation cannot be changed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    setOrientationLockState.mockRejectedValue({ code: 4000, message: 'not here' });
    await expect(discordSignIn('client')).resolves.toMatchObject({ instanceId: 'instance-1' });
    expect(warn).toHaveBeenCalledWith('could not unlock the orientation: not here (code 4000)');
    warn.mockRestore();
  });

  it('does not wait on a client that never answers', async () => {
    setOrientationLockState.mockReturnValue(new Promise(() => {}));
    await expect(discordSignIn('client')).resolves.toMatchObject({ discord: true });
  });
});
