/**
 * Frame-rate smoothing for units that turn to face where they go
 * (submarines, fighter jets, cruise missiles). Purely visual: the game moves
 * these units a whole tile at a time; this decides where, between those
 * tiles, the sprite is drawn and which way it points.
 *
 * - glide(): the drawn position eases toward the unit's real tile. A ship
 *   stepping across, up, across, up is drawn sailing a smooth diagonal
 *   instead of a staircase.
 * - turn(): the drawn heading turns toward the direction of travel at a
 *   limited rate, along the shorter way round, so a change of course is a
 *   curve rather than a snap.
 *
 * Headings are in turns, clockwise from north (0 = up, 0.25 = right).
 */

export interface GlideState {
  x: number;
  y: number;
  /** Drawn heading, in turns. */
  heading: number;
  /** Heading the unit is heading toward, in turns. */
  goal: number;
}

/** How far behind its tile the drawn position may fall before it snaps. */
const SNAP_TILES = 8;
/** Below this many tiles per frame the unit counts as standing still. */
const STILL = 0.002;

/** Wrap to (-0.5, 0.5]: the signed shorter way from one heading to another. */
export function turnDelta(from: number, to: number): number {
  let d = (to - from) % 1;
  if (d > 0.5) d -= 1;
  else if (d <= -0.5) d += 1;
  return d;
}

function wrap(t: number): number {
  const w = t % 1;
  return w < 0 ? w + 1 : w;
}

/** Heading of the vector (dx, dy), world y growing downward. */
export function headingOf(dx: number, dy: number): number {
  return wrap(Math.atan2(dx, -dy) / (2 * Math.PI));
}

/** The unit atlas's heading byte: 1–255 = (byte - 1) / 254 of a turn. */
export function headingToByte(turns: number): number {
  return 1 + (Math.round(wrap(turns) * 254) % 254);
}

export function byteToHeading(byte: number): number {
  return (byte - 1) / 254;
}

export class UnitMotion {
  private states = new Map<number, GlideState>();

  /**
   * @param glideMs time constant of the position easing: the drawn position
   *   closes ~63% of its gap to the real tile in this long.
   * @param turnMs time constant of the heading easing.
   * @param maxTurnsPerSec cap on how fast the heading may swing.
   */
  constructor(
    private glideMs: number,
    private turnMs: number,
    private maxTurnsPerSec: number,
  ) {}

  state(id: number): GlideState | undefined {
    return this.states.get(id);
  }

  forget(id: number): void {
    this.states.delete(id);
  }

  /** Drop every unit not in `alive`. */
  retain(alive: ReadonlySet<number>): void {
    for (const id of this.states.keys()) {
      if (!alive.has(id)) this.states.delete(id);
    }
  }

  private get(id: number, x: number, y: number, heading: number): GlideState {
    let s = this.states.get(id);
    if (s === undefined) {
      s = { x, y, heading, goal: heading };
      this.states.set(id, s);
    }
    return s;
  }

  /**
   * Moves the drawn position of `id` toward its tile (tx, ty) for a frame of
   * `dtMs`, aims its goal heading along the way it moved, then turns it.
   * `initialHeading` is used only the first time a unit is seen.
   */
  glide(
    id: number,
    tx: number,
    ty: number,
    dtMs: number,
    initialHeading = 0,
  ): GlideState {
    const s = this.get(id, tx, ty, initialHeading);
    const gx = tx - s.x;
    const gy = ty - s.y;
    if (gx * gx + gy * gy > SNAP_TILES * SNAP_TILES) {
      s.x = tx;
      s.y = ty;
      return s;
    }
    const k = 1 - Math.exp(-dtMs / this.glideMs);
    const dx = gx * k;
    const dy = gy * k;
    s.x += dx;
    s.y += dy;
    if (dx * dx + dy * dy > STILL * STILL) s.goal = headingOf(dx, dy);
    this.turnToward(s, dtMs);
    return s;
  }

  /**
   * Turns the drawn heading of `id` toward `goal` for a frame of `dtMs`
   * (for units whose position is drawn elsewhere, such as missiles).
   */
  turn(id: number, goal: number, dtMs: number): GlideState {
    const s = this.get(id, 0, 0, goal);
    s.goal = goal;
    this.turnToward(s, dtMs);
    return s;
  }

  private turnToward(s: GlideState, dtMs: number): void {
    const d = turnDelta(s.heading, s.goal);
    let step = d * (1 - Math.exp(-dtMs / this.turnMs));
    const cap = (this.maxTurnsPerSec * dtMs) / 1000;
    if (step > cap) step = cap;
    else if (step < -cap) step = -cap;
    s.heading = wrap(s.heading + step);
  }
}
