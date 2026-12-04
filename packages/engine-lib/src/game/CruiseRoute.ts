/**
 * Route planning for cruise missiles: the shortest way from launcher to
 * target that stays out of every enemy SAM's gun range. Shared by the engine
 * (StrikeExecution flies the route) and the client (the aiming preview draws
 * it), so both get the same answer from the same inputs.
 *
 * The route is found on a visibility graph: the launch point, the target and
 * a ring of corner points around each zone, joined wherever a straight line
 * between two of them misses every zone; Dijkstra picks the shortest chain.
 * Only + - * / and sqrt are used, so the result is bit-identical everywhere.
 */

export interface RoutePoint {
  x: number;
  y: number;
}

/**
 * A circle to keep out of: `r` is the gun range plus clearance; `core`, the
 * gun range itself (defaults to `r`). The clearance gives way near an end of
 * the route that sits in it, but the core never does.
 */
export interface RouteZone {
  x: number;
  y: number;
  r: number;
  core?: number;
}

// Unit vectors at 22.5° steps, written out so no trigonometry is evaluated.
const RING: ReadonlyArray<readonly [number, number]> = [
  [1, 0],
  [0.9238795325112867, 0.3826834323650898],
  [0.7071067811865476, 0.7071067811865476],
  [0.3826834323650898, 0.9238795325112867],
  [0, 1],
  [-0.3826834323650898, 0.9238795325112867],
  [-0.7071067811865476, 0.7071067811865476],
  [-0.9238795325112867, 0.3826834323650898],
  [-1, 0],
  [-0.9238795325112867, -0.3826834323650898],
  [-0.7071067811865476, -0.7071067811865476],
  [-0.3826834323650898, -0.9238795325112867],
  [0, -1],
  [0.3826834323650898, -0.9238795325112867],
  [0.7071067811865476, -0.7071067811865476],
  [0.9238795325112867, -0.3826834323650898],
];

// A 16-gon through the ring points must enclose its circle: its edges sit at
// cos(11.25°) ≈ 0.981 of the corner distance, so corners go a little further
// out than the radius.
const CORNER_SCALE = 1.04;
const CORNER_PAD = 1;

/**
 * A launch point or target this close to a zone's core (in tiles) counts as
 * inside it. A route running along a circle can come up to √½ of a tile
 * closer once it is rounded to tiles, so the planner keeps a full tile
 * between any route and a core, and an end nearer than this to the core
 * leaves no room for that.
 */
export const ROUTE_END_MARGIN = 1.5;

/** Whether a gun reaching `core` tiles covers a route end `d` tiles away. */
export function coversRouteEnd(core: number, d: number): boolean {
  return d <= core + ROUTE_END_MARGIN;
}

/** Most zones considered, nearest the straight line first. */
const MAX_ZONES = 32;

/** Squared distance from point p to the segment a-b. */
function segmentDistSq(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  px: number,
  py: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
  if (t < 0) t = 0;
  else if (t > 1) t = 1;
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return cx * cx + cy * cy;
}

function inside(z: RouteZone, x: number, y: number): boolean {
  const dx = x - z.x;
  const dy = y - z.y;
  return dx * dx + dy * dy < z.r * z.r;
}

function clear(
  zones: readonly RouteZone[],
  a: RoutePoint,
  b: RoutePoint,
): boolean {
  for (const z of zones) {
    if (segmentDistSq(a.x, a.y, b.x, b.y, z.x, z.y) < z.r * z.r) return false;
  }
  return true;
}

