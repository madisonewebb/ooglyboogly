import type { NudgedMessage } from '@rollhouse/shared';

/**
 * When each seat last moved, or (Take turns) when their turn began. Nudges and
 * skips both ask "how long has this player sat on it?".
 */
export class IdleClocks {
  private since = new Map<number, number>();

  /** Starts every one of these seats' clocks at `now`, forgetting the rest. */
  reset(seats: Iterable<number>, now: number) {
    this.since.clear();
    for (const seat of seats) this.since.set(seat, now);
  }

  /** A move landed: the mover is no longer idle, nor is anyone whose turn just began. */
  moved(mover: number, turnsBegun: Iterable<number>, now: number) {
    this.since.set(mover, now);
    for (const seat of turnsBegun) this.since.set(seat, now);
  }

  /** How long a seat has been idle. A seat with no clock is not idle. */
  idleFor(seat: number, now: number): number {
    const since = this.since.get(seat);
    return since === undefined ? 0 : now - since;
  }
}

export interface NudgeTarget {
  userId: string;
  /** How long this player has been idle, in ms. */
  idleMs: number;
}

/**
 * Keeps the nudge limits: one nudge per sender, and one per target, in each
 * cooldown. Nothing here talks to a client; the room sends what it returns.
 */
export class Nudges {
  /** Last nudge sent by, and last nudge received by, each user id. */
  private lastBy = new Map<string, number>();
  private lastTo = new Map<string, number>();
  private count = 0;

  /**
   * A player nudges everyone in `targets` who has been idle for `afterMs`. Returns
   * the nudges to broadcast (none if the sender or every target is in a cooldown),
   * or 'too-soon' when no target has been idle long enough yet.
   */
  send(
    senderId: string,
    targets: readonly NudgeTarget[],
    now: number,
    afterMs: number,
    cooldownMs: number,
  ): NudgedMessage[] | 'too-soon' {
    if (targets.length === 0) return [];
    if (now - (this.lastBy.get(senderId) ?? -Infinity) < cooldownMs) return [];
    const ready = targets.filter((t) => t.idleMs >= afterMs);
    if (ready.length === 0) return 'too-soon';
    const nudges: NudgedMessage[] = [];
    for (const { userId: toUserId } of ready) {
      if (now - (this.lastTo.get(toUserId) ?? -Infinity) < cooldownMs) continue;
      this.lastTo.set(toUserId, now);
      nudges.push({ id: ++this.count, fromUserId: senderId, toUserId });
    }
    if (nudges.length > 0) this.lastBy.set(senderId, now);
    return nudges;
  }
}
