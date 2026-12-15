import type { ParadeId } from './paradePlan';

/**
 * Real parade art, a wide strip of marchers: apps/web/src/art/celebrations/<id>/parade.webp.
 * Without it the Ghost Parade draws vector ghosts (made by `e2e/import-art.mjs` for the cats).
 */
const files = import.meta.glob<string>('../../art/celebrations/*/parade.webp', {
  eager: true,
  query: '?url',
  import: 'default',
});

export const PARADE_ART: Record<ParadeId, string | undefined> = {
  ghostParade: files['../../art/celebrations/ghostParade/parade.webp'],
  catParade: files['../../art/celebrations/catParade/parade.webp'],
};
