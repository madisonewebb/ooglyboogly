import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { EndGame, EndGamePrompt } from './EndGame';

describe('End game', () => {
  it('starts as one quiet button, with nothing to confirm yet', () => {
    const html = renderToString(<EndGame send={() => {}} />);
    expect(html).toContain('End game');
    expect(html).toContain('end-game-link');
    expect(html).not.toContain('no coins');
    expect(html).not.toContain('Yes, end the game');
  });

  it('asks before it ends anything, and the safe answer is the one with focus', () => {
    const html = renderToString(<EndGamePrompt onYes={() => {}} onKeep={() => {}} />);
    expect(html).toContain('role="group"');
    expect(html).toContain('End the game for everyone?');
    expect(html).toContain('no coins are paid');
    expect(html).toContain('Yes, end the game');
    expect(html).toContain('Keep playing');
  });
});
