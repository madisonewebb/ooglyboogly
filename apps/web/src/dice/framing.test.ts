import { describe, expect, it } from 'vitest';
import { fitCamera, FOV, STAGE_ASPECT, TALL_STAGE_ASPECT } from './framing';
import { FRAME, SLOT_X } from './tumbleFormat';

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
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

/** Where a world point lands on a canvas of this aspect, -1 to 1 each way (x right, y up). */
function project(p: V, aspect: number, tall = false) {
  const { position, target, up: worldUp } = fitCamera(aspect, FOV, undefined, tall);
  const forward = unit(sub(target, position));
  // What the renderer's lookAt does with the camera's up.
  const right = unit(cross(forward, worldUp));
  const up = cross(right, forward);
  const v = sub(p, position);
  const tanY = Math.tan((FOV * Math.PI) / 360);
  const depth = dot(v, forward);
  return [dot(v, right) / (depth * tanY * aspect), dot(v, up) / (depth * tanY)] as const;
}

const frameCorners = (): V[] => {
  const points: V[] = [];
  for (const x of [FRAME.minX, FRAME.maxX]) {
    for (const z of [FRAME.minZ, FRAME.maxZ]) points.push([x, 0, z]);
    for (const z of [FRAME.minZ, FRAME.topMaxZ]) points.push([x, FRAME.maxY, z]);
  }
  return points;
};

describe('the camera fit', () => {
  for (const [aspect, tall] of [
    [0.9, false],
    [STAGE_ASPECT, false],
    [1.6, false],
    [2.4, false],
    [0.5, true],
    [TALL_STAGE_ASPECT, true],
    [1, true],
  ] as const) {
    it(`keeps the whole tray in view and fills the canvas at aspect ${aspect.toFixed(2)}${tall ? ' on its side' : ''}`, () => {
      const points = frameCorners();
      const ndc = points.map((p) => project(p, aspect, tall));
      for (const [x, y] of ndc) {
        expect(Math.abs(x)).toBeLessThanOrEqual(1);
        expect(Math.abs(y)).toBeLessThanOrEqual(1);
      }
      // One direction is filled edge to edge, less the margin.
      const spanX = Math.max(...ndc.map((n) => n[0])) - Math.min(...ndc.map((n) => n[0]));
      const spanY = Math.max(...ndc.map((n) => n[1])) - Math.min(...ndc.map((n) => n[1]));
      expect(Math.max(spanX, spanY)).toBeGreaterThan(1.9);
    });
  }
});

describe('the tray on its side (portrait phones)', () => {
  it('has the wide stage turned: its aspect is the other way up', () => {
    expect(TALL_STAGE_ASPECT).toBeLessThan(1);
    expect(TALL_STAGE_ASPECT * STAGE_ASPECT).toBeCloseTo(1, 6);
  });

  it('hands the renderer an up that is level, and the usual one for the wide view', () => {
    expect(fitCamera(STAGE_ASPECT).up).toEqual([0, 1, 0]);
    const { position, target, up } = fitCamera(TALL_STAGE_ASPECT, FOV, undefined, true);
    expect(up[1]).toBeCloseTo(0, 9);
    expect(Math.hypot(...up)).toBeCloseTo(1, 9);
    // Perpendicular to the way the camera looks.
    expect(dot(up, unit(sub(target, position)))).toBeCloseTo(0, 9);
  });

  it('stacks the dice down the screen in order, with the shelf (the back) to the right', () => {
    const tray = SLOT_X.map((x) => project([x, 0.5, 0.5], TALL_STAGE_ASPECT, true));
    for (const [x] of tray) expect(x).toBeCloseTo(tray[0]![0], 6);
    for (let i = 1; i < tray.length; i++) expect(tray[i]![1]).toBeLessThan(tray[i - 1]![1]);
    const front = project([0, 0, FRAME.maxZ], TALL_STAGE_ASPECT, true);
    const back = project([0, 0, FRAME.minZ], TALL_STAGE_ASPECT, true);
    expect(back[0]).toBeGreaterThan(front[0]);
  });

  it('makes a die bigger on screen than the wide view does on the same phone width', () => {
    // A 350px wide stage: the wide one is 350 / STAGE_ASPECT tall, the tall one 350 / TALL_STAGE_ASPECT.
    const spacing = (aspect: number, tall: boolean, width: number) => {
      const [a, b] = [
        project([SLOT_X[0]!, 0.5, 0.5], aspect, tall),
        project([SLOT_X[1]!, 0.5, 0.5], aspect, tall),
      ];
      // Distance between two neighbouring dice in px, from NDC (half the stage each way).
      return Math.hypot(((b[0] - a[0]) * width) / 2, ((b[1] - a[1]) * (width / aspect)) / 2);
    };
    expect(spacing(TALL_STAGE_ASPECT, true, 350)).toBeGreaterThan(
      1.3 * spacing(STAGE_ASPECT, false, 350),
    );
  });
});
