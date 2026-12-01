/**
 * The host's way out of a game that has stalled for good. It is tucked at the
 * foot of the tray, quiet on purpose, and takes two taps: End game, then a yes.
 * The server pays no coins for a game ended this way.
 */
import { useState } from 'react';
import { MSG_END } from '@rollhouse/shared';
import { END_PROMPT } from './hostView';
import type { Table } from './useTable';
import './host.css';

interface PromptProps {
  onYes: () => void;
  onKeep: () => void;
}

/** The second tap. The safe answer has the focus, so a stray Enter keeps the game going. */
export function EndGamePrompt({ onYes, onKeep }: PromptProps) {
  return (
    <div
      className="end-game"
      role="group"
      aria-label="End the game?"
      onKeyDown={(e) => e.key === 'Escape' && onKeep()}
    >
      <p>{END_PROMPT}</p>
      <div className="end-game-buttons">
        <button type="button" onClick={onYes}>
          Yes, end the game
        </button>
        <button type="button" autoFocus onClick={onKeep}>
          Keep playing
        </button>
      </div>
    </div>
  );
}

export function EndGame({ send }: Pick<Table, 'send'>) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" className="end-game-link" onClick={() => setConfirming(true)}>
        End game
      </button>
    );
  }
  return (
    <EndGamePrompt
      onYes={() => {
        send(MSG_END);
        setConfirming(false);
      }}
      onKeep={() => setConfirming(false)}
    />
  );
}
