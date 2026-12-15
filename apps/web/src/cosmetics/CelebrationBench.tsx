/**
 * A development-only bench for the celebrations (`?celebrations` on the dev
 * server or in a VITE_LAB=1 build): the Ghost Parade (key P, or &parade=1), the Cat Parade
 * (key C, or &parade=cat) and the big Yatzy celebration (see YatzyBench). Nothing here is in production builds.
 */
import { useCallback, useEffect, useState } from 'react';
import { DiceTray } from '../dice/DiceTray';
import { GhostParade } from './celebrations/GhostParade';
import type { ParadeId } from './celebrations/paradePlan';
import { YatzyBench } from '../celebrations/yatzy/YatzyBench';
import { usePrefs } from '../theme/prefs';
import { TINTS } from '../theme/palette';
import './bench.css';

const q = new URLSearchParams(location.search);

export function CelebrationBench() {
  const { reducedMotion } = usePrefs();
  // The parade playing: `id` is 0 when none is, and changes for each new one.
  const [parade, setParade] = useState<{ id: number; which: ParadeId }>({
    id: q.has('parade') ? 1 : 0,
    which: q.get('parade') === 'cat' ? 'catParade' : 'ghostParade',
  });
  const play = (which: ParadeId) => setParade((p) => ({ id: p.id + 1, which }));
  const endParade = useCallback(() => setParade((p) => ({ ...p, id: 0 })), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'p' || e.key === 'P')
        setParade((p) => ({ id: p.id + 1, which: 'ghostParade' }));
      if (e.key === 'c' || e.key === 'C') setParade((p) => ({ id: p.id + 1, which: 'catParade' }));
    };
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, []);

  return (
    <main className="screen game lab celebration-bench">
      <div className="table-layout">
        <section className="tray-col">
          <DiceTray
            values={[3, 3, 5, 6, 1]}
            held={[false, false, true, false, false]}
            roll={null}
            rolling={false}
            onToggle={null}
            onSettled={() => undefined}
            hue={TINTS.heather.hue}
          />
          <div className="action-row bench-row" role="group" aria-label="Celebrations">
            <button type="button" onClick={() => play('ghostParade')}>
              Ghost parade <kbd aria-hidden="true">P</kbd>
            </button>
            <button type="button" onClick={() => play('catParade')}>
              Cat parade <kbd aria-hidden="true">C</kbd>
            </button>
          </div>
          <YatzyBench />
        </section>
      </div>
      {parade.id > 0 && (
        <GhostParade
          key={parade.id}
          id={parade.id}
          celebration={parade.which}
          name="Robin"
          reduced={reducedMotion}
          onDone={endParade}
        />
      )}
    </main>
  );
}
