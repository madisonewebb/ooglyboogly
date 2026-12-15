import type { Equipped } from '@rollhouse/shared';

/** The dice skins this client can draw; a test keeps this in step with the catalog. */
export const SKIN_IDS = [
  'bone',
  'obsidian',
  'moonstone',
  'googly',
  'gilded',
  'pumpkin',
  'amethyst',
  'midnight',
  'retroWaves',
  'tidewater',
  'copperLattice',
  'blackGold',
] as const;
export type SkinId = (typeof SKIN_IDS)[number];

/** How a skin looks. Colors are hex; the default porcelain look is not a skin and lives in the theme. */
export interface SkinLook {
  body: string;
  pip: string;
  roughness: number;
  metalness: number;
  clearcoat: number;
  /** The body's own glow color and its resting strength (hover adds to it). */
  emissive: string;
  glow: number;
  pipRoughness: number;
  pipMetalness: number;
  /**
   * A texture on the body: ivory grain, a soft inner glow on each face, lit specks, or a painted
   * picture from art/dice/ (the same one on all six faces, with `body` showing until it loads).
   */
  texture: 'grain' | 'glow' | 'stars' | 'picture' | null;
  /** Pips are googly eyes that follow the camera and the roll. */
  eyes: boolean;
  /** Pips flare on a Yatzy. */
  glint: boolean;
  /** Needs a slow idle redraw (eyes drift, the glow breathes). */
  idle: boolean;
}

export const SKINS: Record<SkinId, SkinLook> = {
  bone: {
    body: '#EADFC6',
    pip: '#1B1A20',
    roughness: 0.6,
    metalness: 0,
    clearcoat: 0.25,
    emissive: '#EADFC6',
    glow: 0.03,
    pipRoughness: 0.5,
    pipMetalness: 0,
    texture: 'grain',
    eyes: false,
    glint: false,
    idle: false,
  },
  obsidian: {
    body: '#0F0F14',
    pip: '#C9CED8',
    roughness: 0.1,
    metalness: 0.2,
    clearcoat: 1,
    emissive: '#1A1A24',
    glow: 0.05,
    pipRoughness: 0.22,
    pipMetalness: 0.85,
    texture: null,
    eyes: false,
    glint: false,
    idle: false,
  },
  moonstone: {
    body: '#A5B2D8',
    pip: '#2B3375',
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1,
    emissive: '#DDE6FF',
    glow: 0.62,
    pipRoughness: 0.2,
    pipMetalness: 0,
    texture: 'glow',
    eyes: false,
    glint: false,
    idle: true,
  },
  googly: {
    body: '#4B3A5E',
    pip: '#FFFFFF',
    roughness: 0.55,
    metalness: 0,
    clearcoat: 0.3,
    emissive: '#4B3A5E',
    glow: 0.05,
    pipRoughness: 0.12,
    pipMetalness: 0,
    texture: null,
    eyes: true,
    glint: false,
    idle: true,
  },
  gilded: {
    body: '#E2B84C',
    pip: '#4A3208',
    roughness: 0.28,
    metalness: 0.9,
    clearcoat: 0.6,
    emissive: '#E2B84C',
    glow: 0.14,
    pipRoughness: 0.35,
    pipMetalness: 0.5,
    texture: null,
    eyes: false,
    glint: true,
    idle: false,
  },
  pumpkin: {
    body: '#D0661F',
    pip: '#1C120C',
    roughness: 0.55,
    metalness: 0,
    clearcoat: 0.3,
    emissive: '#D0661F',
    glow: 0.06,
    pipRoughness: 0.45,
    pipMetalness: 0,
    texture: 'grain',
    eyes: false,
    glint: false,
    idle: false,
  },
  amethyst: {
    body: '#6B3FA8',
    pip: '#F1E8FF',
    roughness: 0.08,
    metalness: 0.15,
    clearcoat: 1,
    emissive: '#9A6BE0',
    glow: 0.4,
    pipRoughness: 0.2,
    pipMetalness: 0,
    texture: 'glow',
    eyes: false,
    glint: false,
    idle: false,
  },
  midnight: {
    body: '#18204E',
    pip: '#F2C75C',
    roughness: 0.18,
    metalness: 0.1,
    clearcoat: 1,
    emissive: '#DCE7FF',
    glow: 0.8,
    pipRoughness: 0.3,
    pipMetalness: 0.6,
    texture: 'stars',
    eyes: false,
    glint: true,
    idle: false,
  },
  retroWaves: {
    body: '#FBEBBE',
    pip: '#5B2C1C',
    roughness: 0.35,
    metalness: 0,
    clearcoat: 0.8,
    emissive: '#FBEBBE',
    glow: 0.05,
    pipRoughness: 0.25,
    pipMetalness: 0,
    texture: 'picture',
    eyes: false,
    glint: false,
    idle: false,
  },
  tidewater: {
    body: '#1F2A44',
    pip: '#F2EEDF',
    roughness: 0.2,
    metalness: 0,
    clearcoat: 1,
    emissive: '#1F2A44',
    glow: 0.05,
    pipRoughness: 0.25,
    pipMetalness: 0,
    texture: 'picture',
    eyes: false,
    glint: false,
    idle: false,
  },
  copperLattice: {
    body: '#283C39',
    pip: '#F5DCC0',
    roughness: 0.25,
    metalness: 0,
    clearcoat: 1,
    emissive: '#283C39',
    glow: 0.05,
    pipRoughness: 0.25,
    pipMetalness: 0,
    texture: 'picture',
    eyes: false,
    glint: false,
    idle: false,
  },
  blackGold: {
    body: '#1E1E1F',
    pip: '#F7EBC8',
    roughness: 0.15,
    metalness: 0,
    clearcoat: 1,
    emissive: '#1E1E1F',
    glow: 0.05,
    pipRoughness: 0.25,
    pipMetalness: 0.5,
    texture: 'picture',
    eyes: false,
    glint: true,
    idle: false,
  },
};

/** The painted picture of each picture skin that has one yet. */
export const SKIN_ART: Partial<Record<SkinId, string>> = Object.fromEntries(
  Object.entries(
    import.meta.glob<string>('../../art/dice/*.webp', {
      eager: true,
      query: '?url',
      import: 'default',
    }),
  ).map(([file, url]) => [file.slice(file.lastIndexOf('/') + 1, -'.webp'.length), url]),
);

export const isSkinId = (v: unknown): v is SkinId =>
  typeof v === 'string' && (SKIN_IDS as readonly string[]).includes(v);

/** The skin a seat has on, or null for the default porcelain (nothing equipped, or an id this client does not know). */
export const skinOf = (equipped: Equipped | undefined): SkinId | null => {
  const id = equipped?.diceSkin;
  return isSkinId(id) ? id : null;
};
