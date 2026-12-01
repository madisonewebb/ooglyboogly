/**
 * How the camera frames the dice scene. Plain math (no three.js), so the page
 * can size the stage before the 3D code loads, and tests can check it.
 */
import { FRAME } from './tumbleFormat';

/** The direction the camera looks from: above and in front of the tray. */
export const CAMERA_POS = [0, 11, 5.2] as const;
export const LOOK_AT = [0, 0, -0.35] as const;
/** A long lens: a little perspective for depth, without distorting the dice. */
export const FOV = 28;

type V = [number, number, number];
const sub = (a: readonly number[], b: readonly number[]): V => [
  a[0]! - b[0]!,
  a[1]! - b[1]!,
  a[2]! - b[2]!,
];
const add = (a: readonly number[], b: readonly number[]): V => [
  a[0]! + b[0]!,
  a[1]! + b[1]!,
  a[2]! + b[2]!,
];
const scale = (a: readonly number[], s: number): V => [a[0]! * s, a[1]! * s, a[2]! * s];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: V): V => {
  const n = Math.hypot(...a);
  return [a[0] / n, a[1] / n, a[2] / n];
};

/** The points that must stay in view: the floor's corners, and the headroom over the back half. */
function corners(): V[] {
  const out: V[] = [];
  for (const x of [FRAME.minX, FRAME.maxX]) {
    for (const z of [FRAME.minZ, FRAME.maxZ]) out.push([x, 0, z]);
    for (const z of [FRAME.minZ, FRAME.topMaxZ]) out.push([x, FRAME.maxY, z]);
  }
  return out;
}

/**
 * Camera axes looking from `from` to `to`. A `tall` view turns the picture a quarter turn
 * clockwise, so the tray's back (and its shelf) lands on the right and its width runs up the
 * screen: five dice in a row become five in a column, which suits a portrait phone.
 */
function basis(from: V, to: V, tall = false) {
  const forward = unit(sub(to, from));
  const right = unit(cross(forward, [0, 1, 0]));
  const up = cross(right, forward);
  return tall ? { forward, right: up, up: scale(right, -1) } : { forward, right, up };
}

/** The FRAME box's extent on screen, in world units (camera right and up), for a distant camera. */
export function frameExtent(tall = false) {
  const { right, up } = basis([...CAMERA_POS], [...LOOK_AT], tall);
  let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const c of corners()) {
    const p = sub(c, CAMERA_POS);
    const sx = dot(p, right);
    const sy = dot(p, up);
    [minX, maxX, minY, maxY] = [
      Math.min(minX, sx),
      Math.max(maxX, sx),
      Math.min(minY, sy),
      Math.max(maxY, sy),
    ];
  }
  return { minX, maxX, minY, maxY };
}

const aspectOf = (tall: boolean) => {
  const e = frameExtent(tall);
  return (e.maxX - e.minX) / (e.maxY - e.minY);
};

/** Width over height of the framed scene: the stage's natural aspect ratio. */
export const STAGE_ASPECT = aspectOf(false);
/** The same for the quarter-turned view: the stage is taller than it is wide. */
export const TALL_STAGE_ASPECT = aspectOf(true);

/**
 * Where to put a perspective camera so the whole FRAME box fills a canvas of
 * this aspect, centred, with a small margin. The view direction stays fixed;
 * only the distance and the point looked at move.
 */
export function fitCamera(
  aspect: number,
  fov = FOV,
  margin = 0.03,
  tall = false,
): { position: V; target: V; up: V } {
  const dir = unit(sub(CAMERA_POS, LOOK_AT));
  const tanY = Math.tan((fov * Math.PI) / 360);
  const tanX = tanY * aspect;
  let target: V = [...LOOK_AT];
  let dist = 20;
  for (let i = 0; i < 60; i++) {
    const cam = add(target, scale(dir, dist));
    const { forward, right, up } = basis(cam, target, tall);
    let [minX, maxX, minY, maxY] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const c of corners()) {
      const p = sub(c, cam);
      const depth = dot(p, forward);
      const sx = dot(p, right) / (depth * tanX);
      const sy = dot(p, up) / (depth * tanY);
      [minX, maxX, minY, maxY] = [
        Math.min(minX, sx),
        Math.max(maxX, sx),
        Math.min(minY, sy),
        Math.max(maxY, sy),
      ];
    }
    const span = Math.max(maxX - minX, maxY - minY) / 2 / (1 - margin);
    const [cx, cy] = [(minX + maxX) / 2, (minY + maxY) / 2];
    target = add(target, add(scale(right, cx * dist * tanX), scale(up, cy * dist * tanY)));
    dist *= 1 + (span - 1) * 0.9;
  }
  const position = add(target, scale(dir, dist));
  // What to hand the renderer as the camera's "up": the world's, or (turned) the screen's own.
  const up: V = tall ? basis(position, target, true).up : [0, 1, 0];
  return { position, target, up };
}
