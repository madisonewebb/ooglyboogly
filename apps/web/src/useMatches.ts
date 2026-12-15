import { useEffect, useState } from 'react';

const supported = typeof matchMedia === 'function';

/** A finger rather than a mouse: say "tap", and leave keyboard keys out of it. */
export const TOUCH_QUERY = '(pointer: coarse)';

/** Whether a CSS media query matches right now, kept up to date as the window changes. */
export function useMatches(query: string): boolean {
  const [matches, setMatches] = useState(() => supported && matchMedia(query).matches);
  useEffect(() => {
    if (!supported) return;
    const list = matchMedia(query);
    const update = () => setMatches(list.matches);
    update();
    list.addEventListener('change', update);
    return () => list.removeEventListener('change', update);
  }, [query]);
  return matches;
}
