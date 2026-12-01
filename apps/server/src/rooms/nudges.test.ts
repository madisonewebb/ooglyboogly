import { describe, expect, it } from 'vitest';
import { IdleClocks, Nudges } from './nudges';

describe('IdleClocks', () => {
  it('counts a seat as not idle until its clock has started', () => {
    const clocks = new IdleClocks();
    expect(clocks.idleFor(0, 5_000)).toBe(0);
  });

  it('measures from the reset, and forgets seats left out of it', () => {
    const clocks = new IdleClocks();
    clocks.reset([0, 1], 1_000);
    expect(clocks.idleFor(1, 4_000)).toBe(3_000);
    clocks.reset([0], 2_000);
    expect(clocks.idleFor(0, 4_000)).toBe(2_000);
    expect(clocks.idleFor(1, 4_000)).toBe(0);
  });

  it('restarts the mover and anyone whose turn just began, and nobody else', () => {
    const clocks = new IdleClocks();
    clocks.reset([0, 1, 2], 1_000);
    clocks.moved(0, [1], 5_000);
    expect(clocks.idleFor(0, 6_000)).toBe(1_000);
    expect(clocks.idleFor(1, 6_000)).toBe(1_000);
    expect(clocks.idleFor(2, 6_000)).toBe(5_000);
  });
});

describe('Nudges', () => {
  const AFTER = 10_000;
  const COOLDOWN = 60_000;
  const idle = (userId: string, idleMs: number) => ({ userId, idleMs });

  it('does nothing when there is nobody to nudge', () => {
    expect(new Nudges().send('a', [], 100_000, AFTER, COOLDOWN)).toEqual([]);
  });

  it('says too soon while every target is under the idle threshold', () => {
    const nudges = new Nudges();
    expect(nudges.send('a', [idle('b', AFTER - 1)], 100_000, AFTER, COOLDOWN)).toBe('too-soon');
  });

  it('nudges every target idle long enough, numbering the nudges', () => {
    const nudges = new Nudges();
    const sent = nudges.send(
      'a',
      [idle('b', AFTER), idle('c', AFTER - 1), idle('d', AFTER + 5)],
      100_000,
      AFTER,
      COOLDOWN,
    );
    expect(sent).toEqual([
      { id: 1, fromUserId: 'a', toUserId: 'b' },
      { id: 2, fromUserId: 'a', toUserId: 'd' },
    ]);
  });

  it('lets a sender nudge once per cooldown, then again after it', () => {
    const nudges = new Nudges();
    const targets = [idle('b', AFTER)];
    expect(nudges.send('a', targets, 100_000, AFTER, COOLDOWN)).toHaveLength(1);
    expect(nudges.send('a', targets, 100_000 + COOLDOWN - 1, AFTER, COOLDOWN)).toEqual([]);
    expect(nudges.send('a', targets, 100_000 + COOLDOWN, AFTER, COOLDOWN)).toHaveLength(1);
  });

  it('spares a target who was nudged within the cooldown, whoever sent it', () => {
    const nudges = new Nudges();
    const targets = [idle('c', AFTER)];
    expect(nudges.send('a', targets, 100_000, AFTER, COOLDOWN)).toHaveLength(1);
    // A second sender is not in a cooldown, but the target is: nothing goes out, and the
    // second sender's own cooldown does not start.
    expect(nudges.send('b', targets, 110_000, AFTER, COOLDOWN)).toEqual([]);
    expect(nudges.send('b', targets, 100_000 + COOLDOWN, AFTER, COOLDOWN)).toHaveLength(1);
  });
});
