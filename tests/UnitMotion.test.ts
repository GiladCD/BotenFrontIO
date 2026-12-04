import {
  byteToHeading,
  headingOf,
  headingToByte,
  turnDelta,
  UnitMotion,
} from "../src/client/render/gl/utils/UnitMotion";

const TICK = 100;
const FRAME = 1000 / 60;

/**
 * Sails a sub along `tiles` (one per tick) at 60 fps; returns the drawn
 * heading (degrees) and position of every frame after the first few ticks.
 */
function sail(tiles: Array<[number, number]>) {
  const m = new UnitMotion(TICK * 1.5, 220, 0.55);
  const frames: Array<{ deg: number; x: number; y: number }> = [];
  for (let t = 0; t < tiles.length; t++) {
    for (let f = 0; f < TICK / FRAME; f++) {
      const s = m.glide(1, tiles[t][0], tiles[t][1], FRAME, 0.25);
      if (t > 6) frames.push({ deg: s.heading * 360, x: s.x, y: s.y });
    }
  }
  return frames;
}

describe("UnitMotion", () => {
  test("a staircase path is drawn as a diagonal: heading settles near 135°, not 90°/180°", () => {
    // Right, down, right, down… (south-east), the way the water pathfinder steps.
    const tiles: Array<[number, number]> = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < 60; i++) {
      if (i % 2 === 0) x++;
      else y++;
      tiles.push([x, y]);
    }
    const frames = sail(tiles);
    for (const f of frames) {
      expect(f.deg).toBeGreaterThan(135 - 15);
      expect(f.deg).toBeLessThan(135 + 15);
    }
  });

  test("a 90° change of course is a gradual turn, never a snap", () => {
    const tiles: Array<[number, number]> = [];
    for (let i = 1; i <= 20; i++) tiles.push([i, 0]); // east
    for (let i = 1; i <= 20; i++) tiles.push([20, i]); // then south
    const frames = sail(tiles);
    let maxStep = 0;
    for (let i = 1; i < frames.length; i++) {
      maxStep = Math.max(
        maxStep,
        Math.abs(turnDelta(frames[i - 1].deg / 360, frames[i].deg / 360)) * 360,
      );
    }
    // 0.55 turns/s at 60 fps is at most 3.3° a frame.
    expect(maxStep).toBeLessThanOrEqual(3.31);
    expect(frames[frames.length - 1].deg).toBeCloseTo(180, 0);
    // The turn takes a visible fraction of a second.
    const turning = frames.filter((f) => f.deg > 100 && f.deg < 170).length;
    expect(turning).toBeGreaterThan(8);
  });

  test("position moves smoothly between tiles and catches up when the sub stops", () => {
    const tiles: Array<[number, number]> = [];
    for (let i = 1; i <= 20; i++) tiles.push([i, 0]);
    for (let i = 0; i < 20; i++) tiles.push([20, 0]); // stopped
    const frames = sail(tiles);
    for (let i = 1; i < frames.length; i++) {
      expect(Math.abs(frames[i].x - frames[i - 1].x)).toBeLessThan(0.3);
    }
    expect(frames[frames.length - 1].x).toBeCloseTo(20, 2);
    // A stopped sub keeps pointing the way it sailed.
    expect(frames[frames.length - 1].deg).toBeCloseTo(90, 0);
  });

  test("turns the shorter way round across north", () => {
    const m = new UnitMotion(100, 50, 10);
    m.turn(1, 350 / 360, 16);
    const s = m.turn(1, 10 / 360, 16);
    // From 350°, toward 10°: through 0°, not back through 180°.
    expect(s.heading > 0.9 || s.heading < 0.03).toBe(true);
  });

  test("snaps instead of gliding across the map when a unit jumps", () => {
    const m = new UnitMotion(150, 220, 0.55);
    m.glide(1, 0, 0, 16);
    const s = m.glide(1, 50, 50, 16);
    expect([s.x, s.y]).toEqual([50, 50]);
  });

  test("heading helpers", () => {
    expect(headingOf(0, -1)).toBeCloseTo(0);
    expect(headingOf(1, 0)).toBeCloseTo(0.25);
    expect(headingOf(0, 1)).toBeCloseTo(0.5);
    expect(headingOf(-1, 0)).toBeCloseTo(0.75);
    for (const t of [0, 0.1, 0.25, 0.5, 0.99]) {
      expect(byteToHeading(headingToByte(t))).toBeCloseTo(t, 2);
    }
  });
});
