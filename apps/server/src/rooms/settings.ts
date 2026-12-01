import { randomInt } from 'node:crypto';
import { MAX_CARDS, MIN_CARDS } from '@rollhouse/rules';
import type { LobbySettings } from '@rollhouse/shared';

export const isObject = (m: unknown): m is Record<string, unknown> =>
  typeof m === 'object' && m !== null && !Array.isArray(m);

/** Unbiased shuffle with the same secure source as the dice. */
export function shuffle<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(0, i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Applies a settings intent, or returns null if any field is invalid. */
export function mergeSettings(current: LobbySettings, intent: unknown): LobbySettings | null {
  if (!isObject(intent)) return null;
  const next = { ...current };
  for (const [key, value] of Object.entries(intent)) {
    switch (key) {
      case 'cardsPerPlayer':
        if (
          typeof value !== 'number' ||
          !Number.isInteger(value) ||
          value < MIN_CARDS ||
          value > MAX_CARDS
        ) {
          return null;
        }
        next.cardsPerPlayer = value;
        break;
      case 'playStyle':
        if (value !== 'turns' && value !== 'together') return null;
        next.playStyle = value;
        break;
      case 'multipliers':
        if (typeof value !== 'boolean') return null;
        next.multipliers = value;
        break;
      case 'turnOrder':
        if (value !== 'fixed' && value !== 'random') return null;
        next.turnOrder = value;
        break;
      default:
        return null;
    }
  }
  return next;
}