function dist(a: RoutePoint, b: RoutePoint): number {
  const dx = a.x - b.x;
  const dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * The zones as the planner uses them for one route. A zone whose core covers
 * the launch point or the target (coversRouteEnd) cannot be avoided and is
 * dropped: the missile flies into it. A zone where only the clearance holds
 * one of them shrinks to just short of that point, still a tile clear of
 * its core, so the route keeps out of the gun.
 */
function zonesFor(
  zones: readonly RouteZone[],
  src: RoutePoint,
  dst: RoutePoint,
): RouteZone[] {
  const out: RouteZone[] = [];
  for (const z of zones) {
    const core = Math.min(z.core ?? z.r, z.r);
    const ds = dist(z, src);
    const dd = dist(z, dst);
    if (coversRouteEnd(core, ds) || coversRouteEnd(core, dd)) continue;
    // A zone always clears its core by a tile, even where it shrinks.
    let r = Math.max(z.r, core + 1);
    if (ds < r) r = ds - 0.5;
    if (dd < r) r = dd - 0.5;
    out.push({ x: z.x, y: z.y, r });
  }
  return out;
}

/**
 * Waypoints from `src` to `dst` (both included) avoiding `zones` (see
 * zonesFor for zones that hold either end). When no way round exists, the
 * route is the straight line.
 */
export function planCruiseRoute(
  src: RoutePoint,
  dst: RoutePoint,
  zones: readonly RouteZone[],
  mapWidth: number,
  mapHeight: number,
): RoutePoint[] {
  const straight = [src, dst];
  const length = dist(src, dst);
  const relevant = zonesFor(zones, src, dst)
    .map((z) => ({
      z,
      d: segmentDistSq(src.x, src.y, dst.x, dst.y, z.x, z.y),
    }))
    .filter(({ z, d }) => d < (z.r + length) * (z.r + length))
    .sort((a, b) => a.d - b.d || a.z.x - b.z.x || a.z.y - b.z.y)
    .slice(0, MAX_ZONES)
    .map(({ z }) => z);
  if (clear(relevant, src, dst)) return straight;

  const nodes: RoutePoint[] = [src, dst];
  for (const z of relevant) {
    const rr = z.r * CORNER_SCALE + CORNER_PAD;
    for (const [ux, uy] of RING) {
      const x = z.x + ux * rr;
      const y = z.y + uy * rr;
      if (x < 0 || y < 0 || x > mapWidth - 1 || y > mapHeight - 1) continue;
      if (relevant.some((o) => inside(o, x, y))) continue;
      nodes.push({ x, y });
    }
  }

  // Dijkstra over the visibility graph, edges tested as they are relaxed.
  const n = nodes.length;
  const best = new Float64Array(n).fill(Infinity);
  const prev = new Int32Array(n).fill(-1);
  const done = new Uint8Array(n);
  best[0] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < n; i++) {
      if (
        done[i] === 0 &&
        best[i] !== Infinity &&
        (u === -1 || best[i] < best[u])
      ) {
        u = i;
      }
    }
    if (u === -1 || u === 1) break;
    done[u] = 1;
    for (let v = 0; v < n; v++) {
      if (done[v] === 1) continue;
      const d = best[u] + dist(nodes[u], nodes[v]);
      if (d >= best[v]) continue;
      if (!clear(relevant, nodes[u], nodes[v])) continue;
      best[v] = d;
      prev[v] = u;
    }
  }
  if (best[1] === Infinity) return straight;

  const route: RoutePoint[] = [];
  for (let v = 1; v !== -1; v = prev[v]) route.push(nodes[v]);
  route.reverse();
  return route;
}

/**
 * Tile coordinates along `route`, `step` tiles apart, ending exactly on the
 * last waypoint: the cells a missile flying `step` tiles a tick occupies.
 */
export function sampleRoute(
  route: readonly RoutePoint[],
  step: number,
): RoutePoint[] {
  const out: RoutePoint[] = [
    { x: Math.round(route[0].x), y: Math.round(route[0].y) },
  ];
  let carried = 0;
  for (let i = 1; i < route.length; i++) {
    const a = route[i - 1];
    const b = route[i];
    const segment = dist(a, b);
    let at = step - carried;
    while (at <= segment) {
      const t = at / segment;
      out.push({
        x: Math.round(a.x + (b.x - a.x) * t),
        y: Math.round(a.y + (b.y - a.y) * t),
      });
      at += step;
    }
    carried = segment - (at - step);
  }
  const last = route[route.length - 1];
  const end = { x: Math.round(last.x), y: Math.round(last.y) };
  const tail = out[out.length - 1];
  if (tail.x !== end.x || tail.y !== end.y) out.push(end);
  return out;
}
